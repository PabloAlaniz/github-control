import { defineConfig } from 'vitepress'
import { en } from './en'

// Adding a language: see docs/contributing/translating.md.
export default defineConfig({
  title: 'GitHub Control',
  // Served from https://pabloalaniz.github.io/github-control/
  base: '/github-control/',
  cleanUrls: true,
  lastUpdated: true,
  // The guides tell you to open http://localhost:13337.
  ignoreDeadLinks: 'localhostLinks',

  // docs/demo holds the dataset of the app's demo mode, not pages.
  srcExclude: ['demo/**'],

  locales: {
    root: en,
  },

  themeConfig: {
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/PabloAlaniz/github-control' }],
  },
})
