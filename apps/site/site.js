// Apply the saved colour preference before the first paint. Nothing leaves this site.
const root = document.documentElement
const storageKey = 'notive:website:theme'
const preference = matchMedia('(prefers-color-scheme: dark)')
let saved
try {
  saved = localStorage.getItem(storageKey)
} catch {}
function setTheme() {
  const dark = saved === 'dark' || (saved !== 'light' && preference.matches)
  root.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]').content = dark ? '#141225' : '#f8f8ff'
  document
    .querySelector('.theme')
    ?.setAttribute('aria-label', dark ? 'Use light theme' : 'Use dark theme')
}
setTheme()
preference.addEventListener('change', setTheme)
document.addEventListener('DOMContentLoaded', () => {
  setTheme()
  document.querySelector('.theme').addEventListener('click', () => {
    saved = root.dataset.theme === 'dark' ? 'light' : 'dark'
    setTheme()
    try {
      localStorage.setItem(storageKey, saved)
    } catch {}
  })
  // Keep all choices visible, with the APK first on Android. No detection request.
  const apk = document.querySelector('.installer [download$=".apk"]')?.closest('.installer')
  if (apk && /Android/i.test(navigator.userAgent)) apk.parentElement.prepend(apk)
  const header = document.querySelector('.siteHead')
  const account = header.querySelector('[data-accounts]')
  if (account && location.origin === account.dataset.accounts) {
    void fetch('/availability.json', {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
      .then(async (response) => {
        if (response.ok && (await response.json()).accounts === 'passkey') {
          account.href = '/app/#account'
          account.hidden = false
        }
      })
      .catch(() => {})
  }
  const toggle = header.querySelector('.toggle')
  const nav = header.querySelector('#nav')
  function menu(open) {
    toggle.setAttribute('aria-expanded', String(open))
    toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation')
    header.classList.toggle('expanded', open)
  }
  toggle.addEventListener('click', () => {
    const open = !header.classList.contains('expanded')
    menu(open)
    if (open) nav.querySelector('a').focus()
  })
  header.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && header.classList.contains('expanded')) {
      menu(false)
      toggle.focus()
    }
  })
  document.addEventListener('click', (event) => {
    if (!toggle.contains(event.target)) menu(false)
  })
  document.addEventListener('focusin', (event) => {
    if (!header.contains(event.target)) menu(false)
  })
  matchMedia('(max-width: 880px)').addEventListener('change', () => menu(false))
  const figure = document.querySelector('#tour figure')
  const shots = document.querySelectorAll('[data-shot]')
  for (const button of shots) {
    button.addEventListener('click', () => {
      const img = figure.querySelector('img')
      for (const item of shots) item.setAttribute('aria-pressed', String(item === button))
      img.src = button.dataset.shot
      img.alt = button.dataset.caption
      figure.querySelector('figcaption').textContent = img.alt
    })
  }
  if (shots.length) {
    const align = () => {
      if (root.dataset.theme === 'dark' && shots[0].getAttribute('aria-pressed') === 'true')
        shots[4].click()
      else if (root.dataset.theme === 'light' && shots[4].getAttribute('aria-pressed') === 'true')
        shots[0].click()
    }
    align()
    document.querySelector('.theme').addEventListener('click', align)
    preference.addEventListener('change', align)
  }
  const viewer = document.getElementById('viewer')
  if (viewer) {
    const large = viewer.querySelector('img')
    const close = viewer.querySelector('button')
    for (const button of document.querySelectorAll('[data-zoom]')) {
      button.addEventListener('click', () => {
        const img = button.querySelector('img')
        large.src = img.getAttribute('src')
        large.alt = img.alt
        viewer.showModal()
        close.focus()
      })
    }
    close.addEventListener('click', () => viewer.close())
    viewer.addEventListener('click', (e) => {
      if (e.target === viewer) viewer.close()
    })
  }
  for (const button of document.querySelectorAll('.command button')) {
    const status = document.createElement('span')
    status.role = 'status'
    status.className = 'copyStatus'
    button.parentElement.append(status)
    let reset
    button.addEventListener('click', async () => {
      clearTimeout(reset)
      const code = button.parentElement.querySelector('code')
      try {
        await navigator.clipboard.writeText(code.textContent)
        button.classList.add('done')
        status.textContent = 'Copied'
      } catch {
        const range = document.createRange()
        range.selectNodeContents(code)
        getSelection().removeAllRanges()
        getSelection().addRange(range)
        status.textContent = 'Selected. Use Copy.'
      }
      reset = setTimeout(() => {
        status.textContent = ''
        button.classList.remove('done')
      }, 2800)
    })
  }
})
