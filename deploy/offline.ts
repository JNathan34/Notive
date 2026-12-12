// Prepare just the operator files for a locally saved image. No Docker daemon,
// production environment, host path or provider configuration is consulted.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parse, stringify } from 'yaml'

const [arch, revision, output, ...extra] = process.argv.slice(2)
if (
  !['amd64', 'arm64'].includes(arch) ||
  !/^[a-f0-9]{12}$/.test(revision ?? '') ||
  !output ||
  extra.length
) {
  throw Error('Usage: node deploy/offline.ts amd64|arm64 <12-character Git revision> <new folder>')
}
const source = (path: string) => readFile(new URL(path, import.meta.url), 'utf8')
const { version } = JSON.parse(await source('../package.json'))
assert.match(version, /^\d+\.\d+\.\d+$/)
const image = 'localhost/notive:' + version + '-' + revision + '-' + arch
const compose = parse(await source('../compose.yaml'))
const nas = parse(await source('casaos.yaml'))
const volumes = (await source('volumes.sh')).replaceAll('\r\n', '\n')
assert.deepEqual(Object.keys(compose.services), ['vault'])
assert.deepEqual(Object.keys(nas.services), ['folio'])
assert.deepEqual(Object.keys(compose.volumes).sort(), ['backups', 'config', 'state', 'vaults'])
const app = compose.services.vault
const appliance = nas.services.folio
assert.equal(app.build.target, 'runtime')
delete app.build
compose.name = 'notive-review'
nas.name = 'notive-review-nas'
nas['x-casaos'].architectures = [arch]
appliance.volumes = appliance.volumes.map((mount: string) => {
  assert.match(mount, /^\/DATA\/AppData\/folio\/(vaults|config|state|backups):\/data\/\1$/)
  return mount.replace('/AppData/folio/', '/AppData/notive-review/')
})
for (const service of [app, appliance]) {
  assert.equal(service.read_only, true)
  assert.deepEqual(service.cap_drop, ['ALL'])
  assert.deepEqual(service.security_opt, ['no-new-privileges:true'])
  service.image = image
  service.platform = 'linux/' + arch
  service.pull_policy = 'never'
  service.ports = ['127.0.0.1:4180:4180']
  service.environment = {
    PUBLIC_ORIGIN: 'http://localhost:4180',
    HOSTED_CLOUD: 'false',
    BACKUP_INTERVAL_HOURS: '24',
    BACKUP_RETENTION: '14',
  }
}

const root = resolve(output)
await mkdir(root, { mode: 0o700 })
await mkdir(join(root, 'deploy'), { mode: 0o700 })
const options = { flag: 'wx', mode: 0o600 }
await writeFile(join(root, 'compose.yaml'), stringify(compose), options)
await writeFile(join(root, 'deploy/casaos.yaml'), stringify(nas), options)
await writeFile(join(root, 'deploy/volumes.sh'), volumes, { ...options, mode: 0o700 })
console.log('Private Compose and ZimaOS templates prepared for ' + image)
