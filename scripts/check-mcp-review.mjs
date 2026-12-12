// The real SDK uses a loopback issuer and its own HTTPS port. The browser is
// the independent human owner's session. No saved credentials, traces or model.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash, X509Certificate } from 'node:crypto'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { chromium, expect } from '@playwright/test'
import { withMcpLoopback } from './check-mcp-loopback.ts'
import { button, dialog, fits } from '../tests/e2e/steps.ts'
const capture = process.argv.includes('--screenshots')
const size = { width: 1360, height: 880 }
await withMcpLoopback(async (site) => {
  const { ownerOrigin, resource, token, owner, notes, ai, signIn, dir } = site
  const cert = new X509Certificate(await readFile(join(dir, 'site.pem')))
  const pin = createHash('sha256')
    .update(cert.publicKey.export({ format: 'der', type: 'spki' }))
    .digest('base64')
  const browser = await chromium.launch({
    args: [
      '--ignore-certificate-errors-spki-list=' + pin,
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  const client = new Client({ name: 'notive-owner-check', version: '1.0.0' })
  try {
    const p = await browser.newPage({
      viewport: size,
      deviceScaleFactor: 1.25,
      locale: 'en-GB',
      colorScheme: 'light',
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(16000)
    const checkOwner = async (path, body) => {
      const r = await owner(path, body)
      assert.equal(r.status, 200)
      return r.json()
    }
    const doc = 'Work/Survey plan.md'
    const before = '# Field notes\n\n- Check the tide tables.\n- Charge the recorder.'
    const after =
      '# Field notes\n\n- [ ] Check the tide tables.\n- [ ] Charge the recorder.\n- [ ] Pack a spare battery.'
    const note = await checkOwner(notes, { path: doc, text: before })
    const read = () => checkOwner(notes + '/' + note.id)
    const bearer = await token()
    await client.connect(
      new StreamableHTTPClientTransport(new URL(resource), {
        authProvider: { token: async () => bearer },
      }),
    )
    const submit = async (text) => {
      const current = await read()
      const change = await client.callTool({
        name: 'update_note',
        arguments: { id: note.id, expectedRevision: current.revision, text },
      })
      assert.equal(change.structuredContent?.status, 'pending')
      assert.equal((await read()).text, current.text)
    }
    await submit(after)
    await p.goto(ownerOrigin + '/app/')
    await expect(p.getByText('Ready offline', { exact: true })).toBeVisible()
    await p.evaluate(async () => {
      await document.fonts.ready
    })
    if (capture)
      await p.screenshot({
        path: 'docs/screenshots/onboarding.jpg',
        quality: 95,
        animations: 'disabled',
      })
    await button(p, 'Self-hosted server').click()
    await button(dialog(p), 'Connect').click()
    await signIn(async (user, pass) => {
      await dialog(p).getByLabel('Username').fill(user)
      await dialog(p).getByLabel('Password').fill(pass)
      await button(dialog(p), 'Sign in').click()
    })
    await button(dialog(p), 'Test notes').click()
    await expect(button(p.locator('.treeScroll'), 'Survey plan')).toBeVisible()
    await button(p, 'AI Connections').click()
    const queue = button(p, 'Review changes')
    await expect(queue).toBeVisible()
    await expect(p.locator('main')).not.toContainText('spare battery')
    await queue.click()
    const modal = dialog(p)
    await expect(modal).toContainText(doc)
    await expect(modal.getByRole('region', { name: 'Current Markdown' })).toHaveText(before)
    await expect(modal.getByRole('region', { name: 'Proposed Markdown' })).toHaveText(after)
    if (capture) {
      await p.mouse.move(0, 0)
      await modal.screenshot({
        path: 'docs/screenshots/review.jpg',
        quality: 95,
        animations: 'disabled',
      })
    }
    await p.setViewportSize({ width: 390, height: 844 })
    await fits(p)
    assert.ok(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await expect(modal.getByRole('region', { name: 'Proposed Markdown' })).toHaveText(after)
    await p.setViewportSize(size)
    const concurrent = before + '\n- Meet at the footbridge.'
    const answer = await p.request.put(ownerOrigin + notes + '/' + note.id, {
      headers: { Origin: ownerOrigin, 'X-Folio-Client': '1' },
      data: { text: concurrent, expectedRevision: note.revision },
    })
    assert.equal(answer.status(), 200)
    const result = p.waitForResponse(
      (r) => r.url().includes('/ai/requests/') && r.request().method() === 'POST',
    )
    await button(modal, 'Approve changes').click()
    assert.equal((await result).status(), 412)
    assert.equal((await read()).text, concurrent)
    await expect(modal).toBeVisible()
    await button(modal, 'Cancel').click()
    await button(p, 'Reject').click()
    await expect(queue).toHaveCount(0)
    const proposal =
      '# Equipment\n\n<script>window.untrusted=true</script>\n\n- [ ] Pack batteries.\n\u202EVisible marker'
    await submit(proposal)
    await button(p.locator('main'), 'Refresh').first().click()
    await queue.click()
    await expect(modal).toContainText('invisible direction controls')
    await expect(modal.getByRole('region', { name: 'Proposed Markdown' })).toContainText(
      '⟦U+202E⟧Visible marker',
    )
    await expect(modal.locator('script')).toHaveCount(0)
    assert.equal(await p.evaluate(() => window.untrusted), undefined)
    await button(modal, 'Approve changes').click()
    const undo = button(p, 'Undo')
    await expect(undo).toBeVisible()
    const get = () => client.callTool({ name: 'get_note', arguments: { id: note.id } })
    assert.equal((await get()).structuredContent.text, proposal)
    const history = await checkOwner(ai)
    assert.ok(history.log.some((row) => row.path === doc && row.canUndo))
    await undo.click()
    await button(modal, 'Undo').click()
    await expect(modal).toHaveCount(0)
    assert.equal((await get()).structuredContent.text, concurrent)
    await expect(undo).toHaveCount(0)
    console.log(
      'Verified HTTPS MCP review in a separate Chromium owner session, phone layout, stale denial, literal untrusted content, approval, audit and byte-exact undo.',
    )
  } finally {
    await client.close()
    await browser.close()
  }
})
