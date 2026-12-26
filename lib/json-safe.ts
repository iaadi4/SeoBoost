/**
 * Text taken from crawled pages can contain characters Postgres will not
 * store in a JSON column: NUL, and half of a surrogate pair (left behind
 * when a string is cut in the middle of an emoji, or sent that way by the
 * site). One such character would fail the whole insert, and with it the
 * scan.
 */

// In JSON.stringify output a NUL is always written `\u0000`, and a surrogate
// is written as a `\udXXX` escape only when it has no partner. `\\\\` is
// matched first so an escaped backslash followed by the letters "u0000" is
// left alone.
const UNSAFE_ESCAPE = /\\\\|\\u0000|\\u[dD][89a-fA-F][0-9a-fA-F]{2}/g

/** `JSON.stringify` without NULs, and with lone surrogates replaced by U+FFFD. */
export function toStoredJson(value: unknown): string {
  return JSON.stringify(value).replace(UNSAFE_ESCAPE, (match) => {
    if (match === '\\\\') return match
    return match === '\\u0000' ? '' : '\\ufffd'
  })
}

/** A deep copy of `value` that is safe to write to a JSON column. */
export function jsonSafe<T>(value: T): T {
  return JSON.parse(toStoredJson(value)) as T
}

/**
 * The first `max` UTF-16 units of `text`, never ending on half of a
 * surrogate pair.
 */
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text
  const last = text.charCodeAt(max - 1)
  const end = last >= 0xd800 && last <= 0xdbff ? max - 1 : max
  return text.slice(0, end)
}
