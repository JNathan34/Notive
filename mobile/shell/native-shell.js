// Loaded only from the packaged editor. All boundary checks also run in native code.
;(() => {
  'use strict'
  const cap = window.Capacitor
  const platform = cap?.getPlatform?.()
  const allowed = { android: 'https:', ios: 'capacitor:' }
  if (
    !Object.hasOwn(allowed, platform) ||
    location.protocol !== allowed[platform] ||
    location.host !== 'notive.localhost' ||
    window.top !== window
  ) {
    throw Error('Open the installed app to use native features.')
  }
  const invoke = (method, options) => cap.nativePromise('VaultDevice', method, options)
  const update = (method, options) => cap.nativePromise('AppUpdates', method, options)
  const partSize = 192 * 1024
  function encodedChunk(bytes) {
    let block = ''
    for (let i = 0; i < bytes.length; i += 8192)
      block += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(block)
  }
  const validSession = /^[A-Za-z0-9_-]{43}$/
  const originOf = (value) => {
    const url = new URL(value)
    if (
      url.protocol !== 'https:' ||
      url.origin !== value ||
      url.hostname.length > 253 ||
      (!url.hostname.startsWith('[') &&
        url.hostname
          .split('.')
          .some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) ||
      url.hostname.endsWith('.') ||
      url.hostname === 'notive.localhost' ||
      url.hostname === 'tauri.localhost' ||
      url.port === '0'
    ) {
      throw Error('Use a secure server address.')
    }
    return value
  }
  let exporting = false
  const save = async (blob, name) => {
    if (exporting) throw Error('Finish your previous export first.')
    if (!(blob instanceof Blob) || blob.size > 600 * 1024 * 1024)
      throw Error('This file is too large for the mobile export. Export folders separately.')
    const title = Array.from(
      String(name)
        .normalize('NFC')
        .replace(/[\x00-\x1f\x7f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/g, '_')
        .replace(/^\.+|[ .]+$/g, ''),
    )
    const encoder = new TextEncoder()
    while (encoder.encode(title.join('')).length > 220) title.splice(Math.floor(title.length / 2), 1)
    let id
    exporting = true
    try {
      const job = await invoke('exportStart', { name: title.join('') || 'Export', size: blob.size })
      id = job.id
      for (let offset = 0; offset < blob.size; offset += partSize) {
        const bytes = new Uint8Array(await blob.slice(offset, offset + partSize).arrayBuffer())
        await invoke('exportChunk', { id, offset, data: encodedChunk(bytes) })
      }
      await invoke('exportFinish', { id })
    } catch (error) {
      if (id) await invoke('exportCancel', { id }).catch(() => {})
      if (error?.code === 'CANCELLED') throw new DOMException('Export cancelled.', 'AbortError')
      throw error
    } finally {
      exporting = false
    }
  }
  const bridge = Object.freeze({
    platform,
    save,
    ...(platform === 'android' && {
      updateInfo: () => update('updateInfo'),
      openStore: () => update('openStore'),
      async applyUpdate(record, signature, data) {
        if (!(data instanceof Uint8Array) || !data.length || data.length > 25 * 1024 * 1024)
          throw Error('Invalid Android update.')
        const { id } = await update('begin', { record, signature })
        try {
          for (let offset = 0; offset < data.length; offset += partSize) {
            const chunk = encodedChunk(data.subarray(offset, offset + partSize))
            await update('append', { id, offset, data: chunk })
          }
          return (await update('finish', { id })).status
        } catch (error) {
          await update('cancel', { id }).catch(() => {})
          throw error
        }
      },
    }),
    async openExternal(url) {
      const parsed = new URL(url)
      if (
        originOf(parsed.origin) + '/pair/' + parsed.hash !== url ||
        !/^#[A-Za-z0-9_-]{32,80}$/.test(parsed.hash)
      )
        throw Error('Invalid sign-in request.')
      await invoke('openExternal', { url })
    },
    async getSession(origin) {
      const result = await invoke('getSession', { origin: originOf(origin) })
      if (result?.token == null) return null
      if (!validSession.test(result.token)) throw Error('Please sign in again.')
      return result.token
    },
    async setSession(origin, token) {
      if (token !== null && (typeof token !== 'string' || !validSession.test(token)))
        throw Error('Invalid session. Please sign in again.')
      await invoke('setSession', { origin: originOf(origin), token })
    },
  })
  Object.defineProperty(window, 'NotiveMobile', { value: bridge })
  document.documentElement.dataset.mobile = platform
  if (window.MutationObserver) {
    const applyStyle = () => {
      const style = document.documentElement.dataset.theme === 'dark' ? 'DARK' : 'LIGHT'
      cap.nativePromise('SystemBars', 'setStyle', { style }).catch(() => {})
    }
    new MutationObserver(applyStyle).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
  }
  // In addition to visibilitychange, Android and iOS emit a foreground event
  // when returning from the picker, a browser or an OS suspension.
  window.addEventListener('notive-resume', () => {
    window.dispatchEvent(new Event('focus'))
    window.visualViewport?.dispatchEvent(new Event('resize'))
  })
  if (platform === 'android') {
    const changed = new WeakSet()
    window.addEventListener(
      'input',
      (event) => {
        const target = event.target
        if (target?.type === 'search') return
        const dialog = target?.closest?.('dialog[open]')
        if (dialog) changed.add(dialog)
      },
      true,
    )
    window.addEventListener('notive-back', (event) => {
      if (exporting || document.querySelector('[data-native-pending="true"], .attachmentProgress')) {
        event.preventDefault()
        return
      }
      const stack = document.querySelectorAll('dialog[open]')
      const active = stack[stack.length - 1]
      if (active) {
        event.preventDefault()
        // Edited forms and in-progress transfers require an explicit on-screen
        // choice. A system back gesture must not silently discard their input.
        if (!changed.has(active) && !active.querySelector('progress, [aria-busy="true"]')) {
          active.dispatchEvent(new Event('cancel', { cancelable: true }))
        }
      } else if (document.querySelector('.desk.focus')) {
        event.preventDefault()
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      }
    })
  }
})()
