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
  const validSession = /^[A-Za-z0-9_-]{32,128}$/
  const originOf = (value) => {
    const url = new URL(value)
    if (
      url.protocol !== 'https:' ||
      url.origin !== value ||
      url.hostname.endsWith('.') ||
      url.hostname === 'notive.localhost' ||
      url.port === '0'
    ) {
      throw Error('Use a secure server address.')
    }
    return value
  }
  const save = async (blob, name) => {
    const partSize = 192 * 1024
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
    const { id } = await invoke('exportStart', { name: title.join('') || 'Export', size: blob.size })
    try {
      for (let offset = 0; offset < blob.size; offset += partSize) {
        const bytes = new Uint8Array(await blob.slice(offset, offset + partSize).arrayBuffer())
        let block = ''
        for (let i = 0; i < bytes.length; i += 8192)
          block += String.fromCharCode(...bytes.subarray(i, i + 8192))
        await invoke('exportChunk', { id, offset, data: btoa(block) })
      }
      await invoke('exportFinish', { id })
    } catch (error) {
      await invoke('exportCancel', { id }).catch(() => {})
      if (error?.code === 'CANCELLED') throw new DOMException('Export cancelled.', 'AbortError')
      throw error
    }
  }
  const bridge = Object.freeze({
    platform,
    save,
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
})()
