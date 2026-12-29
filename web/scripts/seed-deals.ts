import { insertRows, requireDatabase, runScript } from './lib/intel-db'

const deals = [
  {
    entity_name: 'HUMAIN / PIF',
    deal_type: 'Joint Venture',
    deal_value_usd: 1900000000,
    status: 'announced',
    category: 'saudi_gulf',
    power_capacity_mw: 1900,
    partner_companies: ['Public Investment Fund', 'HUMAIN'],
    summary: 'Saudi AI infrastructure platform targeting 1.9GW of data center capacity.',
  },
  {
    entity_name: 'MGX / Aligned Data Centers',
    deal_type: 'Acquisition',
    deal_value_usd: 40000000000,
    status: 'announced',
    category: 'investment_ma',
    power_capacity_mw: 5000,
    partner_companies: ['MGX', 'Aligned Data Centers'],
    summary: 'Landmark $40B deal for 5GW hyperscale data center portfolio.',
  },
  {
    entity_name: 'G42 / Abu Dhabi',
    deal_type: 'Investment',
    deal_value_usd: 1500000000,
    status: 'active',
    category: 'saudi_gulf',
    power_capacity_mw: null,
    partner_companies: ['G42'],
    summary: 'Abu Dhabi AI fund investing in global data center infrastructure.',
  },
  {
    entity_name: 'QIA / Brookfield',
    deal_type: 'Joint Venture',
    deal_value_usd: 20000000000,
    status: 'announced',
    category: 'investment_ma',
    power_capacity_mw: null,
    partner_companies: ['Qatar Investment Authority', 'Brookfield'],
    summary: 'Sovereign wealth fund partnership for global data center expansion.',
  },
  {
    entity_name: 'DataVolt',
    deal_type: 'Development',
    deal_value_usd: null,
    status: 'active',
    category: 'modular_build',
    power_capacity_mw: null,
    partner_companies: ['DataVolt'],
    summary: 'Multi-GW sustainable data center pipeline with renewable energy focus.',
  },
]

async function main() {
  requireDatabase()
  console.log('Seeding investment deals...')
  await insertRows('investment_deals', deals)
  console.log('Seeded', deals.length, 'investment deals')
}

runScript(main)
