// Embedded by review-page.mjs. The offline page permits only this script by its SHA-256.
{
  const panel = document.querySelector('#file-check')
  const picker = panel.querySelector('input')
  const status = panel.querySelector('[role=status]')
  const records = Array.from(document.querySelectorAll('#checksums [data-file]'))
  function show(message, state) {
    status.textContent = message
    status.dataset.state = state
  }

  if (globalThis.crypto?.subtle && typeof File.prototype.arrayBuffer === 'function') {
    panel.hidden = false
    picker.addEventListener('cancel', () => show('No file selected.', 'cancelled'))
    picker.addEventListener('change', async () => {
      const file = picker.files[0]
      if (!file) return
      picker.value = ''
      const expected = records.find((row) => row.dataset.file === file.name)
      if (!expected) {
        show('Choose one of the six downloads above with its original file name.', 'unknown')
        return
      }
      const platform = expected.querySelector('dt').textContent
      const fail = () =>
        show(platform + ' does not match. Stop and get a fresh copy from the owner.', 'mismatch')
      // Reject unrelated files and unexpected sizes before reading anything into memory.
      if (file.size !== Number(expected.dataset.bytes)) return fail()
      const restoreFocus = document.activeElement === picker
      picker.disabled = true
      show('Checking ' + platform + ' on this device…', 'checking')
      try {
        const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
        const digest = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
        if (digest !== expected.querySelector('code').textContent) return fail()
        show(platform + ' matches the SHA-256 in this copy of the guide.', 'match')
      } catch {
        show('Could not read the package. Save a copy on this device and try again.', 'error')
      } finally {
        picker.disabled = false
        if (restoreFocus && document.activeElement === document.body)
          picker.focus({ preventScroll: true })
      }
    })
  }
}
