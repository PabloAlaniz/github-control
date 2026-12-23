import { describe, expect, it, vi } from 'vitest';
import { findLockfiles, parseLockfile } from '@back/lib/signals/lockfiles';
import { collectLockfile } from '@back/lib/signals/lockfile';
import { createSignalContext } from '@back/lib/signals';

const rows = (path: string, text: string) => parseLockfile(path, text).map((pkg) => `${pkg.ecosystem}:${pkg.name}@${pkg.version}`);
/** The tree a lockfile describes: `name@version` → what it requires, with a `*` on what the project asks for itself. */
const tree = (path: string, text: string) => Object.fromEntries(parseLockfile(path, text).map((pkg) => [
  `${pkg.name}@${pkg.version}${pkg.direct ? '*' : ''}`, pkg.requires?.map(([name, version]) => `${name}@${version}`).sort(),
]));
const saysDirect = (path: string, text: string) => parseLockfile(path, text).every((pkg) => pkg.direct !== undefined);

describe('lockfile parsers', () => {
  it('reads package-lock.json v3, nested installs and scoped names included', () => {
    const lock = JSON.stringify({ lockfileVersion: 3, packages: {
      '': { name: 'app', version: '1.0.0' },
      'node_modules/react': { version: '19.1.0' },
      'node_modules/@scope/pkg': { version: '2.0.0' },
      'node_modules/a/node_modules/react': { version: '18.3.1' },
      'node_modules/local': { link: true, resolved: 'packages/local' },
      'packages/local': { name: 'local', version: '0.0.1' },
      'node_modules/aliased': { name: 'real-name', version: '4.0.0' },
    } });
    expect(rows('package-lock.json', lock)).toEqual([
      'npm:@scope/pkg@2.0.0', 'npm:react@18.3.1', 'npm:react@19.1.0', 'npm:real-name@4.0.0',
    ]);
  });

  it('reads package-lock.json v1 trees', () => {
    const lock = JSON.stringify({ lockfileVersion: 1, dependencies: {
      express: { version: '4.18.2', dependencies: { debug: { version: '2.6.9' } } },
      debug: { version: '4.3.4' },
      'from-git': { version: 'git+https://github.com/x/y.git#abc' },
    } });
    expect(rows('npm-shrinkwrap.json', lock)).toEqual(['npm:debug@2.6.9', 'npm:debug@4.3.4', 'npm:express@4.18.2']);
  });

  it('reads pnpm-lock.yaml in its three key styles', () => {
    const lock = `lockfileVersion: '9.0'
packages:
  react@19.1.0:
    resolution: {integrity: sha512-x}
  '@scope/pkg@2.0.0(react@19.1.0)':
    resolution: {integrity: sha512-y}
  /lodash@4.17.21:
    resolution: {integrity: sha512-z}
  /old-style/1.2.3:
    resolution: {integrity: sha512-w}
  /@types/node/20.1.0_peer@1.0.0:
    resolution: {integrity: sha512-v}
`;
    expect(rows('pnpm-lock.yaml', lock)).toEqual([
      'npm:@scope/pkg@2.0.0', 'npm:@types/node@20.1.0', 'npm:lodash@4.17.21', 'npm:old-style@1.2.3', 'npm:react@19.1.0',
    ]);
  });

  it('reads yarn.lock, classic and berry', () => {
    const classic = `# yarn lockfile v1

"@babel/core@^7.0.0", "@babel/core@^7.1.0":
  version "7.24.0"
  resolved "https://registry.yarnpkg.com/@babel/core/-/core-7.24.0.tgz"
  dependencies:
    debug "^4.1.0"

debug@^4.1.0:
  version "4.3.4"
`;
    expect(rows('yarn.lock', classic)).toEqual(['npm:@babel/core@7.24.0', 'npm:debug@4.3.4']);

    const berry = `__metadata:
  version: 8

"left-pad@npm:^1.3.0":
  version: 1.3.0
  resolution: "left-pad@npm:1.3.0"

"@scope/pkg@npm:^2.0.0, @scope/pkg@npm:^2.1.0":
  version: 2.1.0
`;
    expect(rows('yarn.lock', berry)).toEqual(['npm:@scope/pkg@2.1.0', 'npm:left-pad@1.3.0']);
  });

  it('reads Cargo.lock, poetry.lock and uv.lock', () => {
    const toml = `version = 3

[[package]]
name = "serde"
version = "1.0.200"
source = "registry+https://github.com/rust-lang/crates.io-index"
dependencies = [
 "serde_derive",
]

[[package]]
name = "tokio"
version = "1.45.0"
source = "registry+https://github.com/rust-lang/crates.io-index"

[package.dependencies]
name = "not-a-package"
version = "9.9.9"
`;
    expect(rows('Cargo.lock', toml)).toEqual(['cargo:serde@1.0.200', 'cargo:tokio@1.45.0']);
    expect(rows('poetry.lock', toml)).toEqual(['pypi:serde@1.0.200', 'pypi:tokio@1.45.0']);
    expect(rows('uv.lock', toml)).toEqual(['pypi:serde@1.0.200', 'pypi:tokio@1.45.0']);
  });

  it('reads go.sum once per module version', () => {
    const sum = `github.com/go-chi/chi/v5 v5.2.1 h1:abc=
github.com/go-chi/chi/v5 v5.2.1/go.mod h1:def=
go.uber.org/zap v1.27.0/go.mod h1:ghi=
`;
    expect(rows('go.sum', sum)).toEqual(['go:github.com/go-chi/chi/v5@v5.2.1', 'go:go.uber.org/zap@v1.27.0']);
  });

  it('reads Gemfile.lock specs, not their requirements, without the platform', () => {
    const lock = `GIT
  remote: https://github.com/acme/widgets.git
  specs:
    widgets (0.3.0)

GEM
  remote: https://rubygems.org/
  specs:
    actionpack (7.1.3.4)
      rack (>= 2.2.4)
    nokogiri (1.16.5-x86_64-linux)
    nokogiri (1.16.5-arm64-darwin)
    rack (3.1.3)

PLATFORMS
  x86_64-linux

DEPENDENCIES
  rails (~> 7.1.3)

BUNDLED WITH
   2.5.9
`;
    expect(rows('Gemfile.lock', lock)).toEqual(['rubygems:actionpack@7.1.3.4', 'rubygems:nokogiri@1.16.5', 'rubygems:rack@3.1.3', 'rubygems:widgets@0.3.0']);
  });

  it('reads gradle.lockfile entries', () => {
    const lock = `# This is a Gradle generated file for dependency locking.
com.google.guava:guava:33.2.1-jre=compileClasspath,runtimeClasspath
org.slf4j:slf4j-api:2.0.13=runtimeClasspath
empty=annotationProcessor
`;
    expect(rows('gradle.lockfile', lock)).toEqual(['maven:com.google.guava:guava@33.2.1-jre', 'maven:org.slf4j:slf4j-api@2.0.13']);
  });

  it('reads packages.lock.json across target frameworks, without project references', () => {
    const lock = JSON.stringify({ version: 1, dependencies: {
      'net8.0': {
        'Newtonsoft.Json': { type: 'Direct', requested: '[13.0.3, )', resolved: '13.0.3' },
        'System.Memory': { type: 'Transitive', resolved: '4.5.5' },
        core: { type: 'Project' },
      },
      'net6.0': { 'Newtonsoft.Json': { type: 'Direct', resolved: '13.0.3' }, 'System.Memory': { type: 'Transitive', resolved: '4.5.4' } },
    } });
    expect(rows('src/Api/packages.lock.json', lock)).toEqual(['nuget:Newtonsoft.Json@13.0.3', 'nuget:System.Memory@4.5.4', 'nuget:System.Memory@4.5.5']);
    expect(rows('packages.lock.json', '{}')).toEqual([]);
  });

  it('reads a requirements file that pins what it lists: compiled, or every line an exact version', () => {
    const compiled = `# This file is autogenerated by pip-compile with Python 3.12
certifi==2024.8.30 \\
    --hash=sha256:922820b53db7a7257ffbda3f597266d435245903d80737e34f8a45ff3e3230d8
    # via requests
Typing_Extensions==4.12.2 ; python_version < "3.13"
    # via -r requirements.in
requests[socks]==2.32.3
    # via -r requirements.in
-e ./libs/local
`;
    expect(rows('requirements.txt', compiled)).toEqual(['pypi:certifi@2024.8.30', 'pypi:requests@2.32.3', 'pypi:typing-extensions@4.12.2']);
    // `pip freeze`: no header, every line pinned.
    expect(rows('requirements/prod.txt', 'Flask==3.0.3\nitsdangerous===2.2.0\n')).toEqual(['pypi:flask@3.0.3', 'pypi:itsdangerous@2.2.0']);
  });

  it('takes a requirements file that leaves versions open as a manifest, not a lockfile', () => {
    expect(rows('requirements.txt', 'flask>=3\nrequests==2.32.3\n')).toEqual([]);
    expect(rows('requirements.txt', 'django==5.*\n')).toEqual([]);
    expect(rows('requirements.txt', '# nothing yet\n')).toEqual([]);
    expect(rows('requirements.in', 'flask==3.0.3\n')).toEqual([]);
    expect(rows('notes.txt', 'flask==3.0.3\n')).toEqual([]);
  });

  it('yields nothing for a broken lockfile or a file it does not know', () => {
    expect(rows('package-lock.json', '{ not json')).toEqual([]);
    expect(rows('pnpm-lock.yaml', 'packages: [1')).toEqual([]);
    expect(rows('Gemfile.lock', 'GEM\n  specs:\n')).toEqual([]);
    expect(rows('package-lock.json', '{}')).toEqual([]);
  });

  it('finds lockfiles near the root, outside vendored and example folders', () => {
    expect(findLockfiles([
      'apps/web/package-lock.json', 'package-lock.json', 'node_modules/x/package-lock.json', 'examples/demo/yarn.lock',
      'a/b/c/d/Cargo.lock', 'services/api/go.sum', 'README.md', 'package.json',
    ])).toEqual(['package-lock.json', 'apps/web/package-lock.json', 'services/api/go.sum']);
    expect(findLockfiles(Array.from({ length: 9 }, (_, i) => `p${i}/yarn.lock`))).toHaveLength(6);
    // Requirements files come last, so they never take the place of a real lockfile.
    expect(findLockfiles(['requirements.txt', 'requirements/base.txt', 'docs/notes.txt', 'requirements.in', 'apps/web/yarn.lock']))
      .toEqual(['apps/web/yarn.lock', 'requirements.txt', 'requirements/base.txt']);
    expect(findLockfiles(['requirements.txt', ...Array.from({ length: 6 }, (_, i) => `p${i}/yarn.lock`)])).not.toContain('requirements.txt');
  });
});

describe('the tree a lockfile describes', () => {
  it('resolves what a package requires the way Node does in package-lock.json, and takes the workspaces as the project', () => {
    const lock = JSON.stringify({ lockfileVersion: 3, packages: {
      '': { name: 'app', dependencies: { express: '^4.0.0', local: '*' }, devDependencies: { vitest: '^3.0.0' } },
      'packages/local': { name: 'local', version: '0.0.1', dependencies: { debug: '^2.0.0' }, peerDependencies: { 'not-installed': '*' } },
      'node_modules/local': { link: true, resolved: 'packages/local' },
      'node_modules/express': { version: '4.18.2', dependencies: { debug: '2.6.9', 'body-parser': '1.20.1' }, optionalDependencies: { fsevents: '2.3.3' } },
      'node_modules/express/node_modules/debug': { version: '2.6.9', dependencies: { ms: '2.0.0' } },
      'node_modules/body-parser': { version: '1.20.1', dependencies: { debug: '^4.0.0' } },
      'node_modules/debug': { version: '4.3.4', dependencies: { ms: '^2.1.0' } },
      'node_modules/ms': { version: '2.1.3' },
      'node_modules/express/node_modules/ms': { version: '2.0.0' },
      'node_modules/fsevents': { version: '2.3.3' },
      'node_modules/vitest': { version: '3.2.4', dependencies: { local: '*' } },
    } });
    expect(tree('package-lock.json', lock)).toEqual({
      'body-parser@1.20.1': ['debug@4.3.4'],
      'debug@2.6.9': ['ms@2.0.0'],
      // The workspace asks for the copy of `debug` it resolves to from where it is.
      'debug@4.3.4*': ['ms@2.1.3'],
      'express@4.18.2*': ['body-parser@1.20.1', 'debug@2.6.9', 'fsevents@2.3.3'],
      'fsevents@2.3.3': [],
      'ms@2.0.0': [],
      'ms@2.1.3': [],
      'vitest@3.2.4*': [],
    });
    expect(saysDirect('package-lock.json', lock)).toBe(true);
  });

  it('reads the tree of a package-lock.json v1, which does not say what the project asks for', () => {
    const lock = JSON.stringify({ lockfileVersion: 1, dependencies: {
      express: { version: '4.18.2', requires: { debug: '2.6.9', ms: '2.1.3', gone: '1.0.0' }, dependencies: { debug: { version: '2.6.9', requires: { ms: '2.1.3' } } } },
      debug: { version: '4.3.4' },
      ms: { version: '2.1.3' },
    } });
    expect(tree('package-lock.json', lock)).toEqual({
      'debug@2.6.9': ['ms@2.1.3'], 'debug@4.3.4': [], 'express@4.18.2': ['debug@2.6.9', 'ms@2.1.3'], 'ms@2.1.3': [],
    });
  });

  it('reads the tree of pnpm-lock.yaml from its snapshots and importers', () => {
    const v9 = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      react-dom:
        specifier: ^19.0.0
        version: 19.1.0(react@19.1.0)
      ui:
        specifier: workspace:*
        version: link:packages/ui
  packages/ui:
    devDependencies:
      aliased:
        specifier: npm:left-pad@^1.3.0
        version: left-pad@1.3.0
packages:
  react@19.1.0:
    resolution: {integrity: sha512-x}
  react-dom@19.1.0:
    resolution: {integrity: sha512-y}
  scheduler@0.26.0:
    resolution: {integrity: sha512-z}
  left-pad@1.3.0:
    resolution: {integrity: sha512-w}
snapshots:
  react@19.1.0: {}
  react-dom@19.1.0(react@19.1.0):
    dependencies:
      react: 19.1.0
      scheduler: 0.26.0
  scheduler@0.26.0: {}
  left-pad@1.3.0: {}
`;
    expect(tree('pnpm-lock.yaml', v9)).toEqual({
      'left-pad@1.3.0*': [], 'react-dom@19.1.0*': ['react@19.1.0', 'scheduler@0.26.0'], 'react@19.1.0': [], 'scheduler@0.26.0': [],
    });

    const v6 = `lockfileVersion: '6.0'
dependencies:
  express:
    specifier: ^4.18.0
    version: 4.18.2
packages:
  /express@4.18.2:
    dependencies:
      debug: 2.6.9(supports-color@8.1.1)
    optionalDependencies:
      fsevents: 2.3.3
  /debug@2.6.9(supports-color@8.1.1):
    dependencies:
      ms: 2.0.0
  /ms@2.0.0: {}
  /fsevents@2.3.3: {}
`;
    expect(tree('pnpm-lock.yaml', v6)).toEqual({
      'debug@2.6.9': ['ms@2.0.0'], 'express@4.18.2*': ['debug@2.6.9', 'fsevents@2.3.3'], 'fsevents@2.3.3': [], 'ms@2.0.0': [],
    });
    // Without importers nor dependencies of its own, nothing says what the project asks for.
    expect(saysDirect('pnpm-lock.yaml', "packages:\n  /ms@2.0.0: {}\n")).toBe(false);
  });

  it('reads the tree of yarn.lock by matching each requirement with the block that answers it', () => {
    const classic = `# yarn lockfile v1

"@babel/core@^7.0.0", "@babel/core@^7.1.0":
  version "7.24.0"
  dependencies:
    debug "^4.1.0"
    "@babel/types" "^7.24.0"
  optionalDependencies:
    fsevents "~2.3.2"
  peerDependencies:
    ms "*"

"@babel/types@^7.24.0":
  version "7.24.0"

debug@^4.1.0, debug@^4.3.0:
  version "4.3.4"
  dependencies:
    ms "2.1.2"

fsevents@~2.3.2:
  version "2.3.3"

ms@2.1.2:
  version "2.1.2"
`;
    expect(tree('yarn.lock', classic)).toEqual({
      '@babel/core@7.24.0': ['@babel/types@7.24.0', 'debug@4.3.4', 'fsevents@2.3.3'],
      '@babel/types@7.24.0': [], 'debug@4.3.4': ['ms@2.1.2'], 'fsevents@2.3.3': [], 'ms@2.1.2': [],
    });
    expect(saysDirect('yarn.lock', classic)).toBe(false);

    const berry = `__metadata:
  version: 8

"app@workspace:.":
  version: 0.0.0-use.local
  resolution: "app@workspace:."
  dependencies:
    "@scope/pkg": "npm:^2.0.0"
  languageName: unknown
  linkType: soft

"@scope/pkg@npm:^2.0.0":
  version: 2.1.0
  resolution: "@scope/pkg@npm:2.1.0"
  dependencies:
    left-pad: ^1.3.0
  bin:
    pkg: cli.js
  languageName: node

"left-pad@npm:^1.3.0":
  version: 1.3.0
`;
    // The project's own block is not a package of the tree.
    expect(tree('yarn.lock', berry)).toEqual({ '@scope/pkg@2.1.0*': ['left-pad@1.3.0'], 'left-pad@1.3.0': [] });
  });

  it('takes a package yarn patches for the package it is', () => {
    const lock = `__metadata:
  version: 8

"app@workspace:.":
  version: 0.0.0-use.local
  resolution: "app@workspace:."
  dependencies:
    typescript: "npm:^5.4.0"
  languageName: unknown
  linkType: soft

"typescript@npm:^5.4.0":
  version: 5.9.3
  resolution: "typescript@npm:5.9.3"

"typescript@patch:typescript@npm%3A^5.4.0#optional!builtin<compat/typescript>":
  version: 5.9.3
  resolution: "typescript@patch:typescript@npm%3A5.9.3#optional!builtin<compat/typescript>::version=5.9.3&hash=8c6c40"
`;
    expect(tree('yarn.lock', lock)).toEqual({ 'typescript@5.9.3*': [] });
  });

  it('reads what Cargo.lock, uv.lock and poetry.lock say each package requires', () => {
    const cargo = `version = 3

[[package]]
name = "app"
version = "0.1.0"
dependencies = [
 "serde",
 "syn 2.0.60",
]

[[package]]
name = "serde"
version = "1.0.200"
source = "registry+https://github.com/rust-lang/crates.io-index"
dependencies = [
 "syn 1.0.109 (registry+https://github.com/rust-lang/crates.io-index)",
]

[[package]]
name = "syn"
version = "1.0.109"
source = "registry+https://github.com/rust-lang/crates.io-index"

[[package]]
name = "syn"
version = "2.0.60"
source = "registry+https://github.com/rust-lang/crates.io-index"
`;
    expect(tree('Cargo.lock', cargo)).toEqual({
      'serde@1.0.200*': ['syn@1.0.109'], 'syn@1.0.109': [], 'syn@2.0.60*': [],
    });

    const uv = `version = 1

[[package]]
name = "my-app"
version = "0.1.0"
source = { virtual = "." }
dependencies = [
    { name = "httpx" },
]

[package.dev-dependencies]
dev = [
    { name = "pytest", marker = "python_version >= '3.9'" },
]

[package.metadata]
requires-dist = [{ name = "httpx", specifier = ">=0.27" }]

[[package]]
name = "httpx"
version = "0.27.2"
source = { registry = "https://pypi.org/simple" }
dependencies = [
    { name = "anyio" },
    { name = "Typing_Extensions", version = "4.12.2", marker = "python_version < '3.13'" },
]

[[package]]
name = "anyio"
version = "4.6.0"

[[package]]
name = "typing-extensions"
version = "4.12.2"

[[package]]
name = "pytest"
version = "8.3.3"
`;
    expect(tree('uv.lock', uv)).toEqual({
      'anyio@4.6.0': [], 'httpx@0.27.2*': ['anyio@4.6.0', 'typing-extensions@4.12.2'],
      'pytest@8.3.3*': [], 'typing-extensions@4.12.2': [],
    });

    const poetry = `[[package]]
name = "httpx"
version = "0.27.2"
description = "The next generation HTTP client."

[package.dependencies]
anyio = "*"
Typing_Extensions = {version = ">=4.1", markers = "python_version < \\"3.13\\""}

[package.extras]
socks = ["socksio (==1.*)"]

[[package]]
name = "anyio"
version = "4.6.0"

[[package]]
name = "typing-extensions"
version = "4.12.2"
`;
    expect(tree('poetry.lock', poetry)).toEqual({ 'anyio@4.6.0': [], 'httpx@0.27.2': ['anyio@4.6.0', 'typing-extensions@4.12.2'], 'typing-extensions@4.12.2': [] });
    expect(saysDirect('poetry.lock', poetry)).toBe(false);
  });

  it('reads the requirements of each gem and what the Gemfile asks for', () => {
    const lock = `GEM
  remote: https://rubygems.org/
  specs:
    actionpack (7.1.3.4)
      rack (>= 2.2.4)
      nokogiri (>= 1.8.5)
      not-pinned
    nokogiri (1.16.5-x86_64-linux)
      racc (~> 1.4)
    nokogiri (1.16.5-arm64-darwin)
      racc (~> 1.4)
    racc (1.8.0)
    rack (3.1.3)

DEPENDENCIES
  actionpack (~> 7.1.3)
  rack!

BUNDLED WITH
   2.5.9
`;
    expect(tree('Gemfile.lock', lock)).toEqual({
      'actionpack@7.1.3.4*': ['nokogiri@1.16.5', 'rack@3.1.3'], 'nokogiri@1.16.5': ['racc@1.8.0'], 'racc@1.8.0': [], 'rack@3.1.3*': [],
    });
  });

  it('leaves out the gem a repo publishes, and takes what it requires as asked for', () => {
    const lock = `PATH
  remote: .
  specs:
    widgets (0.3.0)
      rack (>= 2.2)

GEM
  remote: https://rubygems.org/
  specs:
    diff-lcs (1.5.1)
    rack (3.1.3)
    rspec-core (3.13.0)
      diff-lcs (>= 1.2)

DEPENDENCIES
  rspec-core
  widgets!
`;
    expect(tree('Gemfile.lock', lock)).toEqual({ 'diff-lcs@1.5.1': [], 'rack@3.1.3*': [], 'rspec-core@3.13.0*': ['diff-lcs@1.5.1'] });
  });

  it('reads the tree of packages.lock.json, with what a project reference asks for as asked for', () => {
    const lock = JSON.stringify({ version: 1, dependencies: { 'net8.0': {
      'Serilog.AspNetCore': { type: 'Direct', resolved: '8.0.1', dependencies: { Serilog: '3.1.1', 'serilog.sinks.console': '5.0.0' } },
      Serilog: { type: 'Transitive', resolved: '3.1.1' },
      'Serilog.Sinks.Console': { type: 'Transitive', resolved: '5.0.0', dependencies: { Serilog: '3.1.1' } },
      Dapper: { type: 'Transitive', resolved: '2.1.35' },
      core: { type: 'Project', dependencies: { Dapper: '2.1.35' } },
    } } });
    expect(tree('packages.lock.json', lock)).toEqual({
      'Dapper@2.1.35*': [], 'Serilog.AspNetCore@8.0.1*': ['Serilog.Sinks.Console@5.0.0', 'Serilog@3.1.1'],
      'Serilog.Sinks.Console@5.0.0': ['Serilog@3.1.1'], 'Serilog@3.1.1': [],
    });
  });

  it('reads the tree of a compiled requirements file from its annotations, the other way round', () => {
    const compiled = `# This file is autogenerated by pip-compile with Python 3.12
certifi==2024.8.30
    # via requests
flask==3.0.3
    # via -r requirements.in
requests==2.32.3
    # via
    #   -r requirements.in
    #   Flask
urllib3==2.2.3
    # via requests
`;
    expect(tree('requirements.txt', compiled)).toEqual({
      'certifi@2024.8.30': [], 'flask@3.0.3*': ['requests@2.32.3'], 'requests@2.32.3*': ['certifi@2024.8.30', 'urllib3@2.2.3'], 'urllib3@2.2.3': [],
    });
    // A frozen list says nothing of what requires what, nor of what was asked for.
    expect(tree('requirements.txt', 'flask==3.0.3\nrequests==2.32.3\n')).toEqual({ 'flask@3.0.3': undefined, 'requests@2.32.3': undefined });
  });

  it('follows an extra in uv.lock only where something asks for the package with it', () => {
    const pkg = (name: string, version: string, rest = '') => `[[package]]\nname = "${name}"\nversion = "${version}"\nsource = { registry = "https://pypi.org/simple" }\n${rest}\n`;
    const lock = [
      '[[package]]\nname = "app"\nversion = "0.1.0"\nsource = { virtual = "." }\ndependencies = [\n    { name = "httpx", extra = ["http2"] },\n    { name = "hypercorn" },\n]\n',
      pkg('httpx', '0.28.0', 'dependencies = [\n    { name = "idna" },\n]\n\n[package.optional-dependencies]\nhttp2 = [\n    { name = "h2" },\n]\nsocks = [\n    { name = "socksio" },\n]\n'),
      pkg('hypercorn', '0.17.3', 'dependencies = [{ name = "h2" }]\n'),
      pkg('h2', '4.1.0'), pkg('idna', '3.10'), pkg('socksio', '1.0.0'),
    ].join('\n');

    // httpx needs h2 because the project asks for `httpx[http2]`: removing hypercorn does not take h2 away. Nobody asked for `socks`.
    expect(tree('uv.lock', lock)).toEqual({
      'h2@4.1.0': [], 'httpx@0.28.0*': ['h2@4.1.0', 'idna@3.10'], 'hypercorn@0.17.3*': ['h2@4.1.0'], 'idna@3.10': [], 'socksio@1.0.0': [],
    });
  });

  it('takes as the project a uv workspace member with no version of its own, and the groups of a root that is no project', () => {
    const lock = [
      'version = 1\n\n[manifest]\nmembers = [\n    "api",\n]\n\n[manifest.dependency-groups]\ndev = [{ name = "pytest" }]\n',
      // `dynamic = ["version"]`: listed without one.
      '[[package]]\nname = "api"\nsource = { editable = "packages/api" }\ndependencies = [\n    { name = "flask" },\n]\n',
      '[[package]]\nname = "flask"\nversion = "3.1.0"\nsource = { registry = "https://pypi.org/simple" }\ndependencies = [{ name = "click" }]\n',
      '[[package]]\nname = "click"\nversion = "8.1.7"\nsource = { registry = "https://pypi.org/simple" }\n',
      '[[package]]\nname = "pytest"\nversion = "8.3.0"\nsource = { registry = "https://pypi.org/simple" }\n',
    ].join('\n');

    expect(tree('uv.lock', lock)).toEqual({ 'click@8.1.7': [], 'flask@3.1.0*': ['click@8.1.7'], 'pytest@8.3.0*': [] });
  });

  it('reads the requirements an old poetry.lock gives a table of their own', () => {
    const lock = [
      '[[package]]\nname = "pluggy"\nversion = "0.13.1"\n\n[package.dependencies]\n[package.dependencies.importlib-metadata]\nversion = ">=0.12"\npython = "<3.8"\n',
      '[[package]]\nname = "importlib-metadata"\nversion = "4.8.3"\n\n[package.dependencies]\nzipp = ">=0.5"\n',
      '[[package]]\nname = "zipp"\nversion = "3.6.0"\n',
    ].join('\n');

    expect(tree('poetry.lock', lock)).toEqual({ 'importlib-metadata@4.8.3': ['zipp@3.6.0'], 'pluggy@0.13.1': ['importlib-metadata@4.8.3'], 'zipp@3.6.0': [] });
  });

  it('reads what yarn berry overrides, links and renames for what it is', () => {
    const lock = `__metadata:
  version: 8

"app@workspace:.":
  version: 0.0.0-use.local
  resolution: "app@workspace:."
  dependencies:
    debug: "npm:^4.3.0"
    local-lib: "portal:./local-lib"
    mine: "npm:left-pad@^1.3.0"
    ms: "npm:2.1.2"
  languageName: unknown
  linkType: soft

"debug@npm:^4.3.0":
  version: 4.4.3
  resolution: "debug@npm:4.4.3"
  dependencies:
    ms: "npm:^2.1.3"
  languageName: node
  linkType: hard

"local-lib@portal:./local-lib::locator=app%40workspace%3A.":
  version: 0.0.0-use.local
  resolution: "local-lib@portal:./local-lib::locator=app%40workspace%3A."
  dependencies:
    wrappy: "npm:^1.0.2"
  languageName: node
  linkType: soft

"mine@npm:left-pad@^1.3.0":
  version: 1.3.0
  resolution: "left-pad@npm:1.3.0"
  languageName: node
  linkType: hard

"ms@npm:2.1.2":
  version: 2.1.2
  resolution: "ms@npm:2.1.2"
  languageName: node
  linkType: hard

"wrappy@npm:^1.0.2":
  version: 1.0.2
  resolution: "wrappy@npm:1.0.2"
  languageName: node
  linkType: hard
`;
    expect(tree('yarn.lock', lock)).toEqual({
      // `resolutions` pins ms at 2.1.2: debug asks for a range no entry is headed by, and still requires it.
      'debug@4.4.3*': ['ms@2.1.2'],
      // An alias is the package it stands for.
      'left-pad@1.3.0*': [],
      'ms@2.1.2*': [],
      // A linked folder is the project's own: not a package, and what it requires is asked for.
      'wrappy@1.0.2*': [],
    });
  });

  it('keeps the ranges a classic yarn.lock resolved each version for, to tell which one the project asks for', () => {
    const lock = '"debug@^4.3.0":\n  version "4.4.3"\n  dependencies:\n    ms "^2.1.3"\n\ndebug@2.6.9:\n  version "2.6.9"\n\n"mine@npm:left-pad@^1.3.0":\n  version "1.3.0"\n\n"ms@^2.1.1", "ms@^2.1.3":\n  version "2.1.3"\n';

    expect(parseLockfile('yarn.lock', lock).map((pkg) => [`${pkg.name}@${pkg.version}`, pkg.ranges, pkg.direct])).toEqual([
      ['debug@2.6.9', ['2.6.9'], undefined], ['debug@4.4.3', ['^4.3.0'], undefined],
      ['left-pad@1.3.0', ['npm:left-pad@^1.3.0'], undefined], ['ms@2.1.3', ['^2.1.1', '^2.1.3'], undefined],
    ]);
  });

  it('knows a version only nested in a package-lock.json v1 is not what the project asks for', () => {
    const lock = JSON.stringify({ lockfileVersion: 1, dependencies: {
      debug: { version: '4.4.3', requires: { ms: '^2.1.3' } },
      ms: { version: '2.1.3' },
      send: { version: '0.18.0', requires: { debug: '2.6.9' }, dependencies: { debug: { version: '2.6.9', requires: { ms: '2.0.0' }, dependencies: { ms: { version: '2.0.0' } } } } },
    } });

    expect(parseLockfile('package-lock.json', lock).map((pkg) => [`${pkg.name}@${pkg.version}`, pkg.direct])).toEqual([
      ['debug@2.6.9', false], ['debug@4.4.3', undefined], ['ms@2.0.0', false], ['ms@2.1.3', undefined], ['send@0.18.0', undefined],
    ]);
  });

  it('takes a NuGet package for one however two frameworks spell it, and a gem without whatever platform it is built for', () => {
    const nuget = JSON.stringify({ version: 1, dependencies: {
      'net8.0': { 'Serilog': { type: 'Direct', resolved: '4.0.0', dependencies: { 'newtonsoft.json': '13.0.3' } }, 'Newtonsoft.Json': { type: 'Transitive', resolved: '13.0.3' } },
      'net9.0': { 'serilog': { type: 'Direct', resolved: '4.0.0', dependencies: { 'Newtonsoft.Json': '13.0.3' } }, 'newtonsoft.json': { type: 'Transitive', resolved: '13.0.3' } },
    } });
    expect(tree('packages.lock.json', nuget)).toEqual({ 'Newtonsoft.Json@13.0.3': [], 'Serilog@4.0.0*': ['Newtonsoft.Json@13.0.3'] });

    const gems = 'GEM\n  remote: https://rubygems.org/\n  specs:\n    sass-embedded (1.69.5-riscv64-linux-gnu)\n    nokogiri (1.16.0-x86_64-linux)\n\nDEPENDENCIES\n  sass-embedded\n';
    expect(rows('Gemfile.lock', gems)).toEqual(['rubygems:nokogiri@1.16.0', 'rubygems:sass-embedded@1.69.5']);
  });

  it('reads composer.lock, development packages included, and leaves what is direct to composer.json', () => {
    const lock = JSON.stringify({
      packages: [
        { name: 'acme/http', version: 'v7.9.2', require: { php: '^8.1', 'ext-json': '*', 'Psr/Http-Message': '^2.0' } },
        { name: 'psr/http-message', version: '2.0' },
        { name: 'acme/theme', version: 'dev-main', require: [] },
      ],
      'packages-dev': [{ name: 'acme/tester', version: '10.5.0', require: { 'acme/http': '^7.0' }, 'require-dev': { 'psr/http-message': '*' } }],
      platform: { php: '^8.1' },
    });

    // The `v` some tags carry is not part of the version.
    expect(rows('composer.lock', lock)).toEqual(['composer:acme/http@7.9.2', 'composer:acme/tester@10.5.0', 'composer:acme/theme@dev-main', 'composer:psr/http-message@2.0']);
    expect(tree('composer.lock', lock)).toEqual({ 'acme/http@7.9.2': ['psr/http-message@2.0'], 'acme/tester@10.5.0': ['acme/http@7.9.2'], 'acme/theme@dev-main': [], 'psr/http-message@2.0': [] });
    expect(parseLockfile('composer.lock', lock).every((pkg) => pkg.direct === undefined)).toBe(true);
    expect(rows('composer.lock', '{"packages": null}')).toEqual([]);
    expect(findLockfiles(['composer.lock', 'vendor/acme/http/composer.lock'])).toEqual(['composer.lock']);
  });

  it('follows a Composer requirement to the package that replaces or provides it', () => {
    const lock = JSON.stringify({ packages: [
      { name: 'acme/framework', version: '10.0.0', replace: { 'acme/support': 'self.version' }, require: { 'acme/log-implementation': '1.0' } },
      { name: 'acme/plugin', version: '1.0.0', require: { 'acme/support': '^10.0', 'acme/log': '^3.0' } },
      { name: 'acme/log', version: '3.0.0' },
      // Provides the interface next to the package of that name: the package is the one required.
      { name: 'acme/logger', version: '3.5.0', provide: { 'acme/log-implementation': '3.0.0', 'acme/log': '3.0.0' } },
    ] });

    expect(tree('composer.lock', lock)).toEqual({
      'acme/framework@10.0.0': ['acme/logger@3.5.0'], 'acme/log@3.0.0': [], 'acme/logger@3.5.0': [], 'acme/plugin@1.0.0': ['acme/framework@10.0.0', 'acme/log@3.0.0'],
    });
  });

  it('takes a Composer package from a folder for the project\'s own, and what it requires as asked for', () => {
    const lock = JSON.stringify({ packages: [
      { name: 'acme/billing', version: 'dev-main', dist: { type: 'path', url: '../billing' }, require: { 'acme/money': '^2.0' } },
      { name: 'acme/money', version: '2.1.0', require: { 'acme/math': '^1.0' } },
      { name: 'acme/math', version: '1.0.0' },
    ] });

    expect(parseLockfile('composer.lock', lock).map((pkg) => [`${pkg.name}@${pkg.version}`, pkg.direct])).toEqual([['acme/math@1.0.0', undefined], ['acme/money@2.1.0', true]]);
  });

  it('does not take what a compiled requirements file says of a package from a URL for the one above it', () => {
    const lock = [
      '# This file is autogenerated by pip-compile', 'blinker==1.9.0', '    # via flask',
      'click @ https://files.example.org/click-8.1.7-py3-none-any.whl', '    # via', '    #   -r requirements.in', '    #   flask',
      'flask==3.1.0 \\', '    --hash=sha256:aaaa', '    # via -r requirements.in',
      'six==1.17.0', '    # via click',
    ].join('\n');

    // blinker is only flask's; six is only required by click, which the file names without listing it.
    expect(tree('requirements.txt', lock)).toEqual({ 'blinker@1.9.0': [], 'flask@3.1.0*': ['blinker@1.9.0'], 'six@1.17.0': [] });
  });

  it('records no tree for go.sum and gradle.lockfile', () => {
    expect(tree('go.sum', 'go.uber.org/zap v1.27.0 h1:x=\n')).toEqual({ 'go.uber.org/zap@v1.27.0': undefined });
    expect(tree('gradle.lockfile', 'org.slf4j:slf4j-api:2.0.13=runtimeClasspath\n')).toEqual({ 'org.slf4j:slf4j-api@2.0.13': undefined });
  });
});

describe('lockfile signal', () => {
  const b64 = (text: string) => Buffer.from(text).toString('base64');
  const lock = JSON.stringify({ packages: { 'node_modules/react': { version: '19.1.0' }, 'node_modules/scheduler': { version: '0.26.0' } } });

  function octokit(files: Record<string, any>, blobs: Record<string, string> = {}) {
    return {
      repos: {
        get: vi.fn().mockResolvedValue({ data: { default_branch: 'main' } }),
        getContent: vi.fn(async ({ path }: any) => {
          if (!(path in files)) throw { status: 404 };
          return { data: files[path] };
        }),
      },
      git: {
        getTree: vi.fn().mockResolvedValue({ data: { tree: Object.keys(files).map((path) => ({ path })) } }),
        getBlob: vi.fn(async ({ file_sha }: any) => ({ data: { encoding: 'base64', content: b64(blobs[file_sha]) } })),
      },
    } as any;
  }
  const collect = (client: any) => collectLockfile(createSignalContext(client, 'acme', 'api'));

  it('lists every pinned package of the repo as compact rows', async () => {
    const data = await collect(octokit({
      'package-lock.json': { content: b64(lock), size: lock.length },
      'services/api/go.sum': { content: b64('go.uber.org/zap v1.27.0 h1:x=\n'), size: 30 },
      'README.md': { content: b64('hi'), size: 2 },
    }));
    expect(data).toEqual({
      lockfiles: ['package-lock.json', 'services/api/go.sum'], total: 3, ecosystems: { npm: 2, go: 1 }, truncated: false,
      items: [['npm', 'react', '19.1.0'], ['npm', 'scheduler', '0.26.0'], ['go', 'go.uber.org/zap', 'v1.27.0']],
      // npm's lockfile records its tree (nothing asks for these two); go.sum records none.
      graph: { ecosystems: ['npm'], roots: [], requires: [[], [], []], impact: [] },
    });
  });

  it('reads a lockfile over 1 MB as a blob, and skips one too large to be worth it', async () => {
    const client = octokit({
      'package-lock.json': { content: '', encoding: 'none', sha: 'big', size: 3_000_000 },
      'apps/web/yarn.lock': { content: '', encoding: 'none', sha: 'huge', size: 50_000_000 },
    }, { big: lock });
    const data = await collect(client);
    expect(data).toMatchObject({ lockfiles: ['package-lock.json'], total: 2 });
    expect(client.git.getBlob).toHaveBeenCalledTimes(1);
  });

  it('counts a pinned requirements file as a lockfile, a loose one not, and a Python package once however it is spelled', async () => {
    const uvLock = '[[package]]\nname = "typing-extensions"\nversion = "4.12.2"\n';
    const pinned = 'typing_extensions==4.12.2\nflask==3.0.3\n';
    const data = await collect(octokit({
      'uv.lock': { content: b64(uvLock), size: uvLock.length },
      'requirements.txt': { content: b64(pinned), size: pinned.length },
      'requirements-dev.txt': { content: b64('pytest>=8\n'), size: 10 },
    }));

    expect(data.lockfiles).toEqual(['uv.lock', 'requirements.txt']);
    expect(data.items).toEqual([['pypi', 'typing-extensions', '4.12.2'], ['pypi', 'flask', '3.0.3']]);
  });

  it('keeps the tree of the lockfiles: what each package requires, what the project asks for and what each of those brings', async () => {
    const npmLock = JSON.stringify({ lockfileVersion: 3, packages: {
      '': { dependencies: { express: '^4.0.0', ms: '^2.0.0' } },
      'node_modules/express': { version: '4.18.2', dependencies: { debug: '4.3.4', 'body-parser': '1.20.1' } },
      'node_modules/body-parser': { version: '1.20.1' },
      'node_modules/debug': { version: '4.3.4', dependencies: { ms: '2.1.3' } },
      'node_modules/ms': { version: '2.1.3' },
    } });
    // poetry.lock does not say what the project asks for: pyproject.toml does.
    const poetryLock = '[[package]]\nname = "httpx"\nversion = "0.27.2"\n\n[package.dependencies]\nanyio = "*"\n\n[[package]]\nname = "anyio"\nversion = "4.6.0"\n';
    const pyproject = '[project]\nname = "api"\ndependencies = ["HTTPX>=0.27"]\n';
    const data: any = await collect(octokit({
      'package-lock.json': { content: b64(npmLock), size: npmLock.length },
      'poetry.lock': { content: b64(poetryLock), size: poetryLock.length },
      'pyproject.toml': { content: b64(pyproject), size: pyproject.length },
    }));

    expect(data.items).toEqual([
      ['npm', 'body-parser', '1.20.1'], ['npm', 'debug', '4.3.4'], ['npm', 'express', '4.18.2'], ['npm', 'ms', '2.1.3'],
      ['pypi', 'anyio', '4.6.0'], ['pypi', 'httpx', '0.27.2'],
    ]);
    expect(data.graph).toEqual({
      ecosystems: ['npm', 'pypi'],
      roots: [2, 3, 5],
      requires: [[], [3], [1, 0], [], [], [4]],
      // ms stays without express (the project asks for it too), and leaves nothing behind when removed.
      impact: [['npm', 'express', 4, 3], ['pypi', 'httpx', 2, 2], ['npm', 'ms', 1, 0]],
    });
  });

  it('asks the manifests a lockfile stands for what the project asks for, each lockfile its own', async () => {
    const file = (text: string) => ({ content: b64(text), size: text.length });
    const data: any = await collect(octokit({
      // The lockfile of the root says what its project asks for; the one of the site does not, and its package.json does.
      'package.json': file(JSON.stringify({ dependencies: { minimist: '^1.2.0', debug: '^2.0.0' } })),
      'package-lock.json': file(JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: { minimist: '^1.2.0' } }, 'node_modules/minimist': { version: '1.2.8' } } })),
      'website/package.json': file(JSON.stringify({ dependencies: { send: '0.18.0', debug: '^4.3.0' } })),
      'website/yarn.lock': file('"debug@^4.3.0":\n  version "4.4.3"\n\ndebug@2.6.9:\n  version "2.6.9"\n\nsend@0.18.0:\n  version "0.18.0"\n  dependencies:\n    debug "2.6.9"\n'),
    }));

    expect(data.items.map((row: string[]) => row.slice(1).join('@'))).toEqual(['minimist@1.2.8', 'debug@2.6.9', 'debug@4.4.3', 'send@0.18.0']);
    // debug 2.6.9 is send's: the site asks for ^4.3.0, and what the root declares is not the site's business.
    expect(data.graph.roots).toEqual([0, 2, 3]);
    expect(data.graph.impact).toEqual([['npm', 'send', 2, 2], ['npm', 'debug', 1, 1], ['npm', 'minimist', 1, 1]]);
  });

  it('does not take a list of pins written out of the lockfile next to it for what the project asks for', async () => {
    const file = (text: string) => ({ content: b64(text), size: text.length });
    const data: any = await collect(octokit({
      'pyproject.toml': file('[project]\nname = "api"\ndependencies = ["httpx>=0.27"]\n'),
      'poetry.lock': file('[[package]]\nname = "httpx"\nversion = "0.27.2"\n\n[package.dependencies]\nanyio = "*"\n\n[[package]]\nname = "anyio"\nversion = "4.6.0"\n'),
      'requirements.txt': file('anyio==4.6.0 ; python_version >= "3.12"\nhttpx==0.27.2 ; python_version >= "3.12"\n'),
    }));

    expect(data.lockfiles).toEqual(['poetry.lock', 'requirements.txt']);
    expect(data.graph).toMatchObject({ roots: [1], impact: [['pypi', 'httpx', 2, 2]] });
  });

  it('reports a repo without lockfiles as having none', async () => {
    expect(await collect(octokit({ 'README.md': { content: b64('hi'), size: 2 } }))).toEqual({
      lockfiles: [], total: 0, ecosystems: {}, truncated: false, items: [], graph: null,
    });
  });

  it('keeps at most 5000 packages and says the list was cut', async () => {
    const many = JSON.stringify({ packages: Object.fromEntries(Array.from({ length: 5200 }, (_, i) => [`node_modules/p${i}`, { version: '1.0.0' }])) });
    const data = await collect(octokit({ 'package-lock.json': { content: b64(many), size: many.length } })) as any;
    expect(data.total).toBe(5200);
    expect(data.truncated).toBe(true);
    expect(data.items).toHaveLength(5000);
  });

  it('keeps what each dependency brings of a tree past the limit, and not a tree cut short to simulate on', async () => {
    const packages: Record<string, any> = {
      '': { dependencies: { aaa: '*', 'zzz-root': '*' } },
      'node_modules/aaa': { version: '1.0.0', dependencies: { 'bbb-shared': '*' } },
      'node_modules/bbb-shared': { version: '1.0.0' },
      // Past the cut, and it requires a package before it: a tree without it would say bbb-shared leaves with aaa.
      'node_modules/zzz-root': { version: '1.0.0', dependencies: { 'bbb-shared': '*' } },
    };
    for (let i = 0; i < 5000; i++) packages[`node_modules/c${String(i).padStart(4, '0')}`] = { version: '1.0.0' };
    const many = JSON.stringify({ lockfileVersion: 3, packages });
    const data = await collect(octokit({ 'package-lock.json': { content: b64(many), size: many.length } })) as any;

    expect(data.truncated).toBe(true);
    expect(data.graph).toEqual({ ecosystems: ['npm'], impact: [['npm', 'aaa', 2, 1], ['npm', 'zzz-root', 2, 1]] });
  });
});
