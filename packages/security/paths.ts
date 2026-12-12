import type { Access, Grant } from '../types/index.ts'

const forbidden = /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069<>:"\\|?*]/u
const device = /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?: *\.|$)/i
const infrastructure = /^(?:\.git|\.obsidian|\.vault|\.trash|\.folio(?:-.+)?|node_modules)$/i
export const fold = (s: string) => s.normalize('NFC').toUpperCase().toLowerCase()
export function pathOf(raw: string) {
  if (typeof raw !== 'string' || !raw || raw.length > 1024 || raw.split('/').length > 64)
    throw Error('Choose a shorter, relative path.')
  const path = raw.normalize('NFC')
  for (const part of path.split('/')) {
    if (
      !part ||
      part === '.' ||
      part === '..' ||
      part.trim() !== part ||
      part.endsWith('.') ||
      forbidden.test(part) ||
      device.test(part) ||
      infrastructure.test(part) ||
      new TextEncoder().encode(part).length > 240
    )
      throw Error(
        'Unsupported or reserved file name. Use ordinary names without trailing dots, special characters or hidden system folders.',
      )
  }
  return path
}
export function segment(s: string) {
  if (s.includes('/')) throw Error('Enter just a name. Choose a folder separately.')
  return pathOf(s)
}
export function notePath(path: string) {
  if (!path.trim() || path.endsWith('/') || /(^|\/)\.md$/i.test(path))
    throw Error('Enter a note title.')
  return pathOf(/\.md$/i.test(path) ? path : path + '.md')
}
export const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const leaf = (path: string) => path.split('/').at(-1) ?? ''
export const title = (path: string) => leaf(path).replace(/\.md$/i, '')
export const stem = (path: string) => path.replace(/\.md$/i, '')
export const join = (folder: string, child: string) => (folder ? folder + '/' + child : child)
export const inside = (path: string, dir: string) =>
  dir === '' || path === dir || path.startsWith(dir + '/')
export const foldersOf = (path: string) =>
  path
    .split('/')
    .slice(0, -1)
    .map((_, i, a) => a.slice(0, i + 1).join('/'))
export function relativeTo(from: string, to: string) {
  const a = folderOf(from).split('/').filter(Boolean),
    b = to.split('/')
  while (a.length && a[0] === b[0]) {
    a.shift()
    b.shift()
  }
  return [...a.map(() => '..'), ...b].join('/')
}
export function resolveRelative(from: string, ref: string) {
  const base = ref.startsWith('/') ? [] : folderOf(from).split('/').filter(Boolean)
  for (const part of ref.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!base.length) return undefined
      base.pop()
    } else base.push(part)
  }
  try {
    return pathOf(base.join('/'))
  } catch {
    return undefined
  }
}
export function checkTree(paths: Iterable<{ path: string; kind: string }>) {
  const seen = new Map<string, { path: string; kind: string }>()
  for (const item of paths) {
    const path = pathOf(item.path),
      key = fold(path)
    if (seen.has(key)) throw Error('A file or folder already exists at ' + path)
    seen.set(key, { path, kind: item.kind })
  }
  for (const { path } of Array.from(seen.values())) {
    for (const p of foldersOf(path)) {
      const key = fold(p),
        entry = seen.get(key)
      if (entry && (entry.kind !== 'folder' || entry.path !== p))
        throw Error('Folder conflicts with ' + entry.path)
      seen.set(key, { kind: 'folder', path: p })
    }
  }
}
export function allowed(
  grant: Grant,
  vault: string,
  path: string,
  permission: Access,
  time = Date.now(),
) {
  if (
    !vault ||
    grant.vault !== vault ||
    grant.paused ||
    grant.expires <= time ||
    !Number.isFinite(grant.expires) ||
    !grant.permissions.includes(permission)
  )
    return false
  try {
    const target = pathOf(path)
    return grant.folders.some((dir) => inside(target, dir === '' ? '' : pathOf(dir)))
  } catch {
    return false
  }
}
export function requireAccess(grant: Grant, vault: string, path: string, permission: Access) {
  if (!allowed(grant, vault, path, permission)) throw Error('Access denied')
}
export function safeOrigin(value: string) {
  const u = new URL(value)
  if (
    !/^https?:\/\/[^\\/?#@\s]+\/?$/i.test(value) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== '/' ||
    !(
      u.protocol === 'https:' ||
      (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
    )
  )
    throw Error('Use an HTTPS origin or HTTP on localhost.')
  return u.origin
}
