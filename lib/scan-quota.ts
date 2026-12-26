import { FREE_SCAN_LIMIT } from '@/lib/crawl-limits'
import prisma from '@/lib/prisma'

// Server only: this module talks to the database. Client code takes the
// limit itself from '@/lib/crawl-limits'.
export { FREE_SCAN_LIMIT }

/**
 * Scans this account has started. The counter on the user row is the source
 * of truth; the row count is a floor for accounts that predate the counter.
 * Deleting a report lowers the row count but never the counter.
 */
export async function scansUsed(user: {
  id: string
  scanCount?: number | null
}): Promise<number> {
  return scansUsedFrom(await reportCount(user.id), user)
}

/** How many reports an account holds right now. */
export function reportCount(userId: string): Promise<number> {
  return prisma.domainReport.count({ where: { userId } })
}

/**
 * The same answer as `scansUsed`, for a caller that has already counted the
 * rows, so the count can run alongside its other queries instead of after
 * the user row has come back.
 */
export function scansUsedFrom(
  rows: number,
  user: { scanCount?: number | null } | null | undefined
): number {
  return Math.max(rows, user?.scanCount ?? 0)
}

export function freeScansRemaining(used: number): number {
  return Math.max(0, FREE_SCAN_LIMIT - used)
}
