import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DefaultTheme } from 'vitepress'

/**
 * The page tree, declared once for every language.
 *
 * A page is its path under docs/ without the extension. The path is the same
 * in every language: only the folder in front of it changes (docs/es/...).
 */
export const sections = [
  {
    key: 'guide',
    pages: [
      'guide/getting-started',
      'guide/updating',
      'guide/demo-mode',
      'guide/configuration',
      'guide/storage',
      'guide/syncing',
      'guide/cloudflare-workers',
      'guide/security',
    ],
  },
  {
    key: 'features',
    pages: [
      'features/overview',
      'features/policy',
      'features/inbox',
      'features/report',
      'features/alerts',
      'features/code-search',
      'features/coverage',
      'features/badges-and-cards',
      'features/status-page',
    ],
  },
  {
    key: 'reference',
    pages: ['reference/api', 'reference/mcp'],
  },
  {
    key: 'contributing',
    pages: ['contributing/development', 'contributing/translating'],
  },
] as const

export type SectionKey = (typeof sections)[number]['key']
export type PageKey = (typeof sections)[number]['pages'][number]

/** The texts a language provides for the sidebar. Missing ones fall back to English. */
export interface SidebarLabels {
  sections: Partial<Record<SectionKey, string>>
  pages: Partial<Record<PageKey, string>>
}

const docsDir = fileURLToPath(new URL('../../', import.meta.url))

/**
 * Link to a page in `lang`, or to its English version while the translation
 * does not exist. `lang` is '' for English, which lives at the root of docs/.
 */
export function pageLink(lang: string, page: string): string {
  if (lang && existsSync(join(docsDir, lang, `${page}.md`))) return `/${lang}/${page}`
  return `/${page}`
}

export function buildSidebar(
  lang: string,
  labels: SidebarLabels,
  fallback: SidebarLabels = labels,
): DefaultTheme.SidebarItem[] {
  return sections.map(section => ({
    text: labels.sections[section.key] ?? fallback.sections[section.key] ?? section.key,
    items: section.pages.map(page => ({
      text: labels.pages[page] ?? fallback.pages[page] ?? page,
      link: pageLink(lang, page),
    })),
  }))
}
