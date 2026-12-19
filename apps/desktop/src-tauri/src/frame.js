// Main WebView only. Never send the vault name, note title or arbitrary colours
// across the native bridge. The page still controls the editor theme.
;(() => {
  if (location.origin !== 'https://tauri.localhost' || window.top !== window) return
  document.addEventListener(
    'DOMContentLoaded',
    () => {
      const root = document.documentElement
      const forced = matchMedia('(forced-colors: active)')
      const preferred = matchMedia('(prefers-color-scheme: dark)')
      const sync = () => {
        const mode = root.dataset.theme
        const dark = mode ? mode === 'dark' : preferred.matches
        void window.__TAURI__.core
          .invoke('window_appearance', {
            dark,
            contrast: root.dataset.contrast === 'true',
            system: forced.matches,
            welcome: root.dataset.welcome === 'true',
          })
          .catch(() => {
            // Native defaults are still usable on an older Windows compositor.
          })
      }
      new MutationObserver(sync).observe(root, {
        attributes: true,
        attributeFilter: ['data-theme', 'data-contrast', 'data-welcome'],
      })
      forced.addEventListener('change', sync)
      preferred.addEventListener('change', sync)
      window.addEventListener('focus', sync)
      sync()
    },
    { once: true },
  )
})()
