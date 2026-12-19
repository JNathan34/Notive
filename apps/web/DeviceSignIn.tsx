import { useEffect, useState } from 'react'
import { ExternalLink, ShieldCheck } from 'lucide-react'
import { json, RequestError } from '../../packages/providers/http.ts'
import { openPairing, secureOrigin, storeSession } from '../../packages/providers/shell.ts'
import { errorText } from '../../packages/core/bytes.ts'
import type { Remote } from '../../packages/types/index.ts'
import { Danger } from '../../packages/ui/controls.tsx'

type Challenge = { ticket: string; proof: string; code: string; expires: number }
type Poll = { state: 'pending' } | { state: 'approved'; token: string; expires: number }
const base = '/auth/device/'
const opaque = /^[a-zA-Z0-9_-]{43}$/

// Only the opaque browser ticket leaves the installed app. The redirect lands on the
// HTTPS server. No custom URI scheme, local listening port or clipboard is needed.
export async function startDevice(origin: string, provider: Remote | 'account', expectedUser?: string) {
  const c = await json<Challenge>(secureOrigin(origin), base + 'start', { provider, expectedUser })
  if (
    !c ||
    !opaque.test(c.ticket) ||
    !opaque.test(c.proof) ||
    !/^[0-9]{8}$/.test(c.code) ||
    !Number.isSafeInteger(c.expires)
  )
    throw Error('This server did not return a valid sign-in request.')
  return c
}

export function DeviceSignIn({
  origin,
  challenge,
  complete,
  cancel,
  renew,
}: {
  origin: string
  challenge: Challenge
  complete: () => Promise<void>
  cancel: () => void
  renew: boolean
}) {
  const [message, warn] = useState('')
  const [ended, finish] = useState(false)
  const [saving, save] = useState(false)
  const launch = () =>
    openPairing(origin, challenge.ticket).catch(() => {
      warn('The browser did not open. Check that your device has a default browser and try again.')
    })
  useEffect(() => {
    let stopped = false,
      consumed = false,
      active = false
    let timer: ReturnType<typeof setTimeout>
    const { ticket, proof } = challenge
    const deadline = Date.now() + 600000
    const poll = async () => {
      if (stopped || active || consumed) return
      clearTimeout(timer)
      active = true
      let delay = 2500
      try {
        if (Date.now() > deadline) throw Error('Sign-in expired. Start again to get a new code.')
        const answer = await json<Poll>(origin, base + 'poll', { ticket, proof })
        if (stopped) return
        if (answer.state === 'approved') {
          consumed = true
          save(true)
          await storeSession(origin, answer.token)
          if (!stopped) await complete()
          return
        }
        if (answer.state !== 'pending') throw Error('This sign-in is no longer active.')
        warn('')
      } catch (e) {
        if (stopped) return
        if (
          !consumed &&
          (e instanceof TypeError ||
            (e instanceof DOMException && e.name === 'TimeoutError') ||
            (e instanceof RequestError && (e.status === 429 || e.status >= 500)))
        ) {
          delay = e instanceof RequestError ? Math.max(5000, e.retryMs) : 5000
          warn('Waiting to reconnect. Keep this screen open while we retry.')
        } else {
          warn(errorText(e))
          finish(true)
          save(false)
          return
        }
      } finally {
        active = false
      }
      if (!stopped) timer = setTimeout(poll, delay)
    }
    const resume = () => {
      if (!document.hidden) void poll()
    }
    void launch()
    timer = setTimeout(poll, 2000)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    window.addEventListener('notive-resume', resume)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
      window.removeEventListener('notive-resume', resume)
      if (!consumed) void json(origin, base + 'poll', { ticket, proof, cancel: true }).catch(() => {})
    }
  }, [origin, challenge])
  return (
    <div className="stack">
      <p>
        <ShieldCheck /> Finish signing in at <strong>{new URL(origin).host}</strong> in your browser.
      </p>
      {renew && <p>Choose Renew access in the browser before entering this code.</p>}
      {!ended && !saving && (
        <>
          <output className="pairCode" aria-label="Sign-in code">
            {challenge.code.slice(0, 4)} {challenge.code.slice(4)}
          </output>
          <p>
            Enter this code only on that site. It expires in 10 minutes. Return here after approving the
            connection.
          </p>
        </>
      )}
      {saving && <p role="status">Opening your account…</p>}
      <Danger message={message} />
      <div className="actions">
        <button type="button" className="plain" disabled={saving} onClick={cancel}>
          {ended ? 'Back' : 'Cancel sign-in'}
        </button>
        {!ended && !saving && (
          <button type="button" className="secondary" onClick={() => void launch()}>
            <ExternalLink />
            Open browser again
          </button>
        )}
      </div>
    </div>
  )
}
