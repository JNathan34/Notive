import type { Installed, SignedUpdate } from '../security/updates.ts'
import { environment, signedText, toHex } from '../security/updates.ts'
import { mobileHost, nativeShell } from './shell.ts'

type Updates = {
  updateInfo: () => Promise<unknown>
  applyUpdate: (record: string, signature: string, data: Uint8Array) => Promise<string>
  openStore: () => Promise<void>
}
type Call = (
  name: string,
  body?: Uint8Array,
  options?: { headers: Record<string, string> },
) => Promise<unknown>
const mobile = () => mobileHost() as (ReturnType<typeof mobileHost> & Partial<Updates>) | undefined
const windows = () =>
  (window as Window & { __TAURI__?: { core?: { invoke?: Call } } }).__TAURI__?.core?.invoke
export const canUpdate = () => nativeShell() && mobileHost()?.platform !== 'ios'

export async function installedVersion(): Promise<Installed> {
  const m = mobile()
  const raw = m ? await m.updateInfo?.() : await windows()?.('update_info')
  const client = environment.safeParse(raw)
  if (!client.success || client.data.target.startsWith('android-') !== !!m)
    throw Error('Could not identify this installation. Reopen Notive and try again.')
  return client.data
}

export async function installVerified(item: SignedUpdate, data: Uint8Array) {
  const record = signedText(item.release)
  const m = mobile()
  if (m && item.release.target === 'android-play' && m.openStore && !data.length) {
    await m.openStore()
    return 'Check Google Play to finish updating.'
  }
  if (m && item.release.target === 'android-review' && m.applyUpdate) {
    const result = await m.applyUpdate(record, item.signature, data)
    if (result === 'settings')
      return 'Android needs permission to open this update. Return here and choose Install again after reviewing the setting.'
    if (result === 'opened')
      return 'Confirm the update in the Android installer. Your local vaults stay on this device.'
  }
  const invoke = windows()
  if (!m && invoke && item.release.target.startsWith('windows-')) {
    const result = await invoke('install_update', data, {
      headers: {
        'X-Notive-Record': toHex(new TextEncoder().encode(record)),
        'X-Notive-Signature': item.signature,
      },
    })
    if (result === 'cancelled') return 'Update cancelled. Your current version is unchanged.'
    if (result === 'opened')
      return 'Windows is opening the installer. Notive will reopen when it finishes.'
  }
  throw Error('The installer could not start. Your current version is unchanged.')
}
