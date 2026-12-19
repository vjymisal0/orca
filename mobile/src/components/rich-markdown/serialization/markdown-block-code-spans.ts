import {
  createRawMarkdownCodeSpanScanner,
  type MarkdownCodeSpanScanner
} from '../../../../../src/shared/markdown/markdown-code-span-runs'
import { oddBsAt } from './html-emphasis-delimiter'
import { flanking } from './markdown-emphasis-boundaries'
import { getDelimStream, type InlineDelimiterStream } from './markdown-inline-delimiters'
import {
  createParenCloseLookup,
  scanImg,
  scanLink,
  scanUrl,
  type SearchCursor
} from './markdown-inline-scanners'

function isWholeLinkLabel(label: string): boolean {
  const text = `[${label}](x)`
  let codeSpans: MarkdownCodeSpanScanner | undefined
  const getCodeSpans = () => (codeSpans ??= createRawMarkdownCodeSpanScanner(text))
  const link = scanLink(text, 0, getCodeSpans, createParenCloseLookup(text), null)[0]
  return link?.[0] === label.length + 1 && link[1] === text.length - 1
}

function escapeUnshieldedBrackets(label: string, offsets: number[]): string {
  const spans = createRawMarkdownCodeSpanScanner(label)
  const closeParenFor = createParenCloseLookup(label)
  let out = ''
  let pos = 0
  let oi = 0
  let delta = 0
  const advanceOffsets = (at: number, added: number) => {
    while (oi < offsets.length && offsets[oi]! <= at) {
      offsets[oi]! += delta
      oi++
    }
    delta += added
  }
  for (let i = 0; i < label.length;) {
    const c = label.charCodeAt(i)
    if (c === 92 /* \ */) {
      const next = label.charCodeAt(i + 1)
      i += next === 92 || next === 91 || next === 93 ? 2 : 1
    } else if (c === 96 /* ` */) {
      const end = spans.findSpanEnd(i)
      if (end !== null) {
        i = end
      } else {
        while (label.charCodeAt(i) === 96) {
          i++
        }
      }
    } else if (c === 33 /* ! */ && label.charCodeAt(i + 1) === 91 /* [ */) {
      let altEnd = i + 2
      while (altEnd < label.length) {
        const ch = label.charCodeAt(altEnd)
        if (ch === 92) {
          const next = label.charCodeAt(altEnd + 1)
          altEnd += next === 92 || next === 91 || next === 93 ? 2 : 1
        } else if (ch === 93 || ch === 91) {
          break
        } else {
          altEnd++
        }
      }
      const imgClose =
        label.charCodeAt(altEnd) === 93 && label.charCodeAt(altEnd + 1) === 40
          ? closeParenFor(altEnd + 1)
          : null
      if (imgClose !== null && imgClose > altEnd + 2) {
        i = imgClose + 1
      } else {
        advanceOffsets(i + 1, 4)
        out += `${label.slice(pos, i + 1)}&#91;`
        pos = i + 2
        i += 2
      }
    } else if (c === 91 /* [ */ || c === 93 /* ] */) {
      advanceOffsets(i, 4)
      out += `${label.slice(pos, i)}${c === 91 ? '&#91;' : '&#93;'}`
      pos = i + 1
      i++
    } else {
      i++
    }
  }
  while (oi < offsets.length) {
    offsets[oi]! += delta
    oi++
  }
  const res = pos > 0 ? out + label.slice(pos) : label
  return oddBsAt(res, res.length) ? `${res.slice(0, -1)}&#92;` : res
}

function protectWithOffsets(
  text: string,
  entityOffsets: number[],
  allowLineBreaks: boolean,
  insideLink: boolean
): [string, number[]] {
  if (entityOffsets.length === 0 || !text.includes('`')) {
    return [text, entityOffsets]
  }
  let current = text
  let offsets = entityOffsets
  // Cap passes so pathological nested distinct-length runs stay O(n); the final pass sweeps inner backticks too.
  for (let pass = 0; pass < 4; pass++) {
    let scanner: ReturnType<typeof createRawMarkdownCodeSpanScanner> | undefined
    const getCodeSpans = () => (scanner ??= createRawMarkdownCodeSpanScanner(current))
    const bracketCursor: SearchCursor = [-2, current.length]
    const closeParenFor = createParenCloseLookup(current)
    let failedCodeSpans: Set<number> | null = null
    let stream: InlineDelimiterStream | null = null
    let underscoreId = 0
    let lastWasBreak = false
    let lastIndex = 0
    let out = ''
    let pos = 0
    let oi = 0
    let delta = 0
    const nextOffsets: number[] = []
    let changed = false
    const pattern = /https?:\/\//.test(current)
      ? allowLineBreaks
        ? /\\[\\*_[](?:\\[\\*_[])*|https?:\/\/|<[bB][rR][ \t]*\/?>|\*+|_+|~~+|!\[|\[|`+/g
        : /\\[\\*_[](?:\\[\\*_[])*|https?:\/\/|\*+|_+|~~+|!\[|\[|`+/g
      : /\\[\\*_[](?:\\[\\*_[])*|!\[|\[|`+/g
    for (let m = pattern.exec(current); m; m = pattern.exec(current)) {
      const token = m[0]
      const j = m.index
      const end = pattern.lastIndex
      const code0 = token.charCodeAt(0)
      if (code0 === 92) {
        lastWasBreak = false
        lastIndex = end
        continue
      }
      if (code0 === 60 /* <: <br> */) {
        lastWasBreak = true
        lastIndex = end
        continue
      }
      if (code0 === 42 || code0 === 95 || code0 === 126) {
        const ch: '*' | '_' | '~' = code0 === 42 ? '*' : code0 === 95 ? '_' : '~'
        if (ch === '~' && token.length !== 2 && token.length !== 4) {
          continue
        }
        const flank = flanking(
          current,
          j,
          end,
          ch,
          allowLineBreaks,
          j === lastIndex && lastWasBreak
        )
        if (flank === 0) {
          if (ch === '_') {
            underscoreId++
          }
          continue
        }
        stream ??= getDelimStream(current, allowLineBreaks)
        stream.delim(ch, j, end, (flank & 1) !== 0, (flank & 2) !== 0, underscoreId)
        lastWasBreak = false
        lastIndex = end
        continue
      }
      if (code0 === 104 /* h: https?:// */) {
        // Use the reader's exact `scanUrl` + delimiter stream so Rule 9/10 and intraword `_` match verbatim.
        const urlEnd = scanUrl(
          current,
          end,
          stream?.open() ? (ch, s, e) => stream!.url(ch, s, e, underscoreId) : null
        )
        lastWasBreak = false
        pattern.lastIndex = lastIndex = urlEnd
        continue
      }
      if (code0 === 33 /* ! */) {
        const img = scanImg(current, j, bracketCursor, closeParenFor)
        if (img) {
          lastWasBreak = false
          pattern.lastIndex = lastIndex = img[1] + 1
        }
        continue
      }
      if (code0 === 91 /* [ */) {
        if (insideLink) {
          continue
        }
        const [link, crossed] = scanLink(current, j, getCodeSpans, closeParenFor, failedCodeSpans)
        if (link) {
          while (oi < offsets.length && offsets[oi]! <= j) {
            nextOffsets.push(offsets[oi]! + delta)
            oi++
          }
          const labelOffsets: number[] = []
          while (oi < offsets.length && offsets[oi]! < link[0]) {
            labelOffsets.push(offsets[oi]! - (j + 1))
            oi++
          }
          if (labelOffsets.length > 0) {
            const label = current.slice(j + 1, link[0])
            const [safeLabel, safeOffsets] = protectWithOffsets(
              label,
              labelOffsets,
              allowLineBreaks,
              true
            )
            const finalLabel =
              safeLabel === label
                ? label
                : isWholeLinkLabel(safeLabel)
                  ? safeLabel
                  : escapeUnshieldedBrackets(safeLabel, safeOffsets)
            // Keep shifted label offsets so the next pass catches any inner backtick exposed to outer text.
            for (const so of safeLabel === label ? labelOffsets : safeOffsets) {
              nextOffsets.push(j + 1 + delta + so)
            }
            if (safeLabel !== label) {
              out += current.slice(pos, j + 1) + finalLabel + current.slice(link[0], link[1] + 1)
              pos = link[1] + 1
              delta += finalLabel.length - label.length
              changed = true
            }
          }
          lastWasBreak = false
          pattern.lastIndex = lastIndex = link[1] + 1
        } else if (crossed) {
          failedCodeSpans ??= new Set()
          for (const s of crossed) {
            failedCodeSpans.add(s)
          }
        }
        continue
      }
      const spanEnd = getCodeSpans().findSpanEnd(j)
      if (spanEnd === null) {
        continue
      }
      while (oi < offsets.length && offsets[oi]! < j) {
        nextOffsets.push(offsets[oi]! + delta)
        oi++
      }
      if (oi < offsets.length && offsets[oi]! < spanEnd) {
        const runLen = token.length
        const runEnd = j + runLen
        const replacement = '&#96;'.repeat(runLen)
        const added = replacement.length - runLen
        const middle = current.slice(runEnd, spanEnd - runLen)
        nextOffsets.push(j + delta)
        let body = middle
        let bdelta = 0
        if (pass === 3 && middle.includes('`')) {
          let bo = ''
          let bpos = 0
          for (let k = middle.indexOf('`'); k !== -1; k = middle.indexOf('`', k + 1)) {
            while (oi < offsets.length && offsets[oi]! < runEnd + k) {
              nextOffsets.push(offsets[oi]! + delta + added + bdelta)
              oi++
            }
            bo += `${middle.slice(bpos, k)}&#96;`
            bpos = k + 1
            bdelta += 4
          }
          body = bo + middle.slice(bpos)
        }
        while (oi < offsets.length && offsets[oi]! < spanEnd) {
          nextOffsets.push(offsets[oi]! + delta + added + bdelta)
          oi++
        }
        nextOffsets.push(j + delta + replacement.length + body.length)
        out += current.slice(pos, j) + replacement + body + replacement
        pos = spanEnd
        delta += 2 * added + bdelta
        changed = true
      }
      lastWasBreak = false
      pattern.lastIndex = lastIndex = spanEnd
    }
    if (!changed) {
      return [current, offsets]
    }
    while (oi < offsets.length) {
      nextOffsets.push(offsets[oi]! + delta)
      oi++
    }
    current = out + current.slice(pos)
    offsets = nextOffsets
  }
  return [current, offsets]
}

/**
 * If an inserted character reference falls inside a typed backtick code span that the reader would
 * actually open (skipping opaque escapes, bare URLs, images and link destinations), encode both runs.
 */
export function protectEscapedEntitiesFromCodeSpans(
  text: string,
  entityOffsets: number[],
  allowLineBreaks = false
): string {
  return protectWithOffsets(text, entityOffsets, allowLineBreaks, false)[0]
}
