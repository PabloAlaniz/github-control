# Growth

The **Growth** page shows who writes the code across your repos: autonomous agents, people working with an AI assistant, people by hand, and bots. For any period (7 to 365 days) it gives:

- the share of changed lines written with AI and by autonomous agents, against the period before
- lines changed per day (per week for long periods), stacked by who wrote them
- per agent: lines, commits, pull requests opened, merged and closed unmerged, merge rate and median time to merge
- per repository, per person and per model

It follows the repo filters of the sidebar, like the Metrics page. Agents get the same through the `get_growth` MCP tool.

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
