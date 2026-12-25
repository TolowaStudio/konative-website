import { upsertRows, requireDatabase, runScript } from './lib/intel-db'

const feeds = [
  {
    name: 'Data Center Frontier',
    url: 'https://www.datacenterfrontier.com/rss.xml',
    source_type: 'rss',
    is_active: true,
  },
  {
    name: 'Utility Dive',
    url: 'https://www.utilitydive.com/feeds/news/',
    source_type: 'rss',
    is_active: true,
  },
  {
    name: 'Data Center Knowledge',
    url: 'https://www.datacenterknowledge.com/rss.xml',
    source_type: 'rss',
    is_active: true,
  },
  {
    name: 'The Register',
    url: 'https://www.theregister.com/data_centre/headlines.atom',
    source_type: 'atom',
    is_active: true,
  },
  {
    name: 'Capacity Media',
    url: 'https://www.capacitymedia.com/rss',
    source_type: 'rss',
    is_active: true,
  },
]

async function main() {
  requireDatabase()
  console.log('Seeding feed sources...')
  await upsertRows('feed_sources', feeds, { onConflict: 'url' })
  console.log('Seeded', feeds.length, 'feed sources')
}

runScript(main)
