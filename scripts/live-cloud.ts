import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'
import { chromium } from '@playwright/test'
import { z } from 'zod'
import { safeOrigin } from '../packages/security/paths.ts'
import { id } from '../packages/core/bytes.ts'
import { HttpProvider, cloudCapabilities } from '../packages/providers/index.ts'
import { json, RequestError, type Transport } from '../packages/providers/http.ts'
import { checkStorage } from '../packages/testing/storage-check.ts'

async function run() {
  const flags = parseArgs({
    options: {
      origin: { type: 'string' },
      provider: { type: 'string' },
      large: { type: 'boolean' },
      'create-test-vault': { type: 'boolean' },
    },
  }).values
  if (!flags['create-test-vault'] || !flags.origin || !process.stdin.isTTY)
    throw Error('Interactive consent and an explicit test origin are required.')
  const origin = safeOrigin(flags.origin)
  const provider = z.enum(['dropbox', 'google', 'onedrive']).parse(flags.provider)
  const browser = await chromium.launch({ headless: false })
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const page = await context.newPage()
    await page.goto(origin, { waitUntil: 'domcontentloaded' })
    console.log(
      'Use an empty test account on ' +
        origin +
        '. Connect ' +
        provider +
        ' and stop at the vault chooser.',
    )
    console.log(
      'This creates a separate folder, uploads a note and ' +
        (flags.large ? '12 MiB' : '4 KiB') +
        ' of binary data, then trashes its own empty file. It keeps the folder for review.',
    )
    if ((await prompt.question('Type CREATE TEST VAULT to continue. ')) !== 'CREATE TEST VAULT') return
    if (new URL(page.url()).origin !== origin) throw Error('Unexpected browser origin.')
    // Keep session cookies inside Playwright. Never print credentials, account IDs
    // or callback URLs. No saved profile, tracing or screenshot capture.
    const transport: Transport = async (url, init) => {
      if (new URL(url).origin !== origin) throw Error('Unexpected destination.')
      const headers = Object.fromEntries(new Headers(init.headers).entries())
      const data =
        init.body != null ? Buffer.from(await new Response(init.body).arrayBuffer()) : undefined
      const res = await context.request.fetch(url, {
        method: init.method,
        headers: { ...headers, origin },
        data,
        maxRedirects: 0,
        timeout: 130000,
      })
      try {
        const status = res.status()
        const body = status === 204 ? null : new Uint8Array(await res.body())
        return new Response(body, { status, headers: res.headers() })
      } finally {
        await res.dispose()
      }
    }
    const path = '/cloud/' + provider
    const info = await json<{ account?: string }>(
      origin,
      path + '/authorize',
      { returnOrigin: origin },
      transport,
    )
    if (!info.account) throw Error('Complete sign-in before starting a test.')
    const name = 'Folio verification ' + id()
    const vault = await json<{ id: string; name: string }>(
      origin,
      path + '/vaults',
      { name },
      transport,
    )
    if (vault.name !== name || !vault.id) throw Error('The test folder could not be confirmed.')
    console.log('Inspect this test folder after the run · ' + name)
    const client = new HttpProvider(
      { provider, origin, root: vault.id, account: info.account },
      cloudCapabilities[provider],
      transport,
    )
    const report = await checkStorage(client, info.account, flags.large)
    console.log(JSON.stringify({ date: new Date().toISOString(), provider, ...report }, null, 2))
  } finally {
    prompt.close()
    await browser.close()
  }
}
run().catch((error) => {
  process.exitCode = 1
  // Unexpected third-party errors can contain signed URLs. Only display
  // known static check labels and the HTTP status outside a debugger.
  const label =
    error instanceof RequestError
      ? 'HTTP ' + error.status
      : error instanceof Error && error.message.startsWith('Check failed at ')
        ? error.message
        : 'Check registration, test flags, browser install, session and provider status.'
  console.error('Provider check incomplete. ' + label)
})
