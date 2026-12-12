import './stage.mjs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const platform = process.argv[2]
if (platform !== 'android' && platform !== 'ios') throw Error('Choose android or ios.')
// Windows cannot create the SwiftPM directory symlink without developer mode.
// Copying validates the iOS web payload. macOS must perform the full sync.
const command = platform === 'ios' && process.platform === 'win32' ? 'copy' : 'sync'
if (command === 'copy')
  console.log('Windows iOS assets only. Run the full iOS sync on macOS before Xcode.')
const root = resolve(import.meta.dirname, '..')
const child = spawnSync(
  process.execPath,
  ['node_modules/@capacitor/cli/bin/capacitor', command, platform],
  {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, CAP_TELEMETRY_DISABLED: '1' },
  },
)
if (child.error) throw child.error
process.exitCode = child.status ?? 1
