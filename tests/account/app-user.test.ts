import { beforeEach, describe, expect, it, vi } from 'vitest'

const { findUnique, upsert, count } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  upsert: vi.fn(),
  count: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    user: { findUnique, upsert },
    domainReport: { count },
  },
}))

import { loadAppUser } from '@/lib/app-user'
import { reportCount, scansUsedFrom } from '@/lib/scan-quota'

const authUser = {
  id: 'user-1',
  email: 'person@example.com',
  user_metadata: { full_name: 'Sam Person', avatar_url: 'https://img.test/a.png' },
}
const row = {
  id: 'user-1',
  email: 'person@example.com',
  name: 'Sam Person',
  subscriptionPlan: 'free',
  scanCount: 2,
}

beforeEach(() => {
  findUnique.mockReset()
  upsert.mockReset()
  count.mockReset()
})

describe('loadAppUser', () => {
  it('reads an existing account with one query and writes nothing', async () => {
    findUnique.mockResolvedValue(row)
    await expect(loadAppUser(authUser)).resolves.toBe(row)
    expect(findUnique).toHaveBeenCalledTimes(1)
    expect(findUnique).toHaveBeenCalledWith({ where: { id: 'user-1' } })
    expect(upsert).not.toHaveBeenCalled()
  })

  it('creates the row on a first visit, from the sign-in profile', async () => {
    findUnique.mockResolvedValue(null)
    upsert.mockResolvedValue(row)
    await expect(loadAppUser(authUser)).resolves.toBe(row)
    expect(upsert).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      update: {},
      create: {
        id: 'user-1',
        email: 'person@example.com',
        name: 'Sam Person',
        image: 'https://img.test/a.png',
      },
    })
  })

  it('creates the row without a name or picture when the profile has none', async () => {
    findUnique.mockResolvedValue(null)
    upsert.mockResolvedValue(row)
    await loadAppUser({ id: 'user-1', email: 'person@example.com' })
    expect(upsert.mock.calls[0][0].create).toEqual({
      id: 'user-1',
      email: 'person@example.com',
      name: null,
      image: null,
    })
  })
})

describe('scan counting', () => {
  it('counts the reports an account holds', async () => {
    count.mockResolvedValue(4)
    await expect(reportCount('user-1')).resolves.toBe(4)
    expect(count).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
  })

  it('uses whichever is higher: the stored counter or the rows', () => {
    expect(scansUsedFrom(1, { scanCount: 3 })).toBe(3)
    expect(scansUsedFrom(5, { scanCount: 3 })).toBe(5)
    expect(scansUsedFrom(2, { scanCount: null })).toBe(2)
    expect(scansUsedFrom(2, null)).toBe(2)
  })
})
