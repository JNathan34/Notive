// The public record contains no bearer URL. Private installers stay outside
// the hosted tree. A direct download needs a separate, explicit release step.
import { lstat, readFile, writeFile, realpath, mkdir, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  checkBytes,
  targets,
  updateFile,
  verifyRelease,
  environment,
  compareVersions,
} from '../packages/security/updates.ts'

const root = resolve(import.meta.dirname, '..')
export const feed = join(root, 'cloudflare/updates')
async function regular(path, max) {
  const file = await lstat(path)
  if (!file.isFile() || file.nlink !== 1 || file.size > max || (await realpath(path)) !== path)
    throw Error('Refusing a linked or unexpected update file.')
  return readFile(path)
}
async function read(target, folder) {
  const key = (await readFile(join(root, 'packages/security/update-public.txt'), 'utf8')).trim()
  if (!/^[0-9a-f]{768}$/.test(key)) throw Error('Invalid publisher key.')
  const raw = await regular(join(folder, target + '.json'), 16384)
  const record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
  if (record?.status === 'unpublished' && record?.target === target && Object.keys(record).length === 2)
    return { status: 'unpublished', target }
  const verified = await verifyRelease(record, target, key)
  const source = environment.parse({
    version: JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version,
    build: Number(await readFile(join(root, 'packages/core/build-number.txt'), 'utf8')),
    target,
  })
  const { version, build } = verified.release
  if (
    build > source.build ||
    compareVersions(version, source.version) > 0 ||
    (build === source.build && version !== source.version)
  )
    throw Error('This record is ahead of the app being built.')
  return verified
}
export async function checkFeed(folder = feed, packages) {
  const expected = targets.map((v) => v + '.json').sort()
  if ((await readdir(folder)).sort().join('/') !== expected.join('/'))
    throw Error('Supply exactly one JSON update record per platform.')
  const records = []
  for (const target of targets) {
    const entry = await read(target, folder)
    if (entry.release && packages && entry.release.delivery !== 'play') {
      const file = join(
        packages,
        target.startsWith('windows-') ? 'Windows' : 'Mobile',
        updateFile(entry.release),
      )
      await checkBytes(entry.release, await regular(file, entry.release.size))
    }
    records.push(entry)
  }
  return records
}
// A public test build contains exactly the two reviewed Windows installers and
// the review APK. Never expose the Play bundle or copy a whole package folder.
export const directFeed = join(root, 'cloudflare/direct')
export async function publicFeed() {
  const records = await checkFeed(directFeed)
  const downloads = records.flatMap(({ release }) => (release ? [release] : []))
  if (
    downloads.length !== 3 ||
    !downloads.every(
      (r) =>
        r.delivery === 'direct' && r.build === downloads[0].build && r.version === downloads[0].version,
    )
  )
    throw Error('Expected a matching set of three signed test builds.')
  return records
}

export async function stageUpdates(directory, publicInstallers) {
  const records = publicInstallers ? await publicFeed() : await checkFeed()
  const dest = join(directory, 'updates/v1')
  const downloads = []
  for (const { release: r } of records) {
    if (r?.delivery !== 'direct') continue
    if (!publicInstallers)
      throw Error('Direct updates require an approved --public-installers directory.')
    const path = join(String(r.build), updateFile(r))
    const data = await regular(join(resolve(publicInstallers), path), r.size)
    await checkBytes(r, data)
    downloads.push({ release: r, path, data })
  }
  await mkdir(dest, { recursive: true })
  for (const { release: r, path, data } of downloads) {
    await mkdir(join(dest, String(r.build)), { recursive: true })
    await writeFile(join(dest, path), data, { flag: 'wx' })
  }
  for (const item of records) {
    await writeFile(
      join(dest, (item.release?.target ?? item.target) + '.json'),
      JSON.stringify(item) + '\n',
      {
        flag: 'wx',
      },
    )
  }
  const releases = downloads.map((d) => d.release)
  if (releases.length) {
    await writeFile(
      join(dest, 'SHA256SUMS.txt'),
      releases.map((r) => r.sha256 + '  ' + updateFile(r) + '\n').join(''),
      { flag: 'wx' },
    )
  }
  return releases
}
if (import.meta.main) {
  const [, , source, packageRoot] = process.argv
  const records = await checkFeed(source ? resolve(source) : feed, packageRoot && resolve(packageRoot))
  for (const entry of records) {
    const r = entry.release
    console.log(
      r
        ? [r.target, r.version, 'build', r.build, r.delivery, 'signature verified'].join(' ')
        : entry.target + ' unpublished',
    )
  }
}
