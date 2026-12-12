import { mediaType } from '../core/bytes.ts'

// This is a conservative gate for an inline viewer, never a safety verdict.
// Preserve the underlying bytes even when preview is disabled.
export async function previewType(path: string, data: Blob) {
  const type = mediaType(path)
  if (type === 'application/octet-stream') return
  const a = new Uint8Array(await data.slice(0, 1024).arrayBuffer())
  const at = (pos: number, s: string) => Array.from(s).every((c, i) => a[pos + i] === c.charCodeAt(0))
  const riff = (s: string) => at(0, 'RIFF') && at(8, s)
  const iso = () => a.length >= 12 && at(4, 'ftyp')
  let valid = false
  switch (type) {
    case 'image/png':
      valid = at(0, '\x89PNG\r\n\x1a\n') && at(12, 'IHDR')
      break
    case 'image/jpeg':
      valid = at(0, '\xff\xd8\xff')
      break
    case 'image/webp':
      valid = riff('WEBP') && at(12, 'VP8')
      break
    case 'image/gif':
      valid = at(0, 'GIF87a') || at(0, 'GIF89a')
      break
    case 'image/avif':
      valid = iso() && (at(8, 'avif') || at(8, 'avis'))
      break
    case 'audio/ogg':
      valid = at(0, 'OggS\x00')
      break
    case 'audio/wav':
      valid = riff('WAVE')
      break
    case 'audio/mpeg':
      valid =
        at(0, 'ID3') || (a.length > 3 && a[0] === 255 && (a[1] & 0xe0) === 0xe0 && (a[1] & 6) !== 0)
      break
    case 'video/webm':
      valid = at(0, '\x1a\x45\xdf\xa3') && new TextDecoder().decode(a).includes('webm')
      break
    case 'video/mp4':
      valid =
        iso() && ['isom', 'iso', 'mp4', 'avc1', 'MSNV', 'dash', 'M4V '].some((brand) => at(8, brand))
      break
    case 'application/pdf':
      valid = at(0, '%PDF-')
      break
    case 'text/plain':
      valid = !a.includes(0)
      break
  }
  return valid ? type : undefined
}
