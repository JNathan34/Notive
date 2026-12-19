// Browser-only ceremonies. Native apps use the same page in the system browser.
// The browser owns the credential. Notive receives a signed response.
import { json } from '../../packages/providers/http.ts'
import { nativeShell } from '../../packages/providers/shell.ts'

type Request =
  | { action: 'create'; name: string }
  | { action: 'login' }
  | { action: 'recover'; code: string }
  | { action: 'add'; account: string }

type Challenge = {
  flow: string
  options: {
    challenge: string
    rpId?: string
    rp?: PublicKeyCredentialRpEntity
    user?: { id: string; name: string; displayName: string }
    pubKeyCredParams: PublicKeyCredentialParameters[]
    excludeCredentials?: { id: string }[]
    timeout: number
  }
}
const encode = (data: ArrayBuffer) => {
  let text = ''
  for (const byte of new Uint8Array(data)) text += String.fromCharCode(byte)
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
const decode = (value: string) =>
  Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))

export const canUsePasskeys = () =>
  !nativeShell() && window.isSecureContext && !!window.PublicKeyCredential && !!navigator.credentials

export async function verifyPasskey(input: Request, signal: AbortSignal) {
  if (!canUsePasskeys()) throw Error('Open Notive in a browser that supports passkeys.')
  const origin = location.origin
  const { flow, options } = await json<Challenge>(origin, '/auth/passkey/start', input)
  signal.throwIfAborted()
  const base = { challenge: decode(options.challenge), timeout: options.timeout }
  let credential: Credential | null
  if (input.action === 'login') {
    if (options.rpId !== location.hostname) throw Error('Unexpected passkey service.')
    credential = await navigator.credentials.get({
      signal,
      publicKey: { ...base, rpId: options.rpId, userVerification: 'required' },
    })
  } else {
    const { user, rp, pubKeyCredParams, excludeCredentials } = options
    if (!user || !rp || rp.id !== location.hostname) throw Error('Unexpected passkey service.')
    credential = await navigator.credentials.create({
      signal,
      publicKey: {
        ...base,
        rp,
        user: { ...user, id: decode(user.id) },
        pubKeyCredParams,
        excludeCredentials: excludeCredentials?.map((entry) => ({
          id: decode(entry.id),
          type: 'public-key',
        })),
        authenticatorSelection: {
          residentKey: 'required',
          requireResidentKey: true,
          userVerification: 'required',
        },
        attestation: 'none',
      },
    })
  }
  signal.throwIfAborted()
  if (!(credential instanceof PublicKeyCredential)) throw Error('No passkey was selected.')
  const result = credential.response
  const clientDataJSON = encode(result.clientDataJSON)
  let response
  if (result instanceof AuthenticatorAttestationResponse) {
    response = { clientDataJSON, attestationObject: encode(result.attestationObject) }
  } else if (result instanceof AuthenticatorAssertionResponse && result.userHandle) {
    response = {
      clientDataJSON,
      authenticatorData: encode(result.authenticatorData),
      signature: encode(result.signature),
      userHandle: encode(result.userHandle),
    }
  } else throw Error('Select a passkey saved for this account.')
  await json(origin, '/auth/passkey/finish', {
    flow,
    credential: {
      id: credential.id,
      rawId: encode(credential.rawId),
      type: 'public-key',
      clientExtensionResults: {},
      response,
    },
  })
}
