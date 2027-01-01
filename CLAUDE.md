# Konative (repo)

**What:** Recurring-revenue connectivity brokerage — not a grant-writer. App in **`web/`** (Next.js + Sanity). Site rules: `web/AGENTS.md`.

**Origin:** `TolowaStudio/konative-website` · canonical clone `~/repos/konative-website`.

## Lanes and gates

Who does what is set once, in `~/.claude/docs/shop-lanes.md` ([on GitHub](https://github.com/tolowa-studio/tolowa-dotfiles/blob/main/dot_claude/docs/shop-lanes.md)): plain code → Switchboard, builds → T3, machines →
Muse, judgment → The Desk (Muse). Any capable model may build here, Claude included; whoever builds does not review.

**Memory:** Plane = issues · Notion = library · Stash = memory. **Human gates:** pay · send · sign · delete · public
copy and pricing · IAM or secret grants · DNS or mail cutovers. Campaigns are plan-first: no send until Jeramey says.

## Stack

Cloud Run (`konative-website-staging`) → **konative.com** · Supabase (intel tables) · Sanity · Twenty + Ghost (blog/archive only) · **Kit** (The Konative Briefing newsletter) · Mailgun + Resend · Phase (`konative` app; Cloud Run loads its runtime secrets from it at boot) · Bunny DNS (Porkbun registrar only). News ingest off; outreach is plan-first.

## Local & deploy

From repo root, use the Node version in `.nvmrc` (`nvm use`).

`web/`: `npm ci` → `npm run dev` (port **3005**, Node **22**). Push `main` → `deploy-cloud-run.yml`. Health: `curl -sf https://konative.com -o /dev/null -w "%{http_code}\n"`.

## Done contract

Acceptance + durable handoff (Notion/Stash). Agent PRs merge only through `tolowa-merge`, after green CI and independent review by a model from another company than the builder's (two for sensitive paths, `CLAUDE.md` and `AGENTS.md` included). A reviewer from the builder's own company never counts (SHOP-1778; Jeramey, 2027-01-01). No person has to release them (switchboard `docs/merge-hold.md`), but a `hold` label someone put on a PR is still a stop. A merge to `main` deploys production (standing approval, TOL-4011; it does not cover unmerged code or the human gates above), so check the live site afterwards.

Notion: [Konative.com — Project Hub](https://www.notion.so/34232e0a547481b39bc1e081765d6df6).
