import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  countDcFacilities: vi.fn(),
  countGenerationPipeline: vi.fn(),
  countNetworkFacilities: vi.fn(),
  countIndexedWaterSites: vi.fn(),
  sanityFetch: vi.fn(),
  sanityConfig: vi.fn(),
}))

vi.mock('@/lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db')>()
  return {
    ...actual,
    countDcFacilities: mocks.countDcFacilities,
    countGenerationPipeline: mocks.countGenerationPipeline,
    countNetworkFacilities: mocks.countNetworkFacilities,
    countIndexedWaterSites: mocks.countIndexedWaterSites,
  }
})

vi.mock('@sanity/client', () => ({
  createClient: (config: unknown) => {
    mocks.sanityConfig(config)
    return { fetch: mocks.sanityFetch }
  },
}))

async function loadGet() {
  vi.resetModules()
  const { GET } = await import('../route')
  return GET
}

describe('GET /api/v1/health', () => {
  beforeEach(() => {
    mocks.countDcFacilities.mockReset().mockResolvedValue(7)
    mocks.countGenerationPipeline.mockReset().mockResolvedValue(7)
    mocks.countNetworkFacilities.mockReset().mockResolvedValue(7)
    mocks.countIndexedWaterSites.mockReset().mockResolvedValue(3)
    mocks.sanityFetch.mockReset().mockResolvedValue({
      articleCount: 4,
      feedCount: 2,
      dealCount: 1,
    })
  })

  // landSubmission ids are private, so a tokenless count silently returns 0.
  it('reads Sanity with the API token', async () => {
    vi.stubEnv('SANITY_API_TOKEN', 'test-read-token')

    await loadGet()

    expect(mocks.sanityConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({ token: 'test-read-token' }),
    )
    vi.unstubAllEnvs()
  })

  it('returns 503 when intel database counts fail', async () => {
    mocks.countDcFacilities.mockRejectedValue(new Error('DATABASE_URI missing'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await (await loadGet())()

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({
      error: 'postgres dependency unavailable',
      dependency: 'postgres',
    })
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('returns 200 with counts from the database and water from data_sources', async () => {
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
    mocks.countDcFacilities.mockResolvedValue(0)
    mocks.countGenerationPipeline.mockResolvedValue(0)
    mocks.countNetworkFacilities.mockResolvedValue(0)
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
    mocks.countDcFacilities.mockResolvedValue(10)
    mocks.countGenerationPipeline.mockResolvedValue(0)
    mocks.countNetworkFacilities.mockResolvedValue(5)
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
    mocks.countDcFacilities.mockResolvedValue(4)
    mocks.countGenerationPipeline.mockResolvedValue(4)
    mocks.countNetworkFacilities.mockResolvedValue(4)
    mocks.countIndexedWaterSites.mockResolvedValue(0)

    const response = await (await loadGet())()

    expect(response.status).toBe(200)
  })
})
