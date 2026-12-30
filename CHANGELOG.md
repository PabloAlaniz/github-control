# Changelog

## [0.5.1](https://github.com/PabloAlaniz/github-control/compare/v0.5.0...v0.5.1) (2026-12-30)


### Bug Fixes

* **deps:** patched vite and esbuild under vitepress ([#72](https://github.com/PabloAlaniz/github-control/issues/72)) ([6bddf3c](https://github.com/PabloAlaniz/github-control/commit/6bddf3ca2bcddac4735b44a1bd08d72f1bde3efd))
* **deps:** update wrangler to 4.177 for the ws advisory ([#74](https://github.com/PabloAlaniz/github-control/issues/74)) ([ac5f9a9](https://github.com/PabloAlaniz/github-control/commit/ac5f9a99dcea3b540e35f2a4e0c2584655ff9de1))

## [0.5.0](https://github.com/PabloAlaniz/github-control/compare/v0.4.0...v0.5.0) (2026-12-23)


### Features

* Composer packages in the dependency inventory ([#59](https://github.com/PabloAlaniz/github-control/issues/59)) ([4251f68](https://github.com/PabloAlaniz/github-control/commit/4251f68444abd70c4cc80e6ba42f83d37c2355d3))
* how much PHP code uses each Composer package ([#63](https://github.com/PabloAlaniz/github-control/issues/63)) ([081d8b0](https://github.com/PabloAlaniz/github-control/commit/081d8b05a7d9382f86ebde7df8b1dae9e084b257))
* latest versions and abandoned packages from Packagist ([#62](https://github.com/PabloAlaniz/github-control/issues/62)) ([3b6039a](https://github.com/PabloAlaniz/github-control/commit/3b6039ad22dfa2f3d2a16a0717a5751778d35afd))
* repo filters on the dependencies page, and a way to hide the filter panel ([#56](https://github.com/PabloAlaniz/github-control/issues/56)) ([577b4e3](https://github.com/PabloAlaniz/github-control/commit/577b4e35b1c6a73a028f27cd7e0b81abba35590c))
* the PHP release each repo runs, and its end of life ([#60](https://github.com/PabloAlaniz/github-control/issues/60)) ([42e5141](https://github.com/PabloAlaniz/github-control/commit/42e51416b1e0166e9e348df6d88182b9eeef2c75))
* unused dependencies, the runtime a repo really runs, and a simulation of removing a package ([#52](https://github.com/PabloAlaniz/github-control/issues/52)) ([8d66df2](https://github.com/PabloAlaniz/github-control/commit/8d66df2f143979814e3aa266ebdcac6e8a3b7a56))

## [0.4.0](https://github.com/PabloAlaniz/github-control/compare/v0.3.1...v0.4.0) (2026-12-20)


### Features

* choose the accounts to sync with checkboxes ([#25](https://github.com/PabloAlaniz/github-control/issues/25)) ([a7c532f](https://github.com/PabloAlaniz/github-control/commit/a7c532fe4178443d8a65ecfeb1f0e8df25c7d050))
* compute repo activity status from configurable policy thresholds ([#33](https://github.com/PabloAlaniz/github-control/issues/33)) ([356fd22](https://github.com/PabloAlaniz/github-control/commit/356fd2231f802a3f2c7c16a9b9f01cbd72c7b3fb))
* delivery metrics in the style of DORA ([#42](https://github.com/PabloAlaniz/github-control/issues/42)) ([4cd2f3b](https://github.com/PabloAlaniz/github-control/commit/4cd2f3b1acd76bfe5ad61291126dff2ac79393b7))
* exact, incremental line counts in a background job ([#40](https://github.com/PabloAlaniz/github-control/issues/40)) ([a7a2f1a](https://github.com/PabloAlaniz/github-control/commit/a7a2f1a6e50fddf693febcabbe2acfc175e95a78))
* fix a missing file across repos with a pull request ([#41](https://github.com/PabloAlaniz/github-control/issues/41)) ([6a06e66](https://github.com/PabloAlaniz/github-control/commit/6a06e663e21ea6a83ed1eb72f9b888c2f5d5de63))
* GitHub link icon next to repo names ([#37](https://github.com/PabloAlaniz/github-control/issues/37)) ([ca71209](https://github.com/PabloAlaniz/github-control/commit/ca71209f47734e25e10c7c0a19a99a3e7553123d))
* grade docs quality by README sections instead of length ([#31](https://github.com/PabloAlaniz/github-control/issues/31)) ([ea21f60](https://github.com/PabloAlaniz/github-control/commit/ea21f60b5c16c4ab784bce5ca643c3a3dc8de8fa))
* growth page with AI authorship across repos ([#34](https://github.com/PabloAlaniz/github-control/issues/34)) ([630c45f](https://github.com/PabloAlaniz/github-control/commit/630c45f357aeabf75f698f535cff6a4c16293023))
* how much each dependency is used, from the imports in the code ([#45](https://github.com/PabloAlaniz/github-control/issues/45)) ([873e65c](https://github.com/PabloAlaniz/github-control/commit/873e65cebfc2754bd75c95f9bb72c145cdf8032a))
* latest versions from npm and PyPI, and how far behind each repo is ([#46](https://github.com/PabloAlaniz/github-control/issues/46)) ([c8ba986](https://github.com/PabloAlaniz/github-control/commit/c8ba986defcd468d968d8a0c3acc2be0a7db12c3))
* own packages and pinned-version spread in the dependency inventory ([#44](https://github.com/PabloAlaniz/github-control/issues/44)) ([d25bebd](https://github.com/PabloAlaniz/github-control/commit/d25bebd49983a52821cb9961bce85c20ae342e83))
* repo filters on the metrics page; drop the sidebar sort ([#32](https://github.com/PabloAlaniz/github-control/issues/32)) ([f115b23](https://github.com/PabloAlaniz/github-control/commit/f115b236cc373a79eb3a92ff907f4284eb8032ad))
* runtimes grouped by name and release in the dependency inventory ([#51](https://github.com/PabloAlaniz/github-control/issues/51)) ([45c3ae4](https://github.com/PabloAlaniz/github-control/commit/45c3ae4ddb2f150ecda892d10aa17c8fe7b2b5ac))
* traffic and popularity evolution over time ([#35](https://github.com/PabloAlaniz/github-control/issues/35)) ([964437c](https://github.com/PabloAlaniz/github-control/commit/964437cffc31e18ce19488342686da6d26eeb491))
* turn the setup wizard into steps and check what the token can do ([#30](https://github.com/PabloAlaniz/github-control/issues/30)) ([69fb583](https://github.com/PabloAlaniz/github-control/commit/69fb583b893be9f1e4129566804d102e538fac31))


### Bug Fixes

* CI status reflects the repo's own workflows, not GitHub's automatic jobs ([#39](https://github.com/PabloAlaniz/github-control/issues/39)) ([0678fee](https://github.com/PabloAlaniz/github-control/commit/0678feeeadbf06db36aba625d6c39c665c879638))
* metrics dates shown a day early; sync from the metrics page ([#38](https://github.com/PabloAlaniz/github-control/issues/38)) ([363798e](https://github.com/PabloAlaniz/github-control/commit/363798ec6d48a5080ad63b52beeefc04d8074ee2))
* recent traffic days GitHub has not reported no longer show as zero ([#50](https://github.com/PabloAlaniz/github-control/issues/50)) ([9fe2748](https://github.com/PabloAlaniz/github-control/commit/9fe274854758aa0dfff8e1e9b462320a9324f6e4))
* send the visitor to sign in when the server refuses the session ([#36](https://github.com/PabloAlaniz/github-control/issues/36)) ([a960a87](https://github.com/PabloAlaniz/github-control/commit/a960a87a06f667eb1971929602e622ee78cccdb7))
* traffic days GitHub has not reported yet are not zero views ([#43](https://github.com/PabloAlaniz/github-control/issues/43)) ([bb6b847](https://github.com/PabloAlaniz/github-control/commit/bb6b84707c23dfa9e80e29e5cfe929f17f7fe0da))

## [0.3.1](https://github.com/PabloAlaniz/github-control/compare/v0.3.0...v0.3.1) (2026-11-25)


### Bug Fixes

* **security:** resolve open CodeQL code scanning alerts ([#22](https://github.com/PabloAlaniz/github-control/issues/22)) ([e8427c8](https://github.com/PabloAlaniz/github-control/commit/e8427c8607d253a39a7ebcd7141bbc1596e18d57))

## [0.3.0](https://github.com/PabloAlaniz/github-control/compare/v0.1.0...v0.3.0) (2026-11-24)

The first release since 0.1.0: version 0.2.0 was never tagged, so its changes ship here too.

### Features

* **Code search** across all tracked repos, from the app, the API and the MCP server.
* **Inbox**: check and review state of each pull request, a "ready to merge" section, and review or comment without leaving the page.
* **Report**: what changed in the last 7, 14 or 30 days.
* **Known vulnerabilities** (opt-in) of the versions pinned in lockfiles, from the OSV database, per repo and across repos.
* **Dependencies**: versions resolved from lockfiles, a finder for any package across repos, and Ruby, Java and .NET support.
* **Real-time updates** from GitHub webhooks, verified by signature.
* **Alerts** for failing CI, services down, serious security alerts, stale repos and low health, sent to Slack, Discord, Telegram, ntfy, email or a webhook, with rules of your own in the policy.
* **Policy as code**: baseline, health weights, custom checks and alert thresholds in one YAML document, with a dry run.
* **MCP server**: the dashboard as tools for coding agents.
* **Public surface** (opt-in): badges and cards for READMEs, and a status page for services.
* **OpenSSF Scorecard** as an optional signal for public repos.
* One navigation for every page, and a layout that works on a phone.

### Upgrading

* On Node and Docker, schema migrations are applied on start. On Cloudflare Workers, run `node dist/cli.mjs migrate` against the database.
* Reviewing and commenting from the inbox needs a token with *Pull requests* and *Issues* set to read and write.
* The vulnerability lookup and the Scorecard are off until the policy turns them on.

### Continuous Integration

* release with release-please ([42e649a](https://github.com/PabloAlaniz/github-control/commit/42e649a88b73672472d6a10cd0f3e515d25ae35f))
