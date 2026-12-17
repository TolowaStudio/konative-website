import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  countDcFacilities: vi.fn(),
  countGenerationPipeline: vi.fn(),
  countNetworkFacilities: vi.fn(),
  sanityFetch: vi.fn(),
  supabaseFrom: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  countDcFacilities: mocks.countDcFacilities,
  countGenerationPipeline: mocks.countGenerationPipeline,
  countNetworkFacilities: mocks.countNetworkFacilities,
  DatabaseUnavailableError: class DatabaseUnavailableError extends Error {},
}))

vi.mock('@sanity/client', () => ({
  createClient: () => ({ fetch: mocks.sanityFetch }),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: mocks.supabaseFrom }),
}))

async function loadGet() {
  vi.resetModules()
  const { GET } = await import('../route')
  return GET
}

describe('GET /api/v1/health', () => {
  beforeEach(() => {
    mocks.countDcFacilities.mockReset()
    mocks.countGenerationPipeline.mockReset()
    mocks.countNetworkFacilities.mockReset()
    mocks.sanityFetch.mockReset().mockResolvedValue({
      articleCount: 4,
      feedCount: 2,
      dealCount: 1,
    })
    mocks.supabaseFrom.mockReset().mockReturnValue({
      select: vi.fn().mockResolvedValue({ count: 3 }),
    })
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

  it('returns 200 and preserves zero counts when postgres paths succeed', async () => {
    mocks.countDcFacilities.mockResolvedValue(0)
    mocks.countGenerationPipeline.mockResolvedValue(0)
    mocks.countNetworkFacilities.mockResolvedValue(0)

    const response = await (await loadGet())()

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      articleCount: 4,
      feedCount: 2,
      dealCount: 1,
      facilitiesScored: 0,
      generatorsTracked: 0,
      waterSitesIndexed: 3,
      networkNodesIndexed: 0,
    })
  })
})