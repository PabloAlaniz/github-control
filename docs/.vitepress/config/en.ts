import type { DefaultTheme, LocaleSpecificConfig } from 'vitepress'
import { buildSidebar, pageLink, type SidebarLabels } from './sidebar'

/** Folder of this language under docs/. English lives at the root, so it is empty. */
const lang = ''

export const labels: SidebarLabels = {
  sections: {
    guide: 'Guide',
    features: 'Features',
    reference: 'Reference',
    contributing: 'Contributing',
  },
  pages: {
    'guide/getting-started': 'Getting started',
    'guide/updating': 'Updating',
    'guide/demo-mode': 'Demo mode',
    'guide/configuration': 'Configuration',
    'guide/storage': 'Storage',
    'guide/syncing': 'Syncing',
    'guide/cloudflare-workers': 'Cloudflare Workers',
    'guide/security': 'Security notes',
    'features/overview': 'Overview',
    'features/policy': 'Policy',
    'features/inbox': 'Inbox',
    'features/report': 'Report',
    'features/alerts': 'Alerts',
    'features/code-search': 'Code search',
    'features/coverage': 'Coverage from CI',
    'features/badges-and-cards': 'Badges and cards',
    'features/status-page': 'Status page',
    'reference/api': 'API',
    'reference/mcp': 'MCP server',
    'contributing/development': 'Development',
    'contributing/translating': 'Translating',
  },
}

export const en: LocaleSpecificConfig<DefaultTheme.Config> & { label: string; lang: string } = {
  label: 'English',
  lang: 'en',
  description: 'Self-hosted dashboard to see, organize and keep healthy all your GitHub repositories',
  themeConfig: {
    nav: [
      { text: 'Guide', link: pageLink(lang, 'guide/getting-started') },
      { text: 'Features', link: pageLink(lang, 'features/overview') },
      { text: 'Reference', link: pageLink(lang, 'reference/api') },
      { text: 'Changelog', link: 'https://github.com/PabloAlaniz/github-control/blob/main/CHANGELOG.md' },
    ],
    sidebar: buildSidebar(lang, labels),
    editLink: {
      pattern: 'https://github.com/PabloAlaniz/github-control/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },
    footer: {
      message: 'Released under the MIT License.',
    },
  },
}
