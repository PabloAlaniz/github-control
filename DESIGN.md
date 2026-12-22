---
name: GitHub Control
description: A self-hosted control panel for every repository you own; quiet gray ground, one blue voice, data in mono.
colors:
  signal-blue: "#155dfc"
  signal-blue-deep: "#1447e6"
  signal-blue-wash: "#eff6ff"
  focus-blue: "#2b7fff"
  page-gray: "#f9fafb"
  surface: "#ffffff"
  hairline: "#e5e7eb"
  quiet-fill: "#f3f4f6"
  field-stroke: "#99a1af"
  muted-ink: "#4a5565"
  body-ink: "#364153"
  ink: "#101828"
  fault-red: "#e7000b"
  fault-red-text: "#c10007"
  fault-red-wash: "#fef2f2"
  ok-green: "#008236"
  caution-amber: "#bb4d00"
typography:
  headline:
    fontFamily: "Inter Variable, Inter, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.33
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Inter Variable, Inter, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.025em"
  lede:
    fontFamily: "Inter Variable, Inter, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.625
  body:
    fontFamily: "Inter Variable, Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
  label:
    fontFamily: "Inter Variable, Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.43
  hint:
    fontFamily: "Inter Variable, Inter, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.625
  data:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "inherit"
    fontWeight: 400
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "12px"
  full: "9999px"
spacing:
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.signal-blue}"
    textColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "8px 16px"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.signal-blue-deep}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.body-ink}"
    rounded: "{rounded.lg}"
    padding: "8px 16px"
    height: "40px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.muted-ink}"
    rounded: "{rounded.lg}"
    padding: "8px 12px"
    height: "44px"
  button-text-action:
    backgroundColor: "transparent"
    textColor: "{colors.signal-blue-deep}"
    rounded: "{rounded.md}"
    padding: "4px 8px"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "0 12px"
    height: "44px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "24px"
  report-panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "14px 16px"
  badge:
    backgroundColor: "{colors.quiet-fill}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    padding: "2px 10px"
  nav-item-active:
    backgroundColor: "{colors.signal-blue-wash}"
    textColor: "{colors.signal-blue-deep}"
    rounded: "{rounded.lg}"
  inline-command:
    backgroundColor: "{colors.quiet-fill}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "2px 6px"
---

# Design System: GitHub Control

## Overview

**Creative North Star: "The Operator's Checklist"**

GitHub Control is a tool its owner runs on their own server and opens to check on everything at once. The visual system behaves like a well-kept terminal session translated into a web UI: a near-white gray ground, white panels separated by hairlines, one blue that means "act here" or "you are here", and a monospace voice reserved for things that are literally data (logins, scopes, commands, setup codes, account names). Nothing decorates; state is carried by text, a small icon, and color in that order.

Density is moderate and work-first. Pages lead with a plain sentence-case heading and a one-line explanation, then the thing itself. The newest surfaces (the `/setup` wizard and the dashboard's first-sync state) push this further: a quiet left rail with the step list, one task per screen, a hairline-ruled action bar, and a single authored motion moment when the token report settles in. They extend the incumbent system rather than replacing it.

The whole system is written once against Tailwind's light palette; dark mode re-points the palette (`front/src/styles/dark.css`) instead of adding per-class variants, so every rule below holds in both themes.

**Key Characteristics:**
- Gray ramp ground, white surfaces, hairline borders as the main separator.
- One accent hue (blue) for primary action, current location, links and focus.
- Inter for all prose; monospace only for real data.
- Sentence-case headings, plain explanatory ledes, no marketing voice.
- Light and dark from one set of classes via palette remapping.

## Colors

A restrained neutral system with a single blue accent and three semantic status hues; the accent is rare on any screen and always means something.

### Primary
- **Signal Blue** (`signal-blue`): the solid primary button, the done-step marker and current-step ring, progress bar fills. One solid blue control per view.
- **Signal Blue Deep** (`signal-blue-deep`): primary hover, link text, text-only actions ("Edit", "Change"), active nav label. Blue as text is always this shade, never the 600.
- **Signal Blue Wash** (`signal-blue-wash`): active nav item background and hover fill behind text actions.
- **Focus Blue** (`focus-blue`): the 2px focus-visible ring on every interactive element.

### Neutral
- **Page Gray** (`page-gray`): the page ground (body background).
- **Surface** (`surface`): cards, panels, rails, top bars and field backgrounds. Exposed as the `--surface` custom property so dark mode can swap it.
- **Hairline** (`hairline`): the default 1px border and divider everywhere (panel edges, rail edge, action bar rule, list dividers).
- **Quiet Fill** (`quiet-fill`): default badge and inline-code background, row hover.
- **Field Stroke** (`field-stroke`): the border on wizard text fields, chosen so the field boundary reads at 3:1 against white.
- **Muted Ink** (`muted-ink`): ledes, hints, secondary row text, step metadata.
- **Body Ink** (`body-ink`): running body text and secondary button labels.
- **Ink** (`ink`): headings, labels, field text, data values.

### Status
- **Fault Red** (`fault-red`) for the invalid-field border and count pills; **Fault Red Text** (`fault-red-text`) for error messages; **Fault Red Wash** (`fault-red-wash`) behind form-level error boxes.
- **OK Green** (`ok-green`): confirmation text and check icons ("Code accepted", granted scopes, "Connected as").
- **Caution Amber** (`caution-amber`): warning icons for a missing scope or a fine-grained token; the explanatory text sits one step darker.

### Named Rules
**The One Blue Rule.** Blue is the only accent. It marks the primary action, where you are, links and focus, and nothing else; status uses red, green and amber, never blue.

**The Remap, Don't Branch Rule.** New UI uses the light Tailwind classes only. Dark mode comes from `dark.css` remapping the gray ramp and mirroring every other hue around 500; solid `bg-blue-600` and `bg-red-600` keep their light shade so white labels stay legible. Do not add `dark:` variants.

## Typography

**Body Font:** Inter (with system-ui, sans-serif)
**Display Font:** Inter; there is no separate display face.
**Data Font:** the platform monospace stack (`font-mono`)

Inter is bundled with the app (`@fontsource-variable/inter`, family `Inter Variable`, imported at the top of `main.css`), so loading the font never leaves the server. Never add a font CDN back: the product says its data stays on the server.

**Character:** One neutral grotesk carrying everything at small, tight sizes, with a monospace counter-voice that appears only where the content is something the operator might type, paste or recognise from a terminal or GitHub.

### Hierarchy
- **Headline** (600, 1.5rem, tight tracking, balanced wrap): one per screen; wizard step titles and page titles. The shared `Text` h1 variant (700, 1.875rem) exists but is used once; 1.5rem semibold is the working page heading.
- **Title** (600, 1.25rem, tight tracking): section-level headings such as the first-sync state.
- **Lede** (400, 15px, relaxed leading, max 65ch): the one-sentence explanation under a headline.
- **Body** (400, 0.875rem): running text, row values, button labels.
- **Label** (500, 0.875rem): form labels, legends, list item titles; current step is 600.
- **Hint** (400, 13px, relaxed leading): field hints, row labels in review lists, rail notes.
- **Data** (monospace, inherits size): logins (`@login`), token scopes, setup codes, shell commands, account names, tokens being typed.

### Named Rules
**The Mono Means Data Rule.** Monospace is reserved for literal data the operator could copy or type. Never for headings, labels, numbers-as-decoration or tone.

**The Sentence Case Rule.** Headings, buttons and labels are sentence case and say what happens ("Check token", "Finish setup", "Sync now"). Counts use tabular numerals.

## Layout

The app shell is a 64px icon rail on the left on wide screens (a 48px top bar with a menu below `md`, 768px), with the page filling the rest. Pages that add up figures over repos (Repos, Metrics, Growth, Deps) carry a 288px filter panel beside the rail; a ghost icon button next to its search field hides it, and a "Show filters" button above the page header brings it back, with the number of filters still applied in a blue-wash pill. The choice is remembered across those pages. The setup wizard uses its own frame: a 296px (18.5rem) white rail holding the wordmark, the step list and a "Have at hand" list pinned to the bottom, and a content column capped at `max-w-xl` (36rem), starting 80px from the top. Below `md` the rail collapses to a sticky top bar reading "Step n of m" with a 2px progress line, and the step's action bar sticks to the bottom with a full-width primary button.

Spacing follows Tailwind's 4px grid with a working set of 8, 12, 16, 24 and 32px: 8–12px between an icon and its text and inside rows, 24px between fields, 32px between a lede and the content, 40px before the action bar. Panels pad 16px (dense lists) or 24px (cards).

## Elevation & Depth

Depth is mostly tonal: white surfaces on a gray-50 page, separated by 1px hairlines. The incumbent atoms carry a light ambient shadow (`shadow-sm`) on cards and the primary and secondary buttons; floating layers (menus, popovers, the mobile nav sheet) use `shadow-lg`. The wizard and first-sync surfaces add no shadow of their own; their panels are bordered only.

### Shadow Vocabulary
- **Resting** (`box-shadow: 0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)`): incumbent cards and solid/secondary buttons.
- **Floating** (`box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)`): layers that sit above the page (dropdown menus, mobile nav sheet).

### Named Rules
**The Hairline First Rule.** Separate with a 1px hairline before reaching for a shadow. A new panel is bordered and flat; shadow is for things that float over other content.

## Shapes

Gently rounded, never pill-shaped for controls. Buttons, fields, nav items, report panels and option tiles use 8px; small text actions use 6px; inline command chips use 4px; the shared Card uses 12px. Full rounding is reserved for things that are circles by nature: badges, count pills, step markers, progress tracks.

## Components

### Buttons
Quiet, compact, label-first.
- **Shape:** gently curved (8px).
- **Primary:** Signal Blue fill, white 500-weight label, 40px tall in the app; 44px tall with 20px side padding and a 144px minimum width in the wizard and first-sync action rows. Hover deepens to Signal Blue Deep.
- **Secondary:** white with a hairline border and Body Ink label; hover goes to page gray.
- **Ghost:** transparent, Muted Ink label, used for "Back" with a leading arrow.
- **Text action:** Signal Blue Deep label with a wash on hover, used for inline "Edit"/"Change".
- **Focus:** 2px Focus Blue ring on `:focus-visible`. Disabled is 50% opacity. Busy buttons show a spinning loader before the label and change the label to the present progressive ("Checking…", "Finishing…").

### Badges and Count Pills
- **Style:** fully rounded, 12px semibold, tinted wash with a darker same-hue text (gray, blue, green, yellow, red).
- **Count pill:** solid red with white 10px text on the Alerts nav item.

### Cards / Containers
- **Corner Style:** 12px for the shared Card; 8px for wizard panels like the token report.
- **Background:** Surface.
- **Shadow Strategy:** see Elevation; new containers are bordered and flat.
- **Border:** 1px hairline; internal rows divided by hairlines.
- **Internal Padding:** 24px (Card), 14–16px (dense report rows).

### Inputs / Fields
- **Style:** the wizard field is 44px tall, 8px radius, white, 15px text, with a Field Stroke border that darkens on hover. The shared `Input` atom is 40px, 6px radius, with a hairline border. That hairline (gray-200) does not reach 3:1 against white; it is a known open item, and the wizard field (Field Stroke) is the reference for new forms.
- **Focus:** 2px Focus Blue ring with 1px offset.
- **Error:** border turns Fault Red; the message sits under the field in Fault Red Text with an alert icon, is wired through `aria-describedby`, and the field takes focus.
- **Secret fields:** a 44px show/hide toggle sits inside the right edge of the field.

### Navigation
- **App rail:** 64px wide, white, hairline right edge; each item is an 18px icon over a 10px label. Active item gets a Signal Blue Wash background and Signal Blue Deep text; inactive is gray-500, hover gray-100.
- **Mobile:** a 48px top bar with the wordmark and a menu button opening a full-width sheet of the same items.

### Step List (signature)
The wizard's checklist. Each step is a 24px circle marker plus its title: upcoming is a gray-400 outlined number, current is a 2px Signal Blue ring with a blue number and a 600-weight title, done is a solid Signal Blue circle with a white check (and the row becomes a button to revisit), and a step answered by environment variables is a gray circle with a check and "Set by the environment" underneath.

### Token Report (signature)
A bordered panel that answers what a GitHub token can reach: a header row "Connected as @login" with a green check and an account/repository count, then one hairline-divided row per scope (green check or amber warning, scope in mono, reason in muted ink) and an expiry row. When it appears, its rows settle in one after another (420ms, 70ms stagger, `cubic-bezier(0.16, 1, 0.3, 1)`); this is the system's one authored motion moment.

### Progress
A 6px full-rounded gray-200 track with a Signal Blue fill. Determinate fill animates width over 500ms; while the total is unknown a one-third-width bar slides across (1.4s). Under reduced motion the indeterminate bar becomes a static full-width bar at 35% opacity.

## Do's and Don'ts

### Do:
- **Do** use the gray ramp and `--surface` for every neutral, so dark mode keeps working through the palette remap.
- **Do** keep one solid Signal Blue button per view; secondary actions are secondary, ghost or text actions.
- **Do** set literal data (logins, scopes, commands, codes, account names) in monospace, and only that.
- **Do** separate regions with 1px hairlines and keep new panels flat.
- **Do** gate motion behind `prefers-reduced-motion: no-preference`; content is visible without the animation, motion only adds.
- **Do** announce async states: `role="status"` for progress, `role="alert"` for errors, focus moved to the heading on step change and to the field on error.
- **Do** show values that came from the environment as done, with the reason, instead of asking for them.

### Don't:
- **Don't** introduce a second accent hue; status colors are for status only.
- **Don't** add `dark:` variants; extend `dark.css` if a new hue needs remapping.
- **Don't** use monospace for headings, labels or decoration.
- **Don't** add decorative shadows to panels that do not float over content.
- **Don't** put every field of a multi-part setup on one centered card; one task per step, with the step list beside it.
