/** Count logical lines independently of soft wrapping and Unicode width.
 * No substrings or per-line objects when the caret moves through a paste. */
export function draftLines(value: string, caret: number): { line: number; lines: number } | null {
  if (value.length < 7 || value.length > 524_288 || !Number.isSafeInteger(caret) ||
      caret < 0 || caret > value.length) return null
  let line = 1
  let lines = 1
  for (let at = value.indexOf('\n'); at !== -1; at = value.indexOf('\n', at + 1)) {
    if (at < caret) line++
    if (++lines > 9999) return null
  }
  return lines >= 8 ? { line, lines } : null
}
