import { insertRows, requireDatabase, runScript } from './lib/intel-db'

const sponsors = [
  {
    sponsor_name: 'Vertiv',
    tagline: 'Critical digital infrastructure and continuity solutions.',
    target_url: 'https://www.vertiv.com',
    slot_type: 'banner',
    is_active: true,
    start_date: '2024-01-01',
    end_date: '2026-12-31',
    impressions: 0,
    clicks: 0,
  },
  {
    sponsor_name: 'Schneider Electric',
    tagline: 'Powering the data centers of tomorrow.',
    target_url: 'https://www.se.com',
    slot_type: 'card',
    is_active: true,
    start_date: '2024-01-01',
    end_date: '2026-12-31',
    impressions: 0,
    clicks: 0,
  },
  {
    sponsor_name: 'Eaton',
    tagline: 'Intelligent power management for the digital age.',
    target_url: 'https://www.eaton.com',
    slot_type: 'banner',
    is_active: true,
    start_date: '2024-01-01',
    end_date: '2026-12-31',
    impressions: 0,
    clicks: 0,
  },
]

async function main() {
  requireDatabase()
  console.log('Seeding sponsorship placements...')
  await insertRows('sponsorship_placements', sponsors)
  console.log('Seeded', sponsors.length, 'sponsor placements')
}

runScript(main)
