import { it, expect } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'

const run = promisify(execFile)
const version = JSON.parse(await readFile('package.json', 'utf8')).version
it.each(['amd64', 'arm64'])(
  'prepares a self-contained %s Docker launch without a network pull or secrets',
  async (arch) => {
    const parent = await mkdtemp(join(tmpdir(), 'notive-compose-'))
    try {
      const dir = join(parent, arch)
      const args = ['deploy/offline.ts', arch, 'a1234b6789cd', dir]
      await run(process.execPath, args, {
        env: {
          ...process.env,
          FOLIO_IMAGE: 'unused',
          BIND_ADDRESS: '0.0.0.0',
          GOOGLE_CLIENT_SECRET: 'unused',
        },
      })
      const read = (p: string) => readFile(join(dir, p), 'utf8')
      const spec = parse(await read('compose.yaml'))
      const nas = parse(await read('deploy/casaos.yaml'))
      expect(spec.name).toBe('notive-review')
      expect(spec.services.vault.volumes).toEqual([
        'vaults:/data/vaults',
        'state:/data/state',
        'config:/data/config',
        'backups:/data/backups',
      ])
      expect(nas.name).toBe('notive-review-nas')
      expect(nas['x-casaos'].architectures).toEqual([arch])
      expect(nas.services.folio.volumes).toEqual(
        spec.services.vault.volumes.map((v: string) => '/DATA/AppData/notive-review/' + v),
      )
      for (const service of [spec.services.vault, nas.services.folio]) {
        expect(service).toMatchObject({
          platform: 'linux/' + arch,
          image: 'localhost/notive:' + version + '-a1234b6789cd-' + arch,
          pull_policy: 'never',
          ports: ['127.0.0.1:4180:4180'],
          read_only: true,
          cap_drop: ['ALL'],
          security_opt: ['no-new-privileges:true'],
        })
        expect(service).not.toHaveProperty('build')
        expect(service.environment).toEqual({
          PUBLIC_ORIGIN: 'http://localhost:4180',
          HOSTED_CLOUD: 'false',
          BACKUP_INTERVAL_HOURS: '24',
          BACKUP_RETENTION: '14',
        })
      }
      expect(await read('deploy/volumes.sh')).toBe(
        (await readFile('deploy/volumes.sh', 'utf8')).replaceAll('\r\n', '\n'),
      )
      const original = await read('compose.yaml')
      await expect(run(process.execPath, args)).rejects.toThrow('EEXIST')
      expect(await read('compose.yaml')).toBe(original)
    } finally {
      await rm(parent, { recursive: true, force: true })
    }
  },
)
