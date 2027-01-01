import type { KeymapPrint, PrintFont, PrintGroup } from '@keymap-editor/keymap-core'
import metrics from './metrics.json'
import encodedFont from './PrintSans.base64?raw'

const glyphs: Record<string, number[]> = metrics
export const printFont: PrintFont = {
  advance: char => glyphs[char] ? glyphs[char][1] / 1000 : undefined
}

export function printFontBytes() {
  return Uint8Array.from(atob(encodedFont.trim()), ch => ch.charCodeAt(0))
}

const hex = (id: number) => id.toString(16).padStart(4, '0')
const decimal = (n: number) => String(+n.toFixed(5))

// The font is subset at build time. Identity-H maps each two-byte CID to its
// TrueType glyph index. ToUnicode maps the printed indices back to text.
function unicodeMap(used: Map<number, string>) {
  const entries = Array.from(used, ([id, ch]) => '<' + hex(id) + '> <' + hex(ch.charCodeAt(0)) + '>')
  const blocks = []
  for (let i = 0; i < entries.length; i += 100) {
    const batch = entries.slice(i, i + 100)
    blocks.push(batch.length + ' beginbfchar\n' + batch.join('\n') + '\nendbfchar')
  }
  return [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /PrintUnicode def /CMapType 2 def',
    '1 begincodespacerange <0000> <FFFF> endcodespacerange',
    ...blocks, 'endcmap CMapName currentdict /CMap defineresource pop end end'
  ].join('\n')
}

function draw(box: PrintGroup, height: number, used: Map<number, string>) {
  const radians = box.angle * Math.PI / 180
  const c = Math.cos(radians), s = Math.sin(radians)
  const matrix = [c, -s, s, c, box.x, height - box.y].map(decimal).join(' ')
  const commands = ['q ' + matrix + ' cm']
  if (box.width) {
    commands.push('0.45 w 0.34 0.41 0.48 RG 0.97 0.98 0.99 rg 0 0 ' +
      decimal(box.width) + ' ' + decimal(-box.height) + ' re B')
  }
  for (const line of box.texts) {
    const encoded = Array.from(line.text, ch => {
      const [id] = glyphs[ch]
      used.set(id, ch)
      return hex(id)
    }).join('')
    const ink = line.accent ? '0.04 0.32 0.40' : '0.08 0.13 0.19'
    commands.push(ink + ' rg BT /F ' + decimal(line.size) + ' Tf ' + decimal(line.x) + ' ' +
      decimal(-line.y) + ' Td <' + encoded + '> Tj ET')
  }
  return commands.join('\n') + '\nQ'
}

/** Only ASCII syntax and hex text enter PDF objects. Binary stream sizes and offsets are bytes. */
export function keymapPdf(plan: KeymapPrint): Blob {
  if (!plan.pages.length) throw new Error('Select at least one layer or reference table.')
  const used = new Map<number, string>()
  const contents = plan.pages.map(page => page.groups.map(box => draw(box, plan.height, used)).join('\n'))
  const font = printFontBytes()
  const objects: BlobPart[][] = []
  function object(...parts: BlobPart[]) {
    return objects.push(parts)
  }
  function stream(data: string | Uint8Array<ArrayBuffer>, attributes = '') {
    return object('<< /Length ' + data.length + ' ' + attributes + ' >>\nstream\n', data, '\nendstream')
  }
  const fontId = stream(font, '/Length1 ' + font.length)
  const name = '/KEYMAP+DejaVuSans'
  const descriptor = object('<< /Type /FontDescriptor /FontName ' + name +
    ' /Flags 4 /FontBBox [-1021 -463 1794 1233] /ItalicAngle 0 /Ascent 928 /Descent -236 /CapHeight 729 /StemV 80 /FontFile2 ' + fontId + ' 0 R >>')
  const widths = [...used].sort(([a], [b]) => a - b).map(([id, ch]) => id + ' [' + glyphs[ch][1] + ']').join(' ')
  const descendant = object('<< /Type /Font /Subtype /CIDFontType2 /BaseFont ' + name +
    ' /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /CIDToGIDMap /Identity /W [' +
    widths + '] /FontDescriptor ' + descriptor + ' 0 R >>')
  const cmap = stream(unicodeMap(used))
  const type0 = object('<< /Type /Font /Subtype /Type0 /BaseFont ' + name +
    ' /Encoding /Identity-H /DescendantFonts [' + descendant + ' 0 R] /ToUnicode ' + cmap + ' 0 R >>')
  const pages = object()
  const kids = contents.map(content => {
    const id = stream(content)
    return object('<< /Type /Page /Parent ' + pages + ' 0 R /MediaBox [0 0 ' + plan.width + ' ' + plan.height +
      '] /Resources << /Font << /F ' + type0 + ' 0 R >> >> /Contents ' + id + ' 0 R >>') + ' 0 R'
  })
  objects[pages - 1] = ['<< /Type /Pages /Count ' + kids.length + ' /Kids [' + kids.join(' ') + '] >>']
  const root = object('<< /Type /Catalog /Pages ' + pages + ' 0 R >>')
  const header = '%PDF-1.7\n'
  const parts: BlobPart[] = [header]
  let offset = header.length
  const xref = ['xref', '0 ' + (objects.length + 1), '0000000000 65535 f ']
  objects.forEach((body, index) => {
    xref.push(String(offset).padStart(10, '0') + ' 00000 n ')
    const blob = new Blob([(index + 1) + ' 0 obj\n', ...body, '\nendobj\n'])
    parts.push(blob)
    offset += blob.size
  })
  parts.push(xref.join('\n') + '\ntrailer\n<< /Size ' + (objects.length + 1) + ' /Root ' + root +
    ' 0 R >>\nstartxref\n' + offset + '\n%%EOF\n')
  return new Blob(parts, { type: 'application/pdf' })
}
