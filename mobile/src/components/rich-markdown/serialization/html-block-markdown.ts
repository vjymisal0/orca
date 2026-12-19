import { codeBlockMarkdown } from './html-code-block-markdown'
import { alignedSeparator, escapeTableCell, isTableSeparator } from './markdown-table-rows'
import {
  inlineChildren,
  inlineMarkdown,
  inlineNodesMarkdown,
  trailingLineBreaks
} from './html-inline-markdown'
import { holdsUnownedList, listMarkdown } from './html-list-markdown'
import { escapeFenceLikeLine } from './markdown-code-fence'
import { protectEscapedEntitiesFromCodeSpans } from './markdown-block-code-spans'
import { isBlockStart, isThematicBreak } from './markdown-list-parse'

function escapeLineStart(line: string): [string, number] {
  const lead = line.match(/^\s*/)?.[0] ?? ''
  const rest = line.slice(lead.length)
  if (!rest) {
    return [line, -1]
  }
  return [`${lead}&#${rest.charCodeAt(0)};${rest.slice(1)}`, lead.length]
}

// Encodes fence-like lines (always) and block/table starts (outside blockquotes) so paragraph text stays a paragraph.
function escapeParagraphLines(markdown: string, escapeBlockStarts: boolean): string {
  if (!markdown) {
    return markdown
  }
  let current = markdown
  // Repeat if encoding a code span's closing backtick exposes a new backtick fence line.
  for (let pass = 0; pass < 4; pass++) {
    const tokens = current.split(/(\r\n?|\n)/)
    const entityOffsets: number[] = []
    let lineOffset = 0
    let tableEscapedNext = false
    for (let i = 0; i < tokens.length; i += 2) {
      let line = tokens[i]!
      let localOffset = -1
      if (tableEscapedNext) {
        ;[line, localOffset] = escapeLineStart(line)
        tableEscapedNext = false
      } else {
        const [fenceEscaped, fenceOffset] = escapeFenceLikeLine(line)
        if (fenceOffset !== -1) {
          line = fenceEscaped
          localOffset = fenceOffset
        } else if (pass === 0 && escapeBlockStarts && isBlockStart(line)) {
          if (isThematicBreak(line)) {
            const ch = line.trimStart()[0]!
            if (ch === '*' || ch === '_') {
              // Encode every `*`/`_` on the line so no remaining `**`/`__` can close an open delimiter from another line.
              localOffset = line.indexOf(ch)
              line = line.replaceAll(ch, ch === '*' ? '&#42;' : '&#95;')
            } else {
              ;[line, localOffset] = escapeLineStart(line)
            }
          } else {
            ;[line, localOffset] = escapeLineStart(line)
          }
        }
      }
      if (localOffset !== -1) {
        entityOffsets.push(lineOffset + localOffset)
      }
      tokens[i] = line
      const nextLine = tokens[i + 2]
      if (
        pass === 0 &&
        escapeBlockStarts &&
        nextLine !== undefined &&
        isTableSeparator(line, nextLine)
      ) {
        tableEscapedNext = true
      }
      lineOffset += line.length + (tokens[i + 1]?.length ?? 0)
    }
    if (entityOffsets.length === 0) {
      return current
    }
    const joined = tokens.join('')
    const next = protectEscapedEntitiesFromCodeSpans(joined, entityOffsets)
    if (next === joined) {
      return joined
    }
    current = next
  }
  return current
}

// A line after a typed blank line opens a paragraph on reload, so its indent is spelled as an entity or it reads as code.
function paragraphMarkdown(nodes: Iterable<Node>, escapeBlockStarts = true): string {
  return escapeParagraphLines(
    inlineNodesMarkdown(nodes)
      .trim()
      .replace(/\n[ \t]+(?=\n)/g, '\n')
      .replace(/(\n\n)([ \t])/g, (_, gap: string, indent: string) =>
        indent === '\t' ? `${gap}&#9;` : `${gap}&#32;`
      ),
    escapeBlockStarts
  )
}

function* paragraphCodeNodes(element: Element): Generator<Node | null> {
  const pending: (Node | null)[] = []
  const pushChildren = (parent: Node) => {
    for (let index = parent.childNodes.length - 1; index >= 0; index -= 1) {
      const child = parent.childNodes.item(index)
      if (child) {
        pending.push(child)
      }
    }
  }
  pushChildren(element)
  while (pending.length) {
    const node = pending.pop() ?? null
    if (node instanceof Element && /^(p|div)$/i.test(node.tagName)) {
      yield null
      pending.push(null)
      pushChildren(node)
    } else {
      yield node
    }
  }
}

function hasParagraphCodeBlock(element: Element): boolean {
  for (const node of paragraphCodeNodes(element)) {
    if (node instanceof Element && node.tagName.toLowerCase() === 'pre') {
      return true
    }
  }
  return false
}

// WebKit 26.4/Chromium 147 insertUnorderedList nests ul inside p; serialize surrounding inline runs and list as separate blocks or typed list markers vanish. Leave DOM unchanged.
function blocksAroundLists(
  element: Element,
  preserveCode = false,
  escapeBlockStarts = true
): string {
  const blocks: string[] = []
  let inline: Node[] = []
  const flushInline = () => {
    const markdown = paragraphMarkdown(inline, escapeBlockStarts)
    if (markdown) {
      blocks.push(markdown)
    }
    inline = []
  }
  const containsLists = !preserveCode || holdsUnownedList(element)
  const nodes = preserveCode ? paragraphCodeNodes(element) : Array.from(element.childNodes)
  for (const child of nodes) {
    if (child === null) {
      flushInline()
      continue
    }
    if (!(child instanceof Element)) {
      inline.push(child)
      continue
    }
    const tag = child.tagName.toLowerCase()
    if (preserveCode && tag === 'pre') {
      flushInline()
      blocks.push(blockMarkdown(child))
      continue
    }
    if (tag === 'ul' || tag === 'ol') {
      flushInline()
      blocks.push(listMarkdown(child))
      continue
    }
    if (containsLists && holdsUnownedList(child)) {
      flushInline()
      blocks.push(blocksAroundLists(child, false, escapeBlockStarts))
      continue
    }
    inline.push(child)
  }
  flushInline()
  return blocks.filter(Boolean).join('\n\n')
}

function quoteMarkdown(element: Element, legacyChildIndent: boolean): string {
  const blocks: string[] = []
  let inline: Node[] = []
  const flushInline = () => {
    const markdown = paragraphMarkdown(inline, false)
    if (markdown) {
      blocks.push(markdown)
    }
    inline = []
  }
  for (const child of element.childNodes) {
    if (
      child instanceof Element &&
      /^(p|div|h[1-6]|blockquote|pre|ul|ol|table|hr)$/.test(child.tagName.toLowerCase())
    ) {
      flushInline()
      const markdown = blockMarkdown(child, legacyChildIndent, false)
      if (markdown.trim()) {
        blocks.push(markdown)
      }
    } else {
      inline.push(child)
    }
  }
  flushInline()
  return blocks
    .join('\n\n')
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n')
}

function headingCodeMarkdown(element: Element): string {
  const prefix = '#'.repeat(Number(element.tagName.slice(1)))
  const blocks: string[] = []
  let inline: Node[] = []
  const flushInline = () => {
    const markdown = inlineNodesMarkdown(inline).trim()
    if (markdown) {
      blocks.push(`${prefix} ${markdown}`)
    }
    inline = []
  }
  for (const child of Array.from(element.childNodes)) {
    if (child instanceof Element && child.tagName.toLowerCase() === 'pre') {
      flushInline()
      blocks.push(blockMarkdown(child))
    } else {
      inline.push(child)
    }
  }
  flushInline()
  return blocks.join('\n\n')
}

// A lone trailing <br> is the browser's caret placeholder (a cleared cell keeps one); a run of two is authored spacing.
function tableCellMarkdown(cell: Element): string {
  const markdown = inlineChildren(cell, 'cell')
    .replace(/\r\n?|\n/g, ' ')
    .trim()
  const trailing = trailingLineBreaks(markdown)
  return trailing.count === 1 ? markdown.slice(0, trailing.start).trimEnd() : markdown
}

// Unknown block elements serialize inline content so browser-created tags cannot lose user text.
export function blockMarkdown(
  node: Node,
  legacyChildIndent = false,
  escapeBlockStarts = true
): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return paragraphMarkdown([node], escapeBlockStarts)
  }
  if (!(node instanceof Element)) {
    return ''
  }
  const tag = node.tagName.toLowerCase()
  if (/^h[1-6]$/.test(tag)) {
    if (Array.from(node.children).some((child) => child.tagName.toLowerCase() === 'pre')) {
      return headingCodeMarkdown(node)
    }
    return `${'#'.repeat(Number(tag.slice(1)))} ${inlineChildren(node).trim()}`
  }
  if (tag === 'p' || tag === 'div') {
    if (node.querySelector('pre') && hasParagraphCodeBlock(node)) {
      return blocksAroundLists(node, true, escapeBlockStarts)
    }
    return holdsUnownedList(node)
      ? blocksAroundLists(node, false, escapeBlockStarts)
      : paragraphMarkdown(node.childNodes, escapeBlockStarts)
  }
  if (tag === 'blockquote') {
    return quoteMarkdown(node, legacyChildIndent)
  }
  if (tag === 'pre') {
    return codeBlockMarkdown(node)
  }
  if (tag === 'ul' || tag === 'ol') {
    return listMarkdown(node, '', legacyChildIndent)
  }
  if (tag === 'table') {
    const rows = Array.from(node.querySelectorAll('tr'))
    if (rows.length === 0) {
      return ''
    }
    const cellsFor = (row: Element) =>
      Array.from(row.children).map((cell) => escapeTableCell(tableCellMarkdown(cell)))
    const headers = cellsFor(rows[0]!)
    const bodyRows = rows.slice(1).map(cellsFor)
    const separator = Array.from(rows[0]!.children, (cell) =>
      alignedSeparator(cell.getAttribute('align'))
    ).join(' | ')
    const body = bodyRows.length
      ? `\n${bodyRows.map((row) => `| ${row.join(' | ')} |`).join('\n')}`
      : ''
    return `| ${headers.join(' | ')} |\n| ${separator} |${body}`
  }
  if (tag === 'hr') {
    return '---'
  }
  if (tag === 'img') {
    return inlineMarkdown(node)
  }
  return paragraphMarkdown(node.childNodes, escapeBlockStarts)
}
