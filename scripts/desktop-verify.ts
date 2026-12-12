// Read resources in place. This also verifies packages for a different CPU
// without asking Windows to execute the cross-compiled application.
import { strict as assert } from 'node:assert'
import { existsSync, readFileSync as read } from 'node:fs'
import { join } from 'node:path'

const [arch, directory, installed] = process.argv.slice(2)
assert.ok(
  (arch === 'x64' || arch === 'arm64') && directory,
  'Usage: node scripts/desktop-verify.ts x64|arm64 <release folder> [installed or extracted folder]',
)
const config = JSON.parse(
  read(new URL('../apps/desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
)
const machine = arch === 'arm64' ? 0xaa64 : 0x8664
const name = config.mainBinaryName + '.exe'
const setup = config.productName + '_' + config.version + '_' + arch + '-setup.exe'
const loader = 'WebView2Loader.dll'

function pe(data: Buffer, expected: number, gui = true) {
  const u16 = (offset: number) => data.readUInt16LE(offset)
  const u32 = (offset: number) => data.readUInt32LE(offset)
  const header = u32(0x3c)
  assert.ok(u16(0) === 0x5a4d && u32(header) === 0x4550, 'Expected a PE image.')
  assert.equal(u16(header + 4), expected, 'Unexpected CPU architecture.')
  const optional = header + 24
  const bits = u16(optional)
  assert.equal(bits, expected === 0x14c ? 0x10b : 0x20b)
  if (gui) assert.equal(u16(optional + 68), 2, 'Expected the Windows GUI subsystem.')
  const directory = optional + (bits === 0x20b ? 112 : 96)
  const sections = optional + u16(header + 20)
  const offset = (rva: number) => {
    for (let i = 0; i < u16(header + 6); i++) {
      const section = sections + i * 40
      const delta = rva - u32(section + 12)
      if (delta >= 0 && delta < u32(section + 16)) return u32(section + 20) + delta
    }
    throw Error('Resource lies outside the PE sections.')
  }
  const imports = new Set<string>()
  for (let next = offset(u32(directory + 8)); u32(next + 12); next += 20) {
    const start = offset(u32(next + 12))
    const end = data.indexOf(0, start)
    assert.ok(end > start)
    imports.add(data.toString('ascii', start, end).toLowerCase())
  }
  function resource(type: number) {
    const root = offset(u32(directory + 16))
    const parts: Buffer[] = []
    function visit(address: number, depth: number) {
      assert.ok(depth < 3)
      const length = u16(address + 12) + u16(address + 14)
      for (let i = 0; i < length; i++) {
        const entry = address + 16 + i * 8
        if (depth === 0 && u32(entry) !== type) continue
        const value = u32(entry + 4)
        const target = root + (value & 0x7fffffff)
        if (value >>> 31) visit(target, depth + 1)
        else {
          const start = offset(u32(target))
          const size = u32(target + 4)
          assert.ok(size > 0 && start + size <= data.length)
          parts.push(data.subarray(start, start + size))
        }
      }
    }
    visit(root, 0)
    return parts
  }
  return { imports, resource }
}

const app = read(join(directory, name))
if (process.env.USERPROFILE) {
  for (const path of [process.env.USERPROFILE, process.env.USERPROFILE.replaceAll('\\', '/')]) {
    assert.ok(
      !app.includes(Buffer.from(path)) && !app.includes(Buffer.from(path, 'utf16le')),
      'The release executable includes a local profile path. Use the desktop build script.',
    )
  }
}
const { imports, resource } = pe(app, machine)
const icon = read(new URL('../apps/desktop/src-tauri/icons/icon.ico', import.meta.url))
const entries = resource(3)
const groups = resource(14)
const manifests = resource(24)
assert.equal(groups.length, 1, 'Expected an application icon.')
assert.equal(entries.length, icon.readUInt16LE(4))
for (let i = 0; i < entries.length; i++) {
  const start = icon.readUInt32LE(6 + i * 16 + 12)
  const length = icon.readUInt32LE(6 + i * 16 + 8)
  assert.ok(
    entries.some((item) => item.equals(icon.subarray(start, start + length))),
    'Compiled icon differs from the checked-in artwork.',
  )
}
assert.ok(resource(16).length, 'Missing version metadata.')
assert.equal(manifests.length, 1, 'Expected exactly one application manifest.')
const xml = manifests[0].toString()
for (const marker of [
  'Microsoft.Windows.Common-Controls',
  'level="asInvoker"',
  'uiAccess="false"',
  'PerMonitorV2',
  'longPathAware',
])
  assert.ok(xml.includes(marker), 'Missing Windows manifest setting ' + marker)

// The Tauri NSIS bootstrapper is 32-bit for both 64-bit payloads.
const bootstrap = pe(read(join(directory, 'bundle', 'nsis', setup)), 0x14c).resource
assert.ok(bootstrap(14).length && bootstrap(16).length, 'Missing installer icon or metadata.')
const dynamic = imports.has(loader.toLowerCase())
for (const dll of imports) {
  assert.ok(
    !/^(?:libgcc|libwinpthread|libunwind|libc\+\+|libstdc\+\+)/.test(dll),
    'A compiler runtime dependency needs to be bundled or linked statically.',
  )
}
if (dynamic) {
  pe(read(join(directory, loader)), machine, false)
  const template = read(join(directory, 'nsis', arch, 'installer.nsi'), 'utf8')
  assert.ok(template.includes('/oname=' + loader), 'The dynamic WebView2 loader was omitted from NSIS.')
}
if (installed) {
  for (const file of dynamic ? [name, loader] : [name]) {
    const path = join(installed, file)
    assert.ok(
      existsSync(path) && read(path).equals(read(join(directory, file))),
      'Installed or extracted payload differs from ' + file,
    )
  }
}
console.log(
  'PASS  ' +
    arch +
    ' PE, manifest, icons, version, WebView2 loader and NSIS' +
    (installed ? ' payload' : ''),
)
