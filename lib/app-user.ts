import prisma from '@/lib/prisma'

/** The parts of a signed-in Supabase user the app's own row is made from. */
interface AuthUser {
  id: string
  email?: string | null
  user_metadata?: { full_name?: string | null; avatar_url?: string | null } | null
}

/**
 * The app's row for a signed-in user, created on their first visit.
 *
 * Almost every request is for a row that already exists, so this reads it
 * with one query. An upsert costs several round trips to the database on
 * every page view to cover a case that happens once per account.
 */
export async function loadAppUser(user: AuthUser) {
  const existing = await prisma.user.findUnique({ where: { id: user.id } })
  if (existing) return existing
  // Upsert, not create: two first requests can arrive together.
  return prisma.user.upsert({
    where: { id: user.id },
    update: {},
    create: {
      id: user.id,
      email: user.email!,
      name: user.user_metadata?.full_name ?? null,
      image: user.user_metadata?.avatar_url ?? null,
    },
  })
}
