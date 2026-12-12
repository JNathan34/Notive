import { safeOrigin } from '../security/paths.ts'
import type { Cloud } from '../types/index.ts'

interface Mobile {
  platform: 'android' | 'ios'
  save(blob: Blob, name: string): Promise<void>
  openExternal(url: string): Promise<void>
  getSession(origin: string): Promise<string | null>
  setSession(origin: string, token: string | null): Promise<void>
}
type Invoke = <T>(method: string, args: Record<string, string | null>) => Promise<T>
type Host = Window & { __TAURI__?: { core?: { invoke?: Invoke } }; NotiveMobile?: Mobile }
const host = () => (typeof window === 'undefined' ? undefined : (window as Host))
const invoke = () => host()?.__TAURI__?.core?.invoke
export const mobileHost = () => host()?.NotiveMobile
export const nativeShell = () => !!(invoke() || mobileHost())
const opaque = /^[a-zA-Z0-9_-]{43}$/
export function secureOrigin(input: string) {
  const origin = safeOrigin(input)
  if (
    !origin.startsWith('https://') ||
    origin !== input ||
    new URL(origin).hostname.endsWith('.') ||
    ['https://tauri.localhost', 'https://notive.localhost'].includes(origin)
  )
    throw Error('Enter the HTTPS address of a trusted server.')
  return origin
}
export async function getSession(origin: string) {
  const mobile = mobileHost()
  const call = invoke()
  secureOrigin(origin)
  const token = mobile
    ? await mobile.getSession(origin)
    : await call?.<string | null>('get_session', { origin })
  if (token != null && !opaque.test(token)) throw Error('Sign in again to replace this device session.')
  return token
}
export async function storeSession(origin: string, token: string | null) {
  const mobile = mobileHost()
  const call = invoke()
  secureOrigin(origin)
  if (token !== null && !opaque.test(token))
    throw Error('Invalid session response. Start sign-in again.')
  if (mobile) return mobile.setSession(origin, token)
  if (call) return call<void>('set_session', { origin, token })
  throw Error('Open the installed app to save a device session.')
}
export async function openPairing(origin: string, ticket: string) {
  if (!opaque.test(ticket)) throw Error('Invalid sign-in request.')
  const url = secureOrigin(origin) + '/pair/#' + ticket
  const mobile = mobileHost()
  const call = invoke()
  if (mobile) return mobile.openExternal(url)
  if (call) return call<void>('open_pairing', { url })
  throw Error('Open the installed app to connect this device.')
}
export function providerLogin(kind: Cloud, url: string) {
  const authority = {
    google: 'accounts.google.com',
    dropbox: 'www.dropbox.com',
    onedrive: 'login.microsoftonline.com',
  }
  const target = new URL(url)
  if (
    nativeShell() ||
    target.protocol !== 'https:' ||
    target.hostname !== authority[kind] ||
    target.port ||
    target.username ||
    target.password ||
    target.hash
  )
    throw Error('Unexpected provider sign-in address.')
  return target.href
}
