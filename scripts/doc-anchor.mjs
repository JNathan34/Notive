// Relative Markdown links and the offline guide share the same heading identifiers.
export function anchorFor(text, used) {
  const key = text
    .toLowerCase()
    .replace(/<[^>]*>/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/ /g, '-')
  let tag = key
  for (let i = 1; used.has(tag); i++) tag = key + '-' + i
  used.add(tag)
  return tag
}
