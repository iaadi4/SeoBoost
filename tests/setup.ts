import { vi } from 'vitest'

// The crawler resolves hostnames before fetching (SSRF guard). Tests stub
// `fetch`, so DNS must not touch the network either: every name resolves to
// a public address unless a test passes its own resolver.
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]),
}))

// The crawler's fetch dials through a connection-level address guard. Tests
// stub the global `fetch`, so route the crawler's fetch to whatever the test
// installed. tests/scanner/safe-fetch.test.ts exercises the real one.
vi.mock('@/lib/safe-fetch', () => ({
  publicFetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
}))
