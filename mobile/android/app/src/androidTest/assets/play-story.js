// This script is packaged in the instrumentation APK only. It uses the same
// buttons, forms and editor as a person and creates a separate, local-only vault.
;(() => {
  const notes = [
    [
      'First crossing',
      `# First crossing

The lights of the town stretch out across the water. The ferry leaves a white line in the bay. From the deck I can see the first flash of the lighthouse.

- [x] Book the ferry
- [ ] Print the walking map

Next stop, [[Harbour walk]].`,
    ],
    [
      'Harbour walk',
      `# Harbour walk

Follow the sea wall past the pier. At the last blue door, take the stone steps down to the beach.

Look for [[Sea glass]] at low tide. Follow the path back through the [[Old town]].

#walks`,
    ],
    [
      'Sea glass',
      `# Sea glass

Most pieces here are pale green. One was the blue of ink, with a tiny star stamped into the rim.

- [ ] Sketch the blue fragment

See [[Sketchbook]] and [[Tide pools]].`,
    ],
    [
      'Sketchbook',
      `# Sketchbook

A pocket notebook for the colours of [[Old town]]. Ultramarine for the doors, burnt sienna for the roofs and a wash of grey for the rain.

- [ ] Sharpen the pencils
- [x] Pack a water brush

#drawing`,
    ],
    [
      'Old town',
      `# Old town

A bakery with a yellow awning opens onto the square. From the hill above it you can watch the ferry slip past the lighthouse and disappear behind the island.

Take the [[Sketchbook]] up there before sunset for a view of the whole [[Harbour walk]].`,
    ],
    [
      'Tide pools',
      `# Tide pools

At low tide the pools hold tiny, upside-down patches of sky. Look for anemones in the shaded cracks.

- [ ] Draw the shoreline at low tide

Follow [[Harbour walk]] back to the pier.`,
    ],
    [
      'Island journal',
      `# Island journal

A pocket notebook, a pencil and two days on the island. The ferry leaves at six, just as the sun reaches the cliffs.

## Saturday

Follow the [[Harbour walk]] to [[Old town]] for coffee.

## Sunday

Look for [[Sea glass]] near the [[Tide pools]]. Save a page in the [[Sketchbook]] for the crossing home.

- [x] Pack the field notebook
- [ ] Check the return ferry`,
    ],
  ]
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const wait = async (step, check, ms = 15000) => {
    const until = Date.now() + ms
    do {
      const value = check()
      if (value) return value
      await pause(120)
    } while (Date.now() < until)
    throw Error(step)
  }
  const visible = (item) => item && item.getClientRects().length && !item.disabled
  const one = (selector) => document.querySelector(selector)
  const button = (name) =>
    [...(one('dialog[open]') || document).querySelectorAll('button')].find(
      (item) => visible(item) && (item.getAttribute('aria-label') || item.textContent.trim()) === name,
    )
  const click = async (name) => {
    const control = await wait('button-' + name, () => button(name))
    control.click()
    await pause(150)
  }
  const fill = async (selector, value) => {
    const input = await wait('input', () => one(selector))
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.blur()
    await pause(180)
  }
  const ready = async () => {
    await wait('save', () => !one('[data-native-pending="true"],.attachmentProgress,dialog[open]'))
    await document.fonts.ready
    await pause(260)
  }
  const local = () =>
    window.NotiveMobile?.platform === 'android' &&
    !navigator.onLine &&
    location.origin === 'https://notive.localhost' &&
    !one('.pairCode,input[type="password"],[aria-label="Sign-in code"],.toast.critical')
  const requireSafe = () => {
    if (!local()) throw Error('unsafe-screen')
  }
  const frame = async (name) => {
    await ready()
    requireSafe()
    document.activeElement?.blur?.()
    await pause(350)
    window.notiveFrame = name
    await wait('capture', () => window.notiveFrame === 'continue', 30000)
    window.notiveFrame = 'waiting'
  }
  const create = async ([name, text]) => {
    await click('New note')
    await fill('dialog input[data-focus]', name)
    await click('Create note')
    await wait('note-name', () => document.body.innerText.includes(name))
    await click('Source')
    const editor = await wait('source', () => one('.cm-content[contenteditable=true]'))
    editor.focus()
    await wait(
      'source',
      () => document.activeElement === editor && editor.querySelector('.cm-placeholder'),
    )
    // Drive CodeMirror's own paste handler with a single in-memory fixture.
    // No access to the device clipboard or the editor's internal document.
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    if (editor.dispatchEvent(event)) throw Error('write')
    await wait('text', () => editor.textContent.includes(name))
    await ready()
    await click('Read')
    await wait('read', () => one('.prose h1')?.textContent === name)
    await ready()
  }
  const run = async () => {
    requireSafe()
    if (!one('.prose')?.textContent.includes('Offline notebook 早')) throw Error('unexpected-profile')
    await click('More')
    await click('Switch vault')
    await click('Add or import a vault')
    await click('Create a local vault')
    await fill('dialog input[data-focus]', 'Field notes')
    const starter = one('dialog input[type="checkbox"]')
    if (starter?.checked) starter.click()
    await click('Create vault')
    await ready()
    for (const note of notes) await create(note)
    await frame('01-journal')
    await click('Graph')
    await wait('network', () => one('.graphPlot canvas[aria-label]')?.width > 0)
    await pause(2300)
    await frame('02-graph')
    await click('Search')
    await fill('input[aria-label="Search notes"]', 'ferry')
    await wait('results', () =>
      ['Island journal', 'First crossing', 'Old town'].every((x) =>
        document.body.innerText.includes(x),
      ),
    )
    await frame('03-search')
    await click('More')
    await click('Tasks')
    await wait(
      'tasks',
      () =>
        document.body.innerText.includes('Print the walking map') &&
        document.body.innerText.includes('Sharpen the pencils'),
    )
    await frame('04-tasks')
    window.notiveFrame = 'done'
  }
  window.notiveFrame = 'waiting'
  run().catch((error) => {
    const safe =
      /^(?:button-[A-Za-z ]+|input|save|unsafe-screen|capture|note-name|source|write|text|read|unexpected-profile|network|results|tasks)$/
    window.notiveFrame = 'failed-' + (safe.test(error.message) ? error.message : 'interaction')
  })
})()
