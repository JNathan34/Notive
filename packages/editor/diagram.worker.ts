import { renderMermaidSVG } from 'beautiful-mermaid'

self.onmessage = (e: MessageEvent<{ source: string; dark: boolean }>) => {
  const { source, dark } = e.data
  try {
    if (
      source.length > 16000 ||
      source.split('\n').length > 220 ||
      /\b(?:click|href|classDef|linkStyle|style|callback)\b|%%\s*\{|@import|url\s*\(|<\s*\w/i.test(
        source,
      )
    )
      throw Error()
    // ELK's bundled CommonJS adapter tries to take ownership of self.onmessage
    // when it detects a worker. Select its in-process layout engine in this
    // single-use renderer. No DOM or HTML execution is provided.
    Object.defineProperty(globalThis, 'document', { value: null, configurable: true })
    Object.defineProperty(globalThis, 'self', { value: globalThis, writable: true, configurable: true })
    const svg = renderMermaidSVG(source, {
      bg: dark ? '#192321' : '#fffefa',
      fg: dark ? '#ecf6ef' : '#243830',
      accent: '#478e7a',
      font: 'sans-serif',
    })
    if (svg.length > 2000000) throw Error()
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'self')
    self.postMessage({ svg: svg.replace(/^[ \t]*@import [^\r\n]*(?:\r?\n|$)/gm, '\n') })
  } catch {
    self.postMessage({
      error: 'This diagram uses unsupported syntax or exceeds the safe rendering limits.',
    })
  }
}
