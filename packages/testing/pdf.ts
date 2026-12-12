// Small, deterministic ASCII-only PDF. Each stream has one line of selectable text.
export function testPdf(pages = ['Ridge line', 'Valley floor']) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, n) => 4 + n * 2 + ' 0 R').join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  for (const [i, text] of pages.entries()) {
    const stream = 'BT /F1 24 Tf 32 160 Td (' + text + ') Tj ET\n'
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 230] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    )
  }
  let doc = '%PDF-1.4\n',
    positions = []
  for (const [n, obj] of objects.entries()) {
    positions.push(doc.length)
    doc += `${1 + n} 0 obj\n${obj}\nendobj\n`
  }
  const xref = doc.length
  doc +=
    'xref\n0 ' +
    (objects.length + 1) +
    '\n0000000000 65535 f \n' +
    positions.map((v) => String(v).padStart(10, '0') + ' 00000 n \n').join('')
  doc += `trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${xref}\n%%EOF\n`
  return doc
}
