# Konative (repo)

**What:** Recurring-revenue connectivity brokerage — not a grant-writer. App in **`web/`** (Next.js + Sanity). Site rules: `web/AGENTS.md`.

**Origin:** `tolowa-studio/konative-website` · canonical clone `~/repos/konative-website`.

## Lanes and gates

Who does what is set once, in `~/.claude/docs/shop-lanes.md` ([on GitHub](https://github.com/tolowa-studio/tolowa-dotfiles/blob/main/dot_claude/docs/shop-lanes.md)): plain code → Switchboard, builds → T3, machines →
Muse, judgment → The Desk (Muse). Any capable model may build here, Claude included; whoever builds does not review.

**Memory:** Plane = issues · Notion = library · Stash = memory. **Human gates:** pay · send · sign · delete. Campaigns are
plan-first: no send until Jeramey says.

## Stack

Cloud Run (`konative-website-staging`) → **konative.com** · Supabase (intel tables) · Sanity · Twenty + Ghost (blog/archive only) · **Kit** (The Konative Briefing newsletter) · Mailgun + Resend · Phase (GCP Secret Manager mirrors it for Cloud Run) · Bunny DNS (Porkbun registrar only). News ingest off; outreach is plan-first.

## Local & deploy

From repo root, use the Node version in `.nvmrc` (`nvm use`).

`web/`: `npm ci` → `npm run dev` (port **3005**, Node **22**). Push `main` → `deploy-cloud-run.yml`. Health: `curl -sf https://konative.com -o /dev/null -w "%{http_code}\n"`.

## Done contract

Acceptance + durable handoff (Notion/Stash). Agent PRs merge through `tolowa-merge` after independent review and green CI; no person has to release them (switchboard `docs/merge-hold.md`). A merge to `main` deploys, so check the live site afterwards.

Notion: [Konative.com — Project Hub](https://www.notion.so/34232e0a547481b39bc1e081765d6df6).
