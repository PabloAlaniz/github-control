# Translating

The documentation is written in English, at the root of `docs/`. Every other language lives in its own folder, `docs/<lang>/`, with the same files under the same names. A language can be translated one page at a time: a page that has no translation yet is linked to in English.

## Adding a language

The examples use Spanish (`es`). Use the [ISO 639-1 code](https://en.wikipedia.org/wiki/List_of_ISO_639-1_codes) of your language.

1. Create `docs/es/` and copy the pages you are going to translate into it, keeping their path: `docs/guide/getting-started.md` becomes `docs/es/guide/getting-started.md`. Start with `index.md` and `guide/getting-started.md`.
2. Copy `docs/.vitepress/config/en.ts` to `docs/.vitepress/config/es.ts`. In the copy:
   - set `const lang = 'es'`, `label: 'Español'` and `lang: 'es'`;
   - rename the export to `es`;
   - translate the texts (`description`, `nav`, `labels`, `editLink`, `footer`);
   - pass the English labels as the fallback, so anything you leave out stays in English:

     ```ts
     import { labels as enLabels } from './en'

     sidebar: buildSidebar(lang, labels, enLabels),
     ```

3. Register the language in `docs/.vitepress/config/index.mts`:

   ```ts
   import { es } from './es'

   locales: {
     root: en,
     es,
   },
   ```

The language switcher appears in the navigation as soon as there is more than one language.

## Rules that keep languages in step

- **Never translate file names or folders.** The path is what ties a page to its translations, and what the sidebar uses to find out whether a translation exists.
- **Link to pages with relative paths** (`../features/policy.md`), as the English pages do. A relative link stays inside the language it is written in, so only link to pages you have translated; for the rest, link to the English page with a path from the root (`/features/policy`).
- **Link to a page rather than to a heading inside it.** Heading anchors come from the heading's text, so they change when the heading is translated.
- **Do not copy images.** Screenshots are shared from `docs/images/`; from a translated page they are one level further up (`../../images/inbox.png`). Translate the alternative text.
- **Leave code as it is**: commands, environment variables, API paths, YAML keys and the names of buttons the app shows in English. Translate the comments inside code blocks.

## Keeping a translation up to date

Each page shows when it was last updated. To see what changed in the English pages since a translation was last touched:

```bash
git log -1 --format=%cd docs/es/guide/getting-started.md      # when the translation was last updated
git log --since="<that date>" -p -- docs/guide/getting-started.md
```

## Previewing

```bash
npm install
npm run docs:dev        # http://localhost:5173/github-control/
npm run docs:build      # what CI runs: it fails on a broken link
```
