# konative-website Agent Protocol

Site rules are in `web/AGENTS.md`; stack, lanes and gates are in `CLAUDE.md`. Before substantive work, recall
`/projects/konative` in Stash; recall `/tools` before stack, auth, credential, MCP, CLI or architecture advice.

## Repo

- Local path: `/Users/jerameyjames/repos/konative-website`
- Origin: `https://github.com/TolowaStudio/konative-website.git`
- Stash namespace: `/projects/konative`

## Sources of truth

Plane for work items, Stash for memory, Notion for the visible library, Phase for credentials.

## Agent routing

Who does what is set once, in `~/.claude/docs/shop-lanes.md` ([on GitHub](https://github.com/tolowa-studio/tolowa-dotfiles/blob/main/dot_claude/docs/shop-lanes.md)): plain code → Switchboard, builds → T3, machines →
Muse, judgment → The Desk (Muse). Any capable model may build here, Claude included; whoever builds does not review.

## Security

Never print or commit secret values. Use placeholders in docs and probe the
configured vault before asking Jeramey for credentials.

## Completion contract

Before opening a PR for review:

1. Run the relevant tests or explain why they could not run.
2. Summarize changed files and behavioral impact.
3. Identify any required Notion/library update.
4. Remember durable decisions in Stash when the tool is available.
5. Leave no untracked generated junk unless it is intentionally part of the change.
