# MCP server

GitHub Control is also an [MCP](https://modelcontextprotocol.io) server, so a coding agent can ask it about your repos instead of you copying things over. It speaks the Streamable HTTP transport at `/api/mcp`, authenticated with the API key. Any MCP client that supports that transport can connect with the URL and an `Authorization: Bearer <API_KEY>` header; for example, with Claude Code:

```bash
claude mcp add --transport http github-control https://your-server.example/api/mcp \
  --header "Authorization: Bearer $API_KEY"
```

| Tool | What it does |
|---|---|
| `list_repos` | Repos with health, CI, priority and last commit; filter by text, priority, language, CI state or health |
| `get_repo` | One repo in full: metadata, notes, health breakdown and signals |
| `list_alerts` | Open (or resolved) alerts |
| `get_inbox` | Open pull requests and issues; filter by type, repo or requested reviewer |
| `list_dependencies` | Packages and versions across repos, diverging majors, how much each one is imported and what it brings into each tree, end-of-life runtimes |
| `find_package` | Every repo a package is in, transitive dependencies included, with the pinned versions |
| `list_unused_dependencies` | Per repo, the dependencies it declares and no source file imports, tooling aside, with what removing all of them would take off its tree |
| `simulate_dependency_removal` | What a repo's dependency tree would lose if it stopped declaring one or more packages: the packages nothing else needs, and the known vulnerabilities that would go with them |
| `list_vulnerabilities` | Known vulnerabilities of the pinned versions, with the fix and the repos affected |
| `list_services` | Services with their state and uptime |
| `get_report` | What changed in the last days: highlights, growth, releases, alerts, CI, services |
| `get_growth` | Who wrote the code: share of AI and autonomous agents, per agent, model, person and repo |
| `get_delivery` | DORA-style delivery metrics: changes per week, lead time, change failure rate, time to restore, with bands and per repo |
| `search_code` | Search the code of the tracked repos on GitHub |
| `get_policy`, `plan_policy` | The policy in force, and a dry run of a new one |
| `plan_fix` | The checks a pull request can fix, and a dry run of one: the repos lacking the file and what it would say |
| `open_fix_prs` | Open a pull request adding the missing file in the given repos |
| `update_repo` | Set a repo's priority, next action or notes in the dashboard |

The tools read what the dashboard already knows without calling GitHub, except `search_code`, which searches on GitHub live, and `open_fix_prs`. Two change something: `update_repo` (the dashboard's own notes, never GitHub) and `open_fix_prs`, which opens pull requests on GitHub, never merges them, and needs a token with write access. Each call goes through the same API as everything else, so it is logged in the activity log as an agent.
