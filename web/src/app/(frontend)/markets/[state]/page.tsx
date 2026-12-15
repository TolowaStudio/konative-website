import { bookingUrl } from "@/lib/booking";
import { MARKETS } from "@/lib/marketDefinitions";
import { marketHasIndexedProjects } from "@/lib/marketPageIndex";
import {
  filterRowsForMarket,
  marketStateExactValues,
  type MarketJurisdiction,
} from "@/lib/marketStateMatch";
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@supabase/supabase-js'
import { createClient as createSanity } from '@sanity/client'

export const revalidate = 3600;
export { MARKETS };

// MARKETS live in @/lib/marketDefinitions (shared without Supabase client side effects).


// ── Static params ─────────────────────────────────────────────────────────────

export async function generateStaticParams() {
  return Object.keys(MARKETS).map((state) => ({ state }))
}

// ── Metadata ──────────────────────────────────────────────────────────────────

export async function generateMetadata({ params }: { params: Promise<{ state: string }> }): Promise<Metadata> {
  const { state } = await params
  const market = MARKETS[state]
  if (!market) return {}
  const data = await getMarketData(market.abbr, market.name, market.country)
  const indexable = marketHasIndexedProjects(data.projects.length)
  return {
    title: `${market.name} Data Center Market | Konative`,
    description: `Data center availability intelligence for ${market.name}. Projects, power pipeline, network infrastructure, and market activity — updated automatically.`,
    alternates: { canonical: `/markets/${state}` },
    ...(indexable ? {} : { robots: { index: false, follow: true } }),
    openGraph: {
      title: `${market.name} Data Center Market Intelligence`,
      description: market.subheadline,
    },
  }
}

// ── Data fetchers ─────────────────────────────────────────────────────────────

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

const sanity = createSanity({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID!,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: false,
  // dataCenterProject documents are not readable by an anonymous/public
  // query (confirmed: unauthenticated queries return 0 for this type even
  // though 1,670+ real documents exist) — a token is required.
  token: process.env.SANITY_API_TOKEN,
})

function marketJurisdiction(abbr: string, name: string, country: string): MarketJurisdiction {
  return { abbr, name, country };
}

async function getMarketData(abbr: string, name: string, country: string) {
  const jurisdiction = marketJurisdiction(abbr, name, country);
  const stateValues = marketStateExactValues(jurisdiction);

  const [projects, facilities, network, power, news] = await Promise.allSettled([
    // DC projects from Sanity
    sanity.fetch(`*[_type == "dataCenterProject" && country == $country && (provinceCode == $abbr || state == $name || state == $abbr)] | order(capacityMw desc) {
      _id, name, operator, city, state, provinceCode, status, capacityMw, source, blockReason
    }[0...50]`, { abbr, name, country }),

    // IM3 facilities — exact state tokens only (no ilike substring pollution)
    supabase.from('dc_facilities').select('id,name,operator,city,state,status,capacity_mw,facility_type')
      .in('state', stateValues).limit(50),

    // PeeringDB network nodes
    supabase.from('network_facilities').select('pdb_id,name,org_name,city,state,net_count,ix_count')
      .in('state', stateValues).limit(30),

    // EIA planned generation (US markets only)
    country === 'US'
      ? supabase.from('generation_pipeline').select('plant_id,plant_name,utility_name,county,technology,capacity_mw,planned_year')
          .eq('state', abbr).gte('planned_year', new Date().getFullYear())
          .order('capacity_mw', { ascending: false }).limit(20)
      : Promise.resolve({ data: [] as { plant_id: string }[] }),

    // Recent news from Sanity
    sanity.fetch(`*[_type == "article" && ($abbr in states || $name in states || $abbr in body[].children[].text || $name in body[].children[].text)] | order(publishedAt desc) {
      _id, title, publishedAt, sourceUrl, source
    }[0...5]`, { abbr, name }).catch(() => []),
  ])

  const facilityRows =
    facilities.status === 'fulfilled' ? (facilities.value.data ?? []) : [];
  const networkRows =
    network.status === 'fulfilled' ? (network.value.data ?? []) : [];

  return {
    projects: projects.status === 'fulfilled' ? (projects.value as unknown[]) ?? [] : [],
    facilities: filterRowsForMarket(facilityRows, jurisdiction),
    network: filterRowsForMarket(networkRows, jurisdiction),
    power: power.status === 'fulfilled' ? (power.value.data ?? []) : [],
    news: news.status === 'fulfilled' ? (news.value as unknown[]) ?? [] : [],
  }
}

// ── Types ─────────────────────────────────────────────────────────────────────

type Project = { _id: string; name: string; operator?: string; city?: string; state?: string; status: string; capacityMw?: number; source: string }
type Facility = { id: number; name: string; operator?: string; city?: string; state?: string; status?: string; capacity_mw?: number; facility_type?: string }
type NetworkNode = { pdb_id: number; name: string; org_name?: string; city?: string; state?: string; net_count: number; ix_count: number }
type PowerPlant = { plant_id: string; plant_name: string; utility_name?: string; county?: string; technology?: string; capacity_mw?: number; planned_year?: number }
type NewsItem = { _id: string; title: string; publishedAt?: string; sourceUrl?: string; source?: string }

// ── Status helpers ────────────────────────────────────────────────────────────

const STATUS_COLORS: Record<string, string> = {
  operational: '#22d3ee', construction: '#C8001F', announced: '#a78bfa',
  stalled: '#f59e0b', blocked: '#ef4444', paused: '#fb923c', canceled: '#64748b',
}
const TIER_LABELS = { primary: 'PRIMARY MARKET', emerging: 'EMERGING MARKET', developing: 'DEVELOPING MARKET' }
const TIER_COLORS = { primary: '#C8001F', emerging: '#a78bfa', developing: '#4ade80' }

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function MarketPage({ params }: { params: Promise<{ state: string }> }) {
  const { state } = await params
  const market = MARKETS[state]
  if (!market) notFound()

  const data = await getMarketData(market.abbr, market.name, market.country)

  const totalMw = (data.projects as Project[]).reduce((s, p) => s + (p.capacityMw ?? 0), 0)
    + (data.power as PowerPlant[]).reduce((s, p) => s + (p.capacity_mw ?? 0), 0)
  const operationalCount = (data.projects as Project[]).filter(p => p.status === 'operational').length
  const constructionCount = (data.projects as Project[]).filter(p => p.status === 'construction').length
  const announcedCount = (data.projects as Project[]).filter(p => p.status === 'announced').length

  return (
    <div style={{ background: '#08142D', minHeight: '100vh', fontFamily: 'Inter, sans-serif' }}>

      {/* Hero */}
      <div style={{ paddingTop: 96, paddingBottom: 48, paddingLeft: 48, paddingRight: 48, borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
        <div style={{ maxWidth: 1320, margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 24 }}>
            <Link href="/map" style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: 'rgba(255,255,255,0.35)', textDecoration: 'none', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
              ← Map
            </Link>
            <span style={{ color: 'rgba(255,255,255,0.15)' }}>/</span>
            <Link href="/markets" style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: 'rgba(255,255,255,0.35)', textDecoration: 'none', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
              Markets
            </Link>
            <span style={{ color: 'rgba(255,255,255,0.15)' }}>/</span>
            <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: '#C8001F', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
              {market.name}
            </span>
          </div>

          <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
            <span style={{
              fontFamily: 'Inter, sans-serif', fontSize: 9, fontWeight: 600,
              letterSpacing: '0.2em', textTransform: 'uppercase',
              color: TIER_COLORS[market.tier],
              border: `1px solid ${TIER_COLORS[market.tier]}`,
              padding: '3px 8px',
            }}>
              {TIER_LABELS[market.tier]}
            </span>
            <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 9, color: 'rgba(255,255,255,0.3)', letterSpacing: '0.15em', textTransform: 'uppercase' }}>
              {market.iso} · {market.country === 'US' ? 'United States' : market.country === 'CA' ? 'Canada' : 'Mexico'}
            </span>
          </div>

          <h1 style={{
            fontFamily: '"Barlow Condensed", sans-serif', fontWeight: 800,
            fontSize: 'clamp(40px, 5vw, 72px)', lineHeight: 0.93,
            textTransform: 'uppercase', color: '#fff', margin: '0 0 16px',
          }}>
            {market.name}<br />
            <span style={{ color: '#C8001F' }}>{market.headline}</span>
          </h1>
          <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 15, lineHeight: 1.6, color: 'rgba(255,255,255,0.45)', maxWidth: 580, margin: 0 }}>
            {market.subheadline}
          </p>
        </div>
      </div>

      {/* Stats bar */}
      <div style={{ borderBottom: '1px solid rgba(255,255,255,0.07)', padding: '0 48px' }}>
        <div style={{ maxWidth: 1320, margin: '0 auto', display: 'flex', flexWrap: 'wrap' }}>
          {[
            { label: 'DC Projects', value: data.projects.length },
            { label: 'Operational', value: operationalCount, color: STATUS_COLORS.operational },
            { label: 'Under Construction', value: constructionCount, color: STATUS_COLORS.construction },
            { label: 'Announced', value: announcedCount, color: STATUS_COLORS.announced },
            { label: 'IM3 Facilities', value: data.facilities.length },
            { label: 'Network Nodes', value: data.network.length },
            { label: 'Planned Gen (MW)', value: totalMw > 0 ? `${(totalMw / 1000).toFixed(1)}+ GW` : '—' },
          ].map(stat => (
            <div key={stat.label} style={{
              padding: '20px 24px', borderRight: '1px solid rgba(255,255,255,0.07)',
              minWidth: 120,
            }}>
              <div style={{ fontFamily: '"Barlow Condensed", sans-serif', fontWeight: 700, fontSize: 28, color: stat.color ?? '#fff', lineHeight: 1 }}>
                {stat.value}
              </div>
              <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 10, color: 'rgba(255,255,255,0.35)', textTransform: 'uppercase', letterSpacing: '0.1em', marginTop: 4 }}>
                {stat.label}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Main content */}
      <div style={{ maxWidth: 1320, margin: '0 auto', padding: '48px 48px 80px', display: 'grid', gridTemplateColumns: '1fr 360px', gap: 48, alignItems: 'start' }}>

        {/* Left col */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 48 }}>

          {/* DC Projects */}
          <Section title="DC Projects" count={data.projects.length} source="OSM · Wikidata · News">
            {data.projects.length === 0 ? (
              <EmptyState msg="No projects indexed for this market yet." />
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
                    {['Name', 'Operator', 'City', 'Status', 'MW'].map(h => (
                      <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontFamily: 'Inter, sans-serif', fontSize: 9, fontWeight: 600, letterSpacing: '0.15em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.3)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(data.projects as Project[]).slice(0, 15).map(p => (
                    <tr key={p._id} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                      <td style={tdStyle}><span style={{ color: '#fff', fontWeight: 500 }}>{p.name}</span></td>
                      <td style={tdStyle}>{p.operator ?? '—'}</td>
                      <td style={tdStyle}>{p.city ?? '—'}</td>
                      <td style={tdStyle}>
                        <span style={{ color: STATUS_COLORS[p.status] ?? '#fff', fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em' }}>{p.status}</span>
                      </td>
                      <td style={tdStyle}>{p.capacityMw ? `${p.capacityMw} MW` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>

          {/* Planned Power */}
          {data.power.length > 0 && (
            <Section title="Planned Generation Pipeline" count={data.power.length} source="EIA-860M">
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
                    {['Plant', 'Technology', 'County', 'MW', 'Est. Year'].map(h => (
                      <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontFamily: 'Inter, sans-serif', fontSize: 9, fontWeight: 600, letterSpacing: '0.15em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.3)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(data.power as PowerPlant[]).map(p => (
                    <tr key={p.plant_id} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                      <td style={tdStyle}><span style={{ color: '#fff', fontWeight: 500 }}>{p.plant_name}</span></td>
                      <td style={tdStyle}>{p.technology ?? '—'}</td>
                      <td style={tdStyle}>{p.county ?? '—'}</td>
                      <td style={tdStyle}><span style={{ color: '#eab308', fontWeight: 600 }}>{p.capacity_mw ? `${p.capacity_mw} MW` : '—'}</span></td>
                      <td style={tdStyle}>{p.planned_year ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}

          {/* Network */}
          {data.network.length > 0 && (
            <Section title="Network & Colocation" count={data.network.length} source="PeeringDB">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
                {(data.network as NetworkNode[]).map(n => (
                  <div key={n.pdb_id} style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)', padding: '12px 14px' }}>
                    <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 12, fontWeight: 600, color: '#fff', marginBottom: 4 }}>{n.name}</div>
                    {n.org_name && <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 10, color: 'rgba(255,255,255,0.4)', marginBottom: 6 }}>{n.org_name}</div>}
                    <div style={{ display: 'flex', gap: 12 }}>
                      <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 10, color: '#a855f7' }}>{n.net_count} networks</span>
                      {n.ix_count > 0 && <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 10, color: 'rgba(255,255,255,0.3)' }}>{n.ix_count} IXPs</span>}
                    </div>
                  </div>
                ))}
              </div>
            </Section>
          )}
        </div>

        {/* Right sidebar */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>

          {/* Grid info */}
          <SideCard title="Grid & Power">
            <Row label="ISO / RTO" value={market.iso} />
            <Row label="Full Name" value={market.isoFull} />
            <Row label="Power Layer" value={data.power.length > 0 ? `${data.power.length} planned plants` : market.country === 'US' ? 'No planned plants indexed' : 'Not tracked for this market'} />
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid rgba(255,255,255,0.07)' }}>
              <Link href="/map" style={{ fontFamily: 'Inter, sans-serif', fontSize: 10, color: '#C8001F', textDecoration: 'none', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
                View on Map →
              </Link>
            </div>
          </SideCard>

          {/* IM3 facilities */}
          {data.facilities.length > 0 && (
            <SideCard title={`IM3 Verified Facilities (${data.facilities.length})`}>
              {(data.facilities as Facility[]).slice(0, 8).map(f => (
                <div key={f.id} style={{ paddingBottom: 8, marginBottom: 8, borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                  <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: '#fff', fontWeight: 500 }}>{f.name}</div>
                  {f.operator && <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 10, color: 'rgba(255,255,255,0.35)' }}>{f.operator}</div>}
                  {f.city && <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 10, color: 'rgba(255,255,255,0.25)' }}>{f.city}</div>}
                </div>
              ))}
            </SideCard>
          )}

          {/* Recent news */}
          {data.news.length > 0 && (
            <SideCard title="Recent News">
              {(data.news as NewsItem[]).map(n => (
                <div key={n._id} style={{ paddingBottom: 10, marginBottom: 10, borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                  <a href={n.sourceUrl ?? '#'} target="_blank" rel="noopener noreferrer"
                    style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: 'rgba(255,255,255,0.75)', textDecoration: 'none', lineHeight: 1.4, display: 'block' }}>
                    {n.title}
                  </a>
                  {n.publishedAt && (
                    <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 10, color: 'rgba(255,255,255,0.25)', marginTop: 3 }}>
                      {new Date(n.publishedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </div>
                  )}
                </div>
              ))}
            </SideCard>
          )}

          {/* CTA */}
          <div style={{ background: 'rgba(224,123,57,0.1)', border: '1px solid rgba(224,123,57,0.3)', padding: '20px 20px' }}>
            <div style={{ fontFamily: '"Barlow Condensed", sans-serif', fontWeight: 700, fontSize: 18, textTransform: 'uppercase', color: '#fff', marginBottom: 8 }}>
              Building in {market.name}?
            </div>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 12, color: 'rgba(255,255,255,0.5)', lineHeight: 1.5, margin: '0 0 14px' }}>
              We source the network into facilities in this market — laterals, waves, transit, and cross-connects — across 100+ suppliers, at no cost to you.
            </p>
            <Link href="/contact?projectType=data_center" style={{
              display: 'inline-block', padding: '8px 16px',
              background: '#C8001F', color: '#fff',
              fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: 10,
              textTransform: 'uppercase', letterSpacing: '0.1em', textDecoration: 'none',
            }}>
              Start a Sourcing Request →
            </Link>
          </div>
        </div>
      </div>

      {/* Connectivity Procurement */}
      {(() => {
        const brief = market.fiberBrief ??
          `Carrier density in ${market.name} varies block-by-block, and provider coverage claims routinely overstate real serviceability. Before committing to a site, validate which carriers can actually reach the parcel, how far the lateral runs, and what construction timelines look like — we scope that across 100+ suppliers, including the regional fiber providers the national maps miss.`
        const faq = [
          {
            q: `Who provides data center connectivity in ${market.name}?`,
            a: `${brief} Konative is a vendor-neutral brokerage: we make national and regional carriers compete for laterals, wavelengths, dedicated internet, and transport into ${market.name} facilities, at no cost to the buyer.`,
          },
          {
            q: `How long does fiber construction take in ${market.name}?`,
            a: `Fiber cable lead times currently run 20 weeks to a year, and lateral construction typically needs 1–3 months of design, 3–6 months of permitting, and 3–12 months of build depending on distance and terrain. In ${market.name}, start connectivity scoping at site selection — not at commissioning.`,
          },
          {
            q: `How do I get carrier-neutral quotes in ${market.name}?`,
            a: `Bring us the site (or coordinates) and requirements. We run the market across 100+ suppliers through our distribution partnership, return apples-to-apples quotes with construction and timeline detail, and stay on the account for its life. The suppliers pay us — the service costs you nothing.`,
          },
        ]
        return (
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.07)', padding: '64px 48px' }}>
            <script
              type="application/ld+json"
              dangerouslySetInnerHTML={{
                __html: JSON.stringify({
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: faq.map((f) => ({
                    '@type': 'Question',
                    name: f.q,
                    acceptedAnswer: { '@type': 'Answer', text: f.a },
                  })),
                }),
              }}
            />
            <div style={{ maxWidth: 1320, margin: '0 auto' }}>
              <p style={{
                display: 'flex', alignItems: 'center', gap: 12,
                fontFamily: 'Inter, sans-serif', fontWeight: 600,
                fontSize: 10, letterSpacing: '0.24em', textTransform: 'uppercase',
                color: '#C8001F', marginBottom: 20,
              }}>
                <span style={{ display: 'block', width: 36, height: 1, background: '#C8001F' }} />
                Connectivity Procurement
              </p>
              <h2 style={{
                fontFamily: '"Barlow Condensed", sans-serif', fontWeight: 800,
                fontSize: 'clamp(30px, 3.6vw, 48px)', lineHeight: 0.95,
                textTransform: 'uppercase', color: '#fff', margin: '0 0 20px',
              }}>
                Getting fiber to a site in {market.name}.
              </h2>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 14, lineHeight: 1.7, color: 'rgba(255,255,255,0.55)', maxWidth: 760, margin: '0 0 32px' }}>
                {brief}
              </p>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 1, background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.07)', marginBottom: 32 }}>
                {[
                  { v: '20 wks – 1 yr', l: 'Fiber cable lead times, mid-2026' },
                  { v: '$18 vs $8 /ft', l: 'Underground vs aerial construction medians (FBA 2025)' },
                  { v: '100+', l: 'Suppliers quoted, national + regional' },
                ].map((s) => (
                  <div key={s.l} style={{ background: '#08142D', padding: '20px 20px' }}>
                    <div style={{ fontFamily: '"Barlow Condensed", sans-serif', fontWeight: 800, fontSize: 30, color: '#C8001F', lineHeight: 1 }}>{s.v}</div>
                    <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: 'rgba(255,255,255,0.4)', marginTop: 6, lineHeight: 1.4 }}>{s.l}</div>
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
                <Link href="/tools/lateral-estimator" style={{
                  fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: 11,
                  letterSpacing: '0.12em', textTransform: 'uppercase',
                  background: '#C8001F', color: '#fff', padding: '13px 26px', textDecoration: 'none',
                }}>
                  Estimate a lateral in this market →
                </Link>
                <Link href="/data-center-connectivity" style={{
                  fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: 11,
                  letterSpacing: '0.12em', textTransform: 'uppercase',
                  color: '#fff', border: '1px solid rgba(255,255,255,0.25)', padding: '12px 26px', textDecoration: 'none',
                }}>
                  Data Center Connectivity →
                </Link>
                <a href={bookingUrl("markets-state")} style={{
                  fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: 11,
                  letterSpacing: '0.12em', textTransform: 'uppercase',
                  color: 'rgba(255,255,255,0.6)', textDecoration: 'none',
                }}>
                  Book 15 minutes →
                </a>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}

// ── Sub-components ────────────────────────────────────────────────────────────

const tdStyle: React.CSSProperties = {
  padding: '10px 12px',
  fontFamily: 'Inter, sans-serif',
  fontSize: 12,
  color: 'rgba(255,255,255,0.55)',
  verticalAlign: 'top',
}

function Section({ title, count, source, children }: { title: string; count: number; source: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 16, borderBottom: '1px solid rgba(255,255,255,0.07)', paddingBottom: 12 }}>
        <h2 style={{ fontFamily: '"Barlow Condensed", sans-serif', fontWeight: 700, fontSize: 20, textTransform: 'uppercase', color: '#fff', margin: 0 }}>{title}</h2>
        <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: 'rgba(255,255,255,0.3)' }}>({count})</span>
        <span style={{ marginLeft: 'auto', fontFamily: 'Inter, sans-serif', fontSize: 9, color: 'rgba(255,255,255,0.2)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>{source}</span>
      </div>
      {children}
    </div>
  )
}

function SideCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)', padding: '16px 18px' }}>
      <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 9, fontWeight: 600, letterSpacing: '0.2em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.3)', marginBottom: 12 }}>
        {title}
      </div>
      {children}
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
      <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: 'rgba(255,255,255,0.35)' }}>{label}</span>
      <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: '#fff', fontWeight: 500, textAlign: 'right' }}>{value}</span>
    </div>
  )
}

function EmptyState({ msg }: { msg: string }) {
  return (
    <div style={{ padding: '24px 0', fontFamily: 'Inter, sans-serif', fontSize: 12, color: 'rgba(255,255,255,0.25)' }}>{msg}</div>
  )
}
