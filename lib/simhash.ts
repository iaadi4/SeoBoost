/**
 * 64-bit SimHash over the set of word 3-shingles, kept as two 32-bit halves. Two pages
 * whose fingerprints differ by only a few bits share most of their main
 * text, which is how near-duplicate content is clustered without storing
 * page bodies.
 */

/** FNV-1a (32-bit) with a caller-supplied offset basis. */
function fnv1a32(text: string, seed: number): number {
  let hash = seed >>> 0
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

const SEED_LOW = 0x811c9dc5
const SEED_HIGH = 0x9747b28c

export function tokenise(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 1)
}

/** Fewer tokens than this and the fingerprint is noise, not a signal. */
export const MIN_SIMHASH_TOKENS = 40

/** 16-char hex fingerprint, or '' when the text is too short to compare. */
export function simhash(text: string): string {
  const tokens = tokenise(text)
  if (tokens.length < MIN_SIMHASH_TOKENS) return ''

  // Each distinct shingle counts once. Counting repeats would let a phrase
  // that recurs down a listing ("in stock, add to basket") outweigh the text
  // that actually differs, and make unrelated listing pages look identical.
  const shingles = new Set<string>()
  for (let i = 0; i + 2 < tokens.length; i++) {
    shingles.add(`${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`)
  }

  const weights = new Int32Array(64)
  for (const shingle of shingles) {
    const low = fnv1a32(shingle, SEED_LOW)
    const high = fnv1a32(shingle, SEED_HIGH)
    for (let bit = 0; bit < 32; bit++) {
      weights[bit] += (low >>> bit) & 1 ? 1 : -1
      weights[bit + 32] += (high >>> bit) & 1 ? 1 : -1
    }
  }

  let low = 0
  let high = 0
  for (let bit = 0; bit < 32; bit++) {
    if (weights[bit] > 0) low |= 1 << bit
    if (weights[bit + 32] > 0) high |= 1 << bit
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0')
  return hex(high) + hex(low)
}

function popcount32(n: number): number {
  let v = n >>> 0
  v -= (v >>> 1) & 0x55555555
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333)
  v = (v + (v >>> 4)) & 0x0f0f0f0f
  return Math.imul(v, 0x01010101) >>> 24
}

export function hammingDistance(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) return 64
  const highDiff = parseInt(a.slice(0, 8), 16) ^ parseInt(b.slice(0, 8), 16)
  const lowDiff = parseInt(a.slice(8), 16) ^ parseInt(b.slice(8), 16)
  return popcount32(highDiff) + popcount32(lowDiff)
}

/**
 * Bits of difference at or below which two pages count as near-duplicates:
 * roughly 95% of their main text in common. On real crawls, alias URLs of one
 * page land 0-5 bits apart and different pages 11 or more, so 6 sits in the gap.
 */
export const NEAR_DUPLICATE_BITS = 6

/**
 * Group items whose fingerprints are within `maxBits` of each other
 * (single-linkage). Items with an empty fingerprint are never grouped.
 * Returns only clusters with two or more members, largest first.
 */
export function clusterNearDuplicates<T>(
  items: T[],
  fingerprint: (item: T) => string,
  maxBits = NEAR_DUPLICATE_BITS
): T[][] {
  const usable = items.filter((item) => fingerprint(item))
  const parent = usable.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }

  for (let i = 0; i < usable.length; i++) {
    const fi = fingerprint(usable[i])
    for (let j = i + 1; j < usable.length; j++) {
      if (hammingDistance(fi, fingerprint(usable[j])) <= maxBits) {
        parent[find(i)] = find(j)
      }
    }
  }

  const clusters = new Map<number, T[]>()
  usable.forEach((item, i) => {
    const root = find(i)
    const list = clusters.get(root) ?? []
    list.push(item)
    clusters.set(root, list)
  })

  return [...clusters.values()]
    .filter((cluster) => cluster.length > 1)
    .sort((a, b) => b.length - a.length)
}
