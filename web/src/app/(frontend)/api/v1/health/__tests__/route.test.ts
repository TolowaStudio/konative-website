import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getKonativeDataRuntime: vi.fn(),
  getWorkerD1: vi.fn(),
  sanityFetch: vi.fn(),
  countIndexedWaterSites: vi.fn(),
}))

vi.mock('@/lib/db/runtime', () => ({
  getKonativeDataRuntime: mocks.getKonativeDataRuntime,
  isCloudRunRuntime: vi.fn(() => false),
}))

vi.mock('@/lib/db/worker-bindings', () => ({
  getWorkerD1: mocks.getWorkerD1,
}))

vi.mock('@sanity/client', () => ({
  createClient: () => ({ fetch: mocks.sanityFetch }),
}))

vi.mock('@/lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db')>()
  return {
    ...actual,
    countIndexedWaterSites: mocks.countIndexedWaterSites,
  }
})

function d1WithCount(count: number | Record<string, number>) {
  return {
    prepare: (sql: string) => ({
      first: vi.fn().mockResolvedValue({
        count:
          typeof count === 'number'
            ? count
            : (Object.entries(count).find(([table]) => sql.includes(table))?.[1] ?? 0),
      }),
    }),
  }
}

async function loadGet() {
  vi.resetModules()
  const { GET } = await import('../route')
  return GET
}

describe('GET /api/v1/health', () => {
  beforeEach(() => {
    mocks.getKonativeDataRuntime.mockReset()
    mocks.getWorkerD1.mockReset()
    mocks.sanityFetch.mockReset().mockResolvedValue({
      articleCount: 4,
      feedCount: 2,
      dealCount: 1,
    })
    mocks.countIndexedWaterSites.mockReset().mockResolvedValue(3)
  })

  it('returns 503 with an explicit D1 error when the binding is absent', async () => {
    mocks.getKonativeDataRuntime.mockReturnValue('cloudflare-workers')
    mocks.getWorkerD1.mockImplementation(() => {
      throw new Error('D1 binding is not configured')
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await (await loadGet())()

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({
      error: 'D1 dependency unavailable',
      dependency: 'D1',
    })
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('returns 200 with counts from the database and water from data_sources', async () => {
    mocks.getKonativeDataRuntime.mockReturnValue('cloudflare-workers')
    mocks.getWorkerD1.mockReturnValue(d1WithCount(7))

    const response = await (await loadGet())()

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      articleCount: 4,
      feedCount: 2,
      dealCount: 1,
      facilitiesScored: 7,
      generatorsTracked: 7,
      waterSitesIndexed: 3,
      networkNodesIndexed: 7,
    })
    expect(mocks.countIndexedWaterSites).toHaveBeenCalled()
  })

  it('fails closed with 503 when every required intel table is empty', async () => {
    mocks.getKonativeDataRuntime.mockReturnValue('cloudflare-workers')
    mocks.getWorkerD1.mockReturnValue(d1WithCount(0))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await (await loadGet())()

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({
      error: 'intel tables empty',
      emptyTables: ['dc_facilities', 'generation_pipeline', 'network_facilities'],
      facilitiesScored: 0,
    })
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('fails closed with 503 naming the one empty table when others are populated', async () => {
    mocks.getKonativeDataRuntime.mockReturnValue('cloudflare-workers')
    mocks.getWorkerD1.mockReturnValue(
      d1WithCount({ dc_facilities: 10, generation_pipeline: 0, network_facilities: 5 }),
    )
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await (await loadGet())()

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({
      emptyTables: ['generation_pipeline'],
      facilitiesScored: 10,
      networkNodesIndexed: 5,
    })
    errorSpy.mockRestore()
  })

  it('does not gate on the water count, which has no table of its own', async () => {
    mocks.getKonativeDataRuntime.mockReturnValue('cloudflare-workers')
    mocks.getWorkerD1.mockReturnValue(d1WithCount(4))
    mocks.countIndexedWaterSites.mockResolvedValue(0)

    const response = await (await loadGet())()

    expect(response.status).toBe(200)
  })

  it('returns 503 when a count query throws', async () => {
    mocks.getKonativeDataRuntime.mockReturnValue('cloudflare-workers')
    mocks.getWorkerD1.mockReturnValue({
      prepare: () => ({ first: vi.fn().mockRejectedValue(new Error('connection reset')) }),
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await (await loadGet())()

    expect(response.status).toBe(503)
    errorSpy.mockRestore()
  })
})
