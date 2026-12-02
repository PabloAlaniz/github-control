---
version: 1
slug: "front-src-pages-setuppage-jsx"
primary_target: "front/src/pages/SetupPage.jsx"
related_targets: ["front/src/pages/HomePage.jsx"]
---

# Setup wizard (/setup)

Scope: first-run wizard, plus the dashboard's first-sync state it hands off to. Mode: Operate.
Audience and job: a self-hoster with a terminal open, turning a fresh container into a dashboard of all their repos in under two minutes.
Constraints: inherits the app's world (Inter, blue-600 accent, gray ramp, light/dark via dark.css). English UI. Settings from the environment are shown as done, never asked.
Memorable moment: the token check turns into "Connected as @login" with every scope accounted for.

## Direction contract

THESIS: Setup is a short checklist the operator ticks off, not a form to fill in. Refuses the centered card with every field at once.
OWN-WORLD: The app's gray ramp and single blue accent; a quiet left rail holding the step list and what-you-need list; mono only for real data (setup code, @login, scopes, commands); hairline borders, no decorative shadow.
STORY: Prove you run the server, connect GitHub and see exactly what the token reaches, create the account, review, and land on a dashboard that shows the first sync happening.
FIRST VIEWPORT: Desktop: 300px rail left (wordmark, 4 steps with state, needs list, privacy line); right, one step: h1, one-line lede, its fields, Back/Continue bar under the fields. Mobile: "Step n of 4" bar on top, primary action full width at the bottom.
FORM: Stepped checklist wizard, user-pinned (structure and tone chosen in critique round); no concept roll, seed key: user-pinned, code-led.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
