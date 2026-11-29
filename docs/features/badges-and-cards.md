# Badges and cards

With `PUBLIC_BADGES=true`, the server exposes SVG images you can embed in a README. They need no authentication, so they only exist for **public** repositories; a private repo answers like one that does not exist, and the summary counts public repos only.

![A summary card: public repos, stars, lines of code, views, release downloads and average health](../images/summary-card.svg)

![A repo card: name, description, language, stars, health, coverage and latest release](../images/repo-card.svg)

```markdown
![views](https://your-server.example/api/badges/OWNER/REPO/views.svg)
![OWNER/REPO](https://your-server.example/api/badges/OWNER/REPO/card.svg)
![Open source at a glance](https://your-server.example/api/badges/summary.svg)
```

- **Badges**: `stars`, `views` and `clones` (last 14 days), `loc`, `coverage`, `health`, `ci`, `release`, `downloads` (of the files attached to releases). `?label=` replaces the left text and `?style=flat-square` removes the rounded corners.
- **Cards**: `card.svg` for one repo and `summary.svg` for all of them. `?theme=light` or `?theme=dark` fixes the colors; by default a card follows the reader's system theme. The summary also takes `?title=`.

The **Badges and embeds** page (command palette, or the *Badges* link on a public repo) previews each one and gives you the Markdown to copy.
