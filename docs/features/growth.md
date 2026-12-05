# Growth

The **Growth** page shows who writes the code across your repos: autonomous agents, people working with an AI assistant, people by hand, and bots. For any period (7 to 365 days) it gives:

- the share of changed lines written with AI and by autonomous agents, against the period before
- lines changed per day (per week for long periods), stacked by who wrote them
- per agent: lines, commits, pull requests opened, merged and closed unmerged, merge rate and median time to merge
- per repository, per person and per model

- **delivery**: DORA's four keys, with the band of each (see below)

It follows the repo filters of the sidebar, like the Metrics page. Agents get the same through the `get_growth` and `get_delivery` MCP tools.

## Delivery

The four keys of DORA, computed from the same history, with no setup and no extra GitHub calls:

| Key | How it is measured | Bands (elite / high / medium / low) |
|---|---|---|
| Changes per week | Changes landed on the default branch: a merged pull request counts once, a commit pushed straight to the branch counts once | 7 or more / 1 or more / a quarter or more / less |
| Lead time | Median time from opening a pull request to merging it | under a day / a week / a month / more |
| Change failure rate | Share of those changes that are a revert or a hotfix | 5 % or less / 10 % / 15 % / more |
| Time to restore | Median time from a change to the revert that undoes it | under an hour / a day / a week / more |

Changes by bots are left out, so dependency updates do not inflate the numbers. A change counts as failed when the first line of a commit message or the branch of its pull request matches one of the `delivery.failure_patterns` of the [policy](policy.md); by default, GitHub's `Revert "…"` messages and `hotfix/` branches. Time to restore needs a revert that names what it undoes: git's "This reverts commit <sha>." or GitHub's "Reverts owner/repo#12".

```yaml
delivery:
  failure_patterns: ['^Revert\b', '^hotfix', '^rollback']
```

These are proxies: a deploy is a change on the default branch, not a deployment, and lead time starts when the pull request is opened, not at the first commit. They fit repos that ship what they merge. Two [alert rules](policy.md) watch them per repo over the last 30 days: `change_failure_rate_over` and `lead_time_over_hours`.

## Where the data comes from

Every sync fetches the commits on each repo's default branch and its pull requests, through GitHub's GraphQL API. The first syncs walk back `growth.backfill_days` (365 by default) a few pages at a time and pick up where they stopped; after that each sync fetches only what is new. Nothing has to run in the repos themselves.

Lines changed are additions plus deletions of each commit on the default branch, as GitHub counts them.

## How a change is attributed

Each commit (and each pull request) is classified when the page is read, by the first rule that matches:

1. **Autonomous**: its message has an agent trailer, `Agent: <name>` by default. The name is the agent.
2. **Autonomous**: its branch starts with a prefix listed under `attribution.branch_agents`.
3. **AI-assisted**: it has a mark that AI coding tools leave: a `Co-Authored-By` of Claude, Copilot, Codex, Cursor, Gemini, Devin and others, a `claude.ai/code` link, "Generated with Claude", a branch such as `claude/`, `codex/`, `copilot/` or `cursor/`, a git author that is an agent, or a pattern of your own under `attribution.ai_markers`.
4. **Bot**: the author is a bot (`dependabot[bot]`, `github-actions[bot]`, ...).
5. **By hand**: everything else.

The model comes from a `Co-Authored-By: Claude <Model x.y>` trailer. Work by an agent or a bot is credited to the person who merged it.

Because the rules are applied when the page is read, changing them in the policy re-attributes the whole stored history at once.

### Naming your agents

The simplest convention for any repo is a trailer in the commit message (a squash merge keeps those of the branch's commits):

```
feat(api): paginate the search endpoint

Agent: reviewer
```

If your agents already sign with another key, list it in the policy instead; agents that do not sign at all can be recognized by the branch they open:

```yaml
attribution:
  agent_trailers: [Agent, Acme-Agent]   # any of these keys names the agent
  branch_agents:
    intel/: scout                       # branches starting with intel/ are the scout agent's
  ai_markers:                           # extra patterns (regular expressions) for AI-assisted work
    - 'co-authored-by:\s*marvin'
growth:
  backfill_days: 365
```

## Limits

- Lines are counted per commit, not per file: lockfiles, generated code and vendored data count like any other line. A single large generated commit can move the shares.
- History before an agent started writing its trailer can only be recognized by branch prefix or AI marks, so it may show as AI-assisted rather than autonomous.
- Pull requests carry the messages of their latest 20 commits; a trailer only in older commits of a very long pull request is not seen.
