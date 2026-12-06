/**
 * generate-brief.ts
 *
 * Konative Weekly Connectivity Demand Brief — AI generation + distribution pipeline
 *
 * 1. Pulls new connectivity signals from Supabase (since last brief)
 * 2. Calls Claude to write the brief content
 * 3. Saves to Supabase connectivity_briefs table
 * 4. (Broadcast) publish via Ghost/Kit — not via Cloud Run transactional mail
 * 5. Outputs 5 LinkedIn post drafts to stdout
 *
 * Run: npx tsx scripts/generate-brief.ts
 * Schedule: weekly via GitHub Actions or manual
 */

import { createClient } from '@supabase/supabase-js'
import Anthropic from '@anthropic-ai/sdk'
import { config } from 'dotenv'
import path from 'path'

config({ path: path.join(__dirname, '../.env.local') })

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://tcbworxmlmxoyzcvdjhh.supabase.co'
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY || ''

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY)

interface Signal {
  id: string
  entity_name: string
  lane: string
  signal_type: string
  location_state: string
  estimated_mrc_band: string
  description: string
  discovered_at: string
  map_permalink: string
}

async function getRecentSignals(limit = 20): Promise<Signal[]> {
  const { data } = await supabase
    .from('connectivity_signals')
    .select('*')
    .eq('status', 'new')
    .order('discovered_at', { ascending: false })
    .limit(limit)

  return (data || []) as Signal[]
}

async function getNextIssueNumber(): Promise<number> {
  const { data } = await supabase
    .from('connectivity_briefs')
    .select('issue_number')
    .order('issue_number', { ascending: false })
    .limit(1)

  return ((data?.[0]?.issue_number as number) || 0) + 1
}

async function generateBriefContent(signals: Signal[], issueNumber: number) {
  if (!ANTHROPIC_KEY) {
    throw new Error('ANTHROPIC_API_KEY is required')
  }

  const anthropic = new Anthropic({ apiKey: ANTHROPIC_KEY })

  const signalSummary = signals.map(s =>
    `- ${s.entity_name} | ${s.lane} lane | ${s.location_state || 'TBD'} | ${s.signal_type} | MRC band: ${s.estimated_mrc_band || 'unknown'}\n  ${s.description}`
  ).join('\n\n')

  const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })

  const prompt = `You are writing Issue #${issueNumber} of the Konative Weekly Connectivity Demand Brief — a concise intelligence briefing for enterprise connectivity buyers, tribal IT directors, and data center developers.

Konative is an AI-native connectivity intelligence brokerage focused on two lanes:
1. TRIBAL LANE: Tribal nations receiving NTIA broadband grants, building enterprise-grade networks
2. DATACENTER LANE: Hyperscale AI data center developers needing 100G+ transport and colocation

Fresh signals from this week:
${signalSummary}

Write the following sections:

## INTRO (2-3 sentences)
A sharp, specific opening about what this week's signals reveal about connectivity demand trends.

## TOP SIGNALS THIS WEEK (3-5 bullets)
Each bullet: entity name + location + what the signal means + connectivity advisory angle.

## FUNDING ALERT
Any active grant windows, NOFO releases, or RFP deadlines relevant to tribal connectivity. Be specific about amounts and deadlines if known.

## PROVIDER INSIGHT
One insight about carrier/provider behavior, pricing trends, or network investment that affects connectivity buyers this week.

## BRIEF TITLE
A compelling title for this issue (10 words max, no clickbait).

Format each section clearly. Write for a sophisticated B2B audience. No generic corporate speak. Be specific and actionable.`

  const message = await anthropic.messages.create({
    model: 'claude-opus-4-8',
    max_tokens: 1500,
    messages: [{ role: 'user', content: prompt }],
  })

  const content = message.content[0].type === 'text' ? message.content[0].text : ''

  // Extract title
  const titleMatch = content.match(/## BRIEF TITLE\s*\n([^\n]+)/)
  const title = titleMatch?.[1]?.trim() || `Connectivity Demand Brief — Issue #${issueNumber}`

  // Extract intro
  const introMatch = content.match(/## INTRO[^\n]*\n([\s\S]*?)(?=##|$)/)
  const introText = introMatch?.[1]?.trim() || ''

  // Extract funding alert
  const fundingMatch = content.match(/## FUNDING ALERT[^\n]*\n([\s\S]*?)(?=##|$)/)
  const fundingAlert = fundingMatch?.[1]?.trim() || ''

  // Extract provider insight
  const providerMatch = content.match(/## PROVIDER INSIGHT[^\n]*\n([\s\S]*?)(?=##|$)/)
  const providerInsight = providerMatch?.[1]?.trim() || ''

  return { title, introText, fundingAlert, providerInsight, fullContent: content }
}

async function generateLinkedInPosts(briefContent: string, signals: Signal[]): Promise<string[]> {
  if (!ANTHROPIC_KEY) return []

  const anthropic = new Anthropic({ apiKey: ANTHROPIC_KEY })

  const response = await anthropic.messages.create({
    model: 'claude-opus-4-8',
    max_tokens: 2000,
    messages: [{
      role: 'user',
      content: `Based on this week's connectivity intelligence brief, write 5 distinct LinkedIn posts for Jeramey James (founder, Konative — AI-native connectivity intelligence brokerage).

Brief content:
${briefContent}

Top signals (pick the most compelling 2-3):
${signals.slice(0, 5).map(s => `- ${s.entity_name}: ${s.description}`).join('\n')}

Post formats (one each):
1. DATA INSIGHT: A specific statistic or trend from this week's signals with a counterintuitive take
2. TRIBAL LANE: A post specifically about tribal broadband infrastructure opportunity (for tribal IT leaders)
3. DATACENTER LANE: A post about AI data center connectivity demand signals (for DC developers)
4. ADVISOR ANGLE: A post from the TA/broker perspective about what this week's signals mean for connectivity deals
5. QUESTION/HOOK: A provocative question or hook that gets CIOs, IT directors, or tribal leaders to comment

Rules:
- Each post: 150-250 words
- No hashtag spam (max 3 per post, only if genuinely relevant)
- No "Excited to share" or "I'm thrilled"
- Conversational but authoritative
- End each with a soft CTA (DM, comment, or link to konative.com)

Separate each post with ---POST---`
    }],
  })

  const text = response.content[0].type === 'text' ? response.content[0].text : ''
  return text.split('---POST---').map(p => p.trim()).filter(Boolean)
}

/** Weekly brief broadcast is out of band for Cloud Run (Ghost/Kit). */
async function skipBriefBroadcast(): Promise<string | null> {
  console.log('  Brief email broadcast skipped — use Ghost/Kit for list sends (Resend exit TS-4957).')
  return null
}

async function main() {
  console.log('📡 Konative Brief Generator')
  console.log(`Run time: ${new Date().toISOString()}\n`)

  const signals = await getRecentSignals(20)
  console.log(`✓ Fetched ${signals.length} recent signals`)

  if (signals.length === 0) {
    console.log('No new signals — skipping brief generation')
    return
  }

  const issueNumber = await getNextIssueNumber()
  console.log(`✓ Issue number: #${issueNumber}`)

  console.log('⏳ Generating brief content with Claude...')
  const { title, introText, fundingAlert, providerInsight, fullContent } = await generateBriefContent(signals, issueNumber)
  console.log(`✓ Title: "${title}"`)

  // Generate slug
  const slug = `issue-${String(issueNumber).padStart(3, '0')}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50)}`

  // Save to Supabase
  const { data: brief, error } = await supabase
    .from('connectivity_briefs')
    .insert({
      issue_number: issueNumber,
      slug,
      title,
      status: 'draft',
      intro_text: introText,
      funding_alert: fundingAlert,
      provider_insight: providerInsight,
      signals: signals.map(s => s.id),
    })
    .select()
    .single()

  if (error) {
    console.error('Supabase insert error:', error)
    return
  }
  console.log(`✓ Saved brief to Supabase: ${brief.id}`)

  // Send email newsletter
  console.log('⏳ Newsletter broadcast (Ghost/Kit only)...')
  const broadcastId = await skipBriefBroadcast()
  if (broadcastId) {
    await supabase.from('connectivity_briefs').update({ resend_broadcast_id: broadcastId }).eq('id', brief.id)
    console.log(`✓ Broadcast id recorded: ${broadcastId}`)
  }

  // Generate LinkedIn posts
  console.log('⏳ Generating LinkedIn posts...')
  const linkedinPosts = await generateLinkedInPosts(fullContent, signals)
  console.log(`\n✅ Issue #${issueNumber} complete — "${title}"`)
  console.log('\n📱 LINKEDIN POSTS (copy to buffer.com or post manually):\n')
  linkedinPosts.forEach((post, i) => {
    console.log(`\n─── POST ${i + 1} ───`)
    console.log(post)
  })

  // Mark signals as reviewed
  await supabase
    .from('connectivity_signals')
    .update({ status: 'reviewed' })
    .in('id', signals.map(s => s.id))
  console.log(`\n✓ Marked ${signals.length} signals as reviewed`)
}

main().catch(err => {
  console.error('Fatal:', err)
  process.exit(1)
})
