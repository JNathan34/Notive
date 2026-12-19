import { useSyncExternalStore } from 'react'
import type { Cloud, Remote } from '../../packages/types/index.ts'
import { nativeShell } from '../../packages/providers/shell.ts'
import { brand } from '../../packages/ui/brand.ts'

export const hosted = (import.meta.env.VITE_HOSTED_ORIGIN ?? brand.hostedOrigin) as string
const review = 'https://notive-test.plexpoint.uk'
export function hostedWeb() {
  return !nativeShell() && (location.origin === hosted || location.origin === review)
}

interface Services {
  accounts: boolean
  storage?: Cloud[]
  failed?: boolean
}
let current: Services = { accounts: false }
const listeners = new Set<() => void>()
let inFlight: Promise<Services> | undefined

// Read public capabilities only. A gated test site needs its review cookie.
// The public site sends no cookies, vault details or device credentials.
async function get(path: string, origin = location.origin) {
  const response = await fetch(origin + path, {
    cache: 'no-store',
    credentials: location.origin === review ? 'same-origin' : 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: path === '/api/v1/setup' ? { 'X-Folio-Client': '1' } : undefined,
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json'))
    throw Error('Service status unavailable.')
  return response.json()
}

export async function nativeAccountAvailable() {
  return (await get('/availability.json', hosted)).accounts === 'passkey'
}

async function read(): Promise<Services> {
  let accounts = current.accounts
  try {
    const manifest = await get('/availability.json')
    accounts = manifest.accounts === 'passkey'
    if (manifest.storage === 'local') return { accounts, storage: [] }
    if (manifest.storage === 'broker') {
      const info = await get('/api/v1/setup')
      if (info.cloudOnly === true && Array.isArray(info.available)) {
        const providers: Cloud[] = ['google', 'onedrive', 'dropbox']
        return { accounts, storage: providers.filter((kind) => info.available.includes(kind)) }
      }
    }
  } catch {
    // Offline and unreachable are different from an explicitly disabled provider.
  }
  return { accounts, failed: true }
}

export function checkHostedServices() {
  if (!hostedWeb()) return Promise.resolve(current)
  return (inFlight ??= read().then((next) => {
    inFlight = undefined
    current = next
    listeners.forEach((notify) => notify())
    return next
  }))
}
function refresh() {
  void checkHostedServices()
}
function subscribe(notify: () => void) {
  if (!hostedWeb()) return () => {}
  if (!listeners.size) {
    refresh()
    window.addEventListener('online', refresh)
  }
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
    if (!listeners.size) window.removeEventListener('online', refresh)
  }
}
export function useHostedServices() {
  return useSyncExternalStore(subscribe, () => current)
}
export function StorageStatus({ kind }: { kind: Remote }) {
  const { storage, failed } = useHostedServices()
  if (kind === 'server' || !hostedWeb()) return null
  const status = failed
    ? 'Check status'
    : !storage
      ? 'Checking…'
      : storage.includes(kind)
        ? 'Connect'
        : 'Sign-in off'
  return (
    <span id={'storage-status-' + kind} className="storageStatus">
      {status}
    </span>
  )
}
