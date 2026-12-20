import { describe, expect, it, vi } from 'vitest';
import { findLockfiles, parseLockfile } from '@back/lib/signals/lockfiles';
import { collectLockfile } from '@back/lib/signals/lockfile';
import { createSignalContext } from '@back/lib/signals';

const rows = (path: string, text: string) => parseLockfile(path, text).map((pkg) => `${pkg.ecosystem}:${pkg.name}@${pkg.version}`);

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

  it('reports a repo without lockfiles as having none', async () => {
    expect(await collect(octokit({ 'README.md': { content: b64('hi'), size: 2 } }))).toEqual({
      lockfiles: [], total: 0, ecosystems: {}, truncated: false, items: [],
    });
  });

  it('keeps at most 5000 packages and says the list was cut', async () => {
    const many = JSON.stringify({ packages: Object.fromEntries(Array.from({ length: 5200 }, (_, i) => [`node_modules/p${i}`, { version: '1.0.0' }])) });
    const data = await collect(octokit({ 'package-lock.json': { content: b64(many), size: many.length } })) as any;
    expect(data.total).toBe(5200);
    expect(data.truncated).toBe(true);
    expect(data.items).toHaveLength(5000);
  });
});
