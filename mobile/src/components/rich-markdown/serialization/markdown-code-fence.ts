import { protectEscapedEntitiesFromCodeSpans } from './markdown-block-code-spans'

// Choose fence longer than every contained backtick run; fixed triple fence would turn inner code into paragraphs. Reader preserves chosen opening width.

/** Longer than the longest backtick run inside, with the minimum chosen by block or inline syntax. */
export function codeFenceFor(code: string, minimumLength = 3): string {
  let longest = 0
  let longRun: RegExp | undefined
  let start = code.indexOf('`')
  while (start !== -1) {
    let end = start + 1
    if (code.charCodeAt(end) === 96) {
      longRun ??= /`+/y
      longRun.lastIndex = end
      if (longRun.test(code)) {
        end = longRun.lastIndex
      }
    }
    longest = Math.max(longest, end - start)
    start = code.indexOf('`', end)
  }
  return '`'.repeat(Math.max(minimumLength, longest + 1))
}

/** The run a line opens a block with, its indent, and the language it names, or null when it opens none. */
export function openingFence(
  line: string
): { fence: string; indent: number; language: string } | null {
  // A backtick fence's info string may not hold a backtick; a tilde fence's may.
  const match = line.match(/^( {0,3})(`{3,}(?=[^`]*$)|~{3,})([\s\S]*)$/)
  return match ? { fence: match[2]!, indent: match[1]!.length, language: match[3]!.trim() } : null
}

/** Only a bare run of the opening character, at least as long, closes the block it opened. */
export function closesFence(line: string, fence: string): boolean {
  const run = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/)?.[1]
  return run !== undefined && run[0] === fence[0] && run.length >= fence.length
}

// Encodes a line the reader would open a fence on, returning `[escapedLine, entityOffset]`.
// Tilde fences encode only their third tilde so a leading `~~` strike delimiter still pairs; backtick fences encode the whole run.
export function escapeFenceLikeLine(line: string): [string, number] {
  const fence = openingFence(line)
  if (!fence) {
    return [line, -1]
  }
  if (fence.fence[0] === '~') {
    const at = fence.indent + 2
    return [`${line.slice(0, at)}&#126;${line.slice(at + 1)}`, at]
  }
  const at = fence.indent
  return [
    `${line.slice(0, at)}${'&#96;'.repeat(fence.fence.length)}${line.slice(at + fence.fence.length)}`,
    at
  ]
}

// Splits on CR/LF (not `/m`, which treats U+2028/U+2029 as line breaks) so line boundaries match the reader.
// `skipFirstBacktick` leaves a task checkbox's first line untouched, since the reader never opens a fence there.
export function escapeFenceLikeLines(markdown: string, skipFirstBacktick = false): string {
  if (!markdown.includes('~~~') && !markdown.includes('```')) {
    return markdown
  }
  let current = markdown
  for (let pass = 0; pass < 4; pass++) {
    const tokens = current.split(/(\r\n?|\n)/)
    const entityOffsets: number[] = []
    let lineOffset = 0
    for (let i = 0; i < tokens.length; i += 2) {
      const line = tokens[i]!
      const [escaped, localOffset] =
        i === 0 && skipFirstBacktick && openingFence(line)?.fence[0] === '`'
          ? [line, -1]
          : escapeFenceLikeLine(line)
      if (localOffset !== -1) {
        entityOffsets.push(lineOffset + localOffset)
      }
      tokens[i] = escaped
      lineOffset += escaped.length + (tokens[i + 1]?.length ?? 0)
    }
    if (entityOffsets.length === 0) {
      return current
    }
    const joined = tokens.join('')
    const next = protectEscapedEntitiesFromCodeSpans(joined, entityOffsets, true)
    if (next === joined) {
      return joined
    }
    current = next
  }
  return current
}
