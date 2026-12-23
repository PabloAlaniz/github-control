/**
 * Lockfile parsers. Pure functions: text → every package the lockfile pins,
 * direct and transitive, at its resolved version, with what each one requires
 * and which ones the project asks for itself, where the format says.
 */
import { parse as parseYaml } from 'yaml';
import { canonicalName, directRequirements, isComposerPackage, readRequirements, type Dependency, type Requirement } from './manifests';

/** A package of the same lockfile another one requires, as `[name, version]`. */
export type LockedRef = [name: string, version: string];

export interface LockedPackage {
  ecosystem: Dependency['ecosystem'];
  name: string;
  version: string;
  /** The packages it requires, as resolved in its lockfile. Absent when the format does not record them (`go.sum`). */
  requires?: LockedRef[];
  /**
   * Whether the project, or a workspace of it, asks for it itself. Absent
   * when the lockfile does not say (`poetry.lock`): then the manifests do.
   */
  direct?: boolean;
  /**
   * The ranges this version was resolved for, in a lockfile that keeps them
   * and does not say what the project asks for (a classic `yarn.lock`): the
   * version the project asks for is the one resolved for the range it declares.
   */
  ranges?: string[];
}

/**
 * What makes a pinned package one and the same across the lockfiles of a repo.
 * A Python package is the same however a file spells it: `typing_extensions`, `typing-extensions`.
 */
export const lockedKey = (pkg: { ecosystem: string; name: string; version: string }) =>
  `${pkg.ecosystem}\n${canonicalName(pkg.ecosystem, pkg.name)}\n${pkg.version}`;

type Parser = (text: string) => LockedPackage[];

/** A package as a parser found it: `requires` and `direct` only when the lockfile says. */
interface Found { name: string; version: string; requires?: LockedRef[]; direct?: boolean; ranges?: string[] }

/**
 * One entry per (name, version), sorted, so a lockfile always yields the same
 * list. A package found more than once (installed in two places, listed per
 * platform) requires what any of its entries does. `known` tells whether the
 * lockfile says what the project asks for: then every package is direct or not.
 */
function unique(ecosystem: LockedPackage['ecosystem'], found: (Found | LockedRef)[], known = false): LockedPackage[] {
  // NuGet names are the same whatever their case: the first spelling found is kept.
  const keyOf = (name: string, version: string) => `${ecosystem === 'nuget' ? name.toLowerCase() : name}\n${version}`;
  const seen = new Map<string, LockedPackage>();
  for (const item of found) {
    const { name, version, requires, direct, ranges }: Found = Array.isArray(item) ? { name: item[0], version: item[1] } : item;
    if (!name || !version) continue;
    const pkg = seen.get(keyOf(name, version)) ?? { ecosystem, name, version };
    if (requires) pkg.requires = [...(pkg.requires ?? []), ...requires];
    if (known || direct !== undefined) pkg.direct = pkg.direct === true || direct === true;
    if (ranges) pkg.ranges = [...new Set([...(pkg.ranges ?? []), ...ranges])];
    seen.set(keyOf(name, version), pkg);
  }
  const packages = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  for (const pkg of packages) {
    // Only what the lockfile pins, once each, named as its own entry names it.
    if (pkg.requires) {
      pkg.requires = [...new Map(pkg.requires
        .map(([name, version]) => seen.get(keyOf(name, version)))
        .filter((target): target is LockedPackage => target !== undefined)
        .map((target): [string, LockedRef] => [keyOf(target.name, target.version), [target.name, target.version]])).values()];
    }
  }
  return packages;
}

/** package-lock.json and npm-shrinkwrap.json, lockfile versions 1 to 3. */
function parsePackageLock(text: string): LockedPackage[] {
  const lock = JSON.parse(text);
  const packages: Record<string, any> = lock.packages ?? {};
  const found: Found[] = [];
  const isNumbered = (version: unknown) => /^\d/.test(String(version ?? ''));

  // v2 and v3: a flat map of install paths.
  const nameOf = (path: string) => packages[path].name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
  /** The install path a name resolves to from another one, the way Node looks it up: nearest `node_modules` first. */
  const resolve = (from: string, name: string): string | null => {
    for (let base = from; ;) {
      const candidate = `${base ? `${base}/` : ''}node_modules/${name}`;
      if (packages[candidate]) return candidate;
      if (!base) return null;
      const at = base.lastIndexOf('node_modules/');
      base = at <= 0 ? '' : base.slice(0, at - 1);
    }
  };
  const refs = (path: string, fields: string[]): LockedRef[] => fields
    .flatMap((field) => Object.keys(packages[path]?.[field] ?? {}))
    .map((name) => resolve(path, name))
    // A link is a workspace of the project, not a package.
    .filter((target): target is string => target !== null && !packages[target].link && isNumbered(packages[target].version))
    .map((target) => [nameOf(target), String(packages[target].version)]);

  const direct = new Set<string>();
  for (const [path, entry] of Object.entries(packages)) {
    if (entry?.link) continue;
    if (!path.includes('node_modules/')) {
      // The root project and its workspaces: what they ask for is what the project asks for.
      for (const ref of refs(path, ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'])) direct.add(ref.join('\n'));
      continue;
    }
    if (!isNumbered(entry?.version)) continue;
    found.push({ name: nameOf(path), version: String(entry.version), requires: refs(path, ['dependencies', 'optionalDependencies', 'peerDependencies']) });
  }
  if (found.length > 0) return unique('npm', found.map((pkg) => ({ ...pkg, direct: direct.has(`${pkg.name}\n${pkg.version}`) })), true);

  // v1: a tree, where a package requires what is nested under it or under one of its parents. It does not say what the
  // project asks for, but that is installed at the top: a version that is only nested is not the project's.
  const top = new Set<string>();
  const walk = (dependencies: Record<string, any> | undefined, scopes: Record<string, any>[]) => {
    for (const [name, entry] of Object.entries(dependencies ?? {})) {
      const inner = [entry?.dependencies ?? {}, ...scopes];
      const requires = Object.keys(entry?.requires ?? {})
        .map((required): LockedRef => [required, String(inner.find((scope) => scope[required])?.[required]?.version ?? '')])
        .filter(([, version]) => isNumbered(version));
      if (isNumbered(entry?.version)) {
        found.push({ name, version: String(entry.version), requires });
        if (scopes.length === 1) top.add(`${name}\n${entry.version}`);
      }
      walk(entry?.dependencies, inner);
    }
  };
  walk(lock.dependencies, [lock.dependencies ?? {}]);
  return unique('npm', found).map((pkg) => (top.has(`${pkg.name}\n${pkg.version}`) ? pkg : { ...pkg, direct: false }));
}

/** pnpm-lock.yaml: package keys are `/name/1.2.3` (v5), `/name@1.2.3` (v6) or `name@1.2.3` (v9), with an optional `(peer)` suffix. */
function parsePnpmLock(text: string): LockedPackage[] {
  const lock = parseYaml(text);
  const found: Found[] = [];
  /** `name@version` (v6+), where the name may be scoped; otherwise `name/version` (v5), with an optional `_peer` suffix. */
  const keyOf = (raw: string): LockedRef | null => {
    const key = raw.replace(/^\//, '').replace(/\(.*$/, '');
    const match = /^((?:@[^/]+\/)?[^/@]+)@(.+)$/.exec(key) ?? /^((?:@[^/]+\/)?[^/]+)\/([^_]+)/.exec(key);
    return match && /^\d/.test(match[2]) ? [match[1], match[2]] : null;
  };
  /** What a dependency resolves to: a version of its own name, or another package under an alias. Workspace links and files are not packages. */
  const refOf = (name: string, value: unknown): LockedRef | null => {
    const raw = String((value && typeof value === 'object' ? (value as any).version : value) ?? '');
    return /^\d/.test(raw) ? [name, raw.replace(/[(_].*$/, '')] : /^(link|file|workspace):/.test(raw) ? null : keyOf(raw);
  };
  const refs = (entry: any, fields: string[]): LockedRef[] => fields
    .flatMap((field) => Object.entries(entry?.[field] ?? {}))
    .map(([name, value]) => refOf(name, value))
    .filter((ref): ref is LockedRef => ref !== null);

  // v9 keeps what each package requires in `snapshots`, older versions in `packages`.
  for (const section of [lock?.packages, lock?.snapshots]) {
    for (const [raw, entry] of Object.entries<any>(section ?? {})) {
      const key = keyOf(raw);
      if (key) found.push({ name: key[0], version: key[1], requires: refs(entry, ['dependencies', 'optionalDependencies']) });
    }
  }
  // What the project asks for: one importer per workspace, or the lockfile itself when it has no workspaces.
  const importers = [...Object.values<any>(lock?.importers ?? {}), lock];
  const direct = new Set(importers.flatMap((importer) => refs(importer, ['dependencies', 'devDependencies', 'optionalDependencies'])).map((ref) => ref.join('\n')));
  const known = importers.some((importer) => importer?.dependencies || importer?.devDependencies || importer?.optionalDependencies);
  return unique('npm', found.map((pkg) => (known ? { ...pkg, direct: direct.has(`${pkg.name}\n${pkg.version}`) } : pkg)));
}

/** yarn.lock, classic (v1) and berry: a block per package, headed by its specifiers. */
function parseYarnLock(text: string): LockedPackage[] {
  interface Block { specs: string[]; version: string; requires: string[] }
  const blocks: Block[] = [];
  let block: Block | null = null;
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    if (line && !/^\s/.test(line) && !line.startsWith('#')) {
      // `"@scope/pkg@^1.0.0", "@scope/pkg@^1.1.0":` or `"pkg@npm:^1.0.0, pkg@npm:^1.1.0":`
      block = { specs: line.replace(/:$/, '').split(',').map((spec) => spec.trim().replace(/^"|"$/g, '')), version: '', requires: [] };
      blocks.push(block);
      section = '';
      continue;
    }
    if (!block) continue;
    const version = /^\s+version:?\s+"?([^"\s]+)"?/.exec(line);
    if (version && !block.version) block.version = version[1];
    const key = /^ {2}(\w+):?\s*$/.exec(line);
    if (key) section = key[1];
    else if (/^ {2}\S/.test(line)) section = '';
    // `    debug "^4.1.0"` (classic) or `    debug: "npm:^4.1.0"` (berry)
    const required = /^ {4}"?([^"\s:]+|@[^"\s]+?)"?:?\s+"?([^"]+?)"?\s*$/.exec(line);
    if (required && (section === 'dependencies' || section === 'optionalDependencies')) block.requires.push(`${required[1]}@${required[2]}`);
  }

  // The name ends at the first `@` past a scope: the range can hold more (`typescript@patch:typescript@npm%3A^5.4.0#…`, berry's own patch of a package).
  const nameOf = (spec: string) => (spec.indexOf('@', 1) > 0 ? spec.slice(0, spec.indexOf('@', 1)) : null);
  const rangeOf = (spec: string) => spec.slice(spec.indexOf('@', 1) + 1);
  /** The package a block pins: under an alias (`mine@npm:left-pad@^1.3.0`), the one the alias stands for. */
  const packageOf = (candidate: Block) => {
    const asked = nameOf(candidate.specs[0]);
    const range = asked ? rangeOf(candidate.specs[0]) : '';
    return (range.startsWith('npm:') ? nameOf(range.slice('npm:'.length)) : null) ?? asked;
  };
  // The project's own: its workspaces, and the folders it links (`portal:`, `link:`), which berry gives a version that is none.
  const isOwn = (candidate: Block) => candidate.version === '0.0.0-use.local' || candidate.specs.some((spec) => spec.includes('@workspace:'));
  const isPackage = (candidate: Block) => /^\d/.test(candidate.version) && candidate.specs[0] !== '__metadata' && !isOwn(candidate) && packageOf(candidate) !== null;
  const bySpec = new Map<string, Block>();
  const byName = new Map<string, Block[]>();
  for (const candidate of blocks) {
    if (!isPackage(candidate)) continue;
    for (const spec of candidate.specs) bySpec.set(spec, candidate);
    for (const name of new Set(candidate.specs.map(nameOf))) if (name) byName.set(name, [...(byName.get(name) ?? []), candidate]);
  }
  const refs = (from: Block): LockedRef[] => from.requires
    // Berry writes `pkg@npm:^1.0.0` in the header, and at times only the range in what requires it. A range no header
    // has is one the project overrides (`resolutions`): it gets whichever version of the name is pinned.
    .flatMap((spec) => {
      const target = bySpec.get(spec) ?? bySpec.get(spec.replace(/@(?!.*@)/, '@npm:'));
      return target ? [target] : byName.get(nameOf(spec) ?? '') ?? [];
    })
    .map((target) => [packageOf(target)!, target.version]);

  // Berry lists the project and its workspaces as blocks of their own. Classic does not say what the project asks
  // for, but keeps the ranges each version was resolved for, to match with the ones the manifests declare.
  const own = blocks.filter(isOwn);
  const direct = new Set(own.flatMap(refs).map((ref) => ref.join('\n')));
  return unique('npm', blocks.filter(isPackage).map((candidate) => {
    const name = packageOf(candidate)!;
    return {
      name, version: candidate.version, requires: refs(candidate),
      ...(own.length > 0 ? { direct: direct.has(`${name}\n${candidate.version}`) } : { ranges: candidate.specs.map(rangeOf) }),
    };
  }));
}

/** The text between the brackets of `key = [ … ]` in a TOML table, nested brackets and strings honoured. */
function tomlArrayBody(table: string, key: string): string {
  // The key is taken as written, whatever characters it has.
  const start = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*\\[`, 'm').exec(table);
  if (!start) return '';
  let depth = 1;
  let quote = '';
  const from = start.index + start[0].length;
  for (let i = from; i < table.length; i++) {
    const ch = table[i];
    if (quote) { if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) return table.slice(from, i);
  }
  return table.slice(from);
}

/**
 * Cargo.lock, poetry.lock and uv.lock: `[[package]]` tables with a name and a
 * version. Each says what a package requires in its own way, by name and at
 * times by version; Cargo and uv also list the project itself, which tells
 * what it asks for.
 */
function parseTomlPackages(ecosystem: LockedPackage['ecosystem'], flavor: 'cargo' | 'poetry' | 'uv'): Parser {
  const normal = (name: string) => (ecosystem === 'pypi' ? name.toLowerCase().replace(/[-_.]+/g, '-') : name);
  return (text) => {
    type Want = [name: string, version: string | null, extras?: string[]];
    interface Block { name: string; version: string; wants: Want[]; project: boolean; extras?: Map<string, Want[]> }
    const blocks: Block[] = [];
    const quoted = (list: string) => [...list.matchAll(/"([^"]+)"/g)].map((match) => normal(match[1]));
    const inline = (source: string): Want[] => [...source.matchAll(/\{[^}]*\}/g)].map((entry): Want => [
      /\bname\s*=\s*"([^"]+)"/.exec(entry[0])?.[1] ?? '',
      /\bversion\s*=\s*"([^"]+)"/.exec(entry[0])?.[1] ?? null,
      quoted(/\bextra\s*=\s*\[([^\]]*)\]/.exec(entry[0])?.[1] ?? ''),
    ]);
    const [preamble, ...packages] = text.split(/^\[\[package\]\]\s*$/m);
    for (const block of packages) {
      // Only the table's own keys: stop at the next table of any kind.
      const [own, ...tables] = block.split(/^\[/m);
      const name = /^name\s*=\s*"([^"]+)"/m.exec(own)?.[1];
      const version = /^version\s*=\s*"([^"]+)"/m.exec(own)?.[1];
      const project = flavor === 'cargo' ? !/^source\s*=/m.test(own) : flavor === 'uv' && /^source\s*=\s*\{\s*(virtual|editable)\s*=/m.test(own);
      // A project whose version is worked out when it is built is listed without one.
      if (!name || (!version && !project)) continue;
      const table = (title: string) => tables.find((candidate) => candidate.startsWith(`${title}]`)) ?? '';
      let wants: Want[] = [];
      let extras: Block['extras'];
      if (flavor === 'cargo') {
        // `"name"`, `"name 1.2.3"` when several versions are pinned, `"name 1.2.3 (registry+…)"`.
        wants = [...tomlArrayBody(own, 'dependencies').matchAll(/"([^"\s]+)(?:\s+([^"\s]+))?[^"]*"/g)].map((match) => [match[1], match[2] ?? null]);
      } else if (flavor === 'uv') {
        wants = inline(tomlArrayBody(own, 'dependencies'));
        const optional = table('package.optional-dependencies');
        // What the project asks for only in a group or an extra is asked for all the same.
        if (project) wants.push(...inline(table('package.dev-dependencies')), ...inline(optional));
        // What a package requires only under an extra (`h2` under `http2`), for when something asks for it with that extra.
        else extras = new Map([...optional.matchAll(/^("?)([\w.-]+)\1\s*=\s*\[/gm)].map((match) => [normal(match[2]), inline(tomlArrayBody(optional.slice(match.index), `${match[1]}${match[2]}${match[1]}`))]));
      } else {
        // `[package.dependencies]`: `name = ">=1.0"`, `name = { version = "…" }`; older lockfiles give the second a table of its own.
        wants = [
          ...[...table('package.dependencies').matchAll(/^"?([A-Za-z0-9][A-Za-z0-9._-]*)"?\s*=/gm)].map((match) => match[1]),
          ...tables.map((candidate) => /^package\.dependencies\."?([A-Za-z0-9][A-Za-z0-9._-]*)"?\]/.exec(candidate)?.[1] ?? ''),
        ].map((wanted): Want => [wanted, null]);
      }
      blocks.push({ name, version: version ?? '', wants: wants.filter(([wanted]) => wanted), project, ...(extras ? { extras } : {}) });
    }
    if (flavor === 'uv') {
      // A workspace with no project at its root keeps what the root asks for ahead of the packages.
      const groups = preamble.split(/^\[/m).filter((candidate) => candidate.startsWith('manifest.dependency-groups]'));
      if (groups.length > 0) blocks.push({ name: '', version: '', wants: groups.flatMap(inline).filter(([wanted]) => wanted), project: true });
      // A package requires what one of its extras adds once anything in the lockfile asks for it with that extra.
      const active = new Map<string, Set<string>>();
      const note = (wants: Want[]) => {
        for (const [wanted, , asked] of wants) for (const extra of asked ?? []) active.set(normal(wanted), (active.get(normal(wanted)) ?? new Set()).add(extra));
      };
      for (const block of blocks) { note(block.wants); for (const wants of block.extras?.values() ?? []) note(wants); }
      for (const block of blocks) for (const extra of active.get(normal(block.name)) ?? []) block.wants.push(...(block.extras?.get(extra) ?? []));
    }

    const versions = new Map<string, Block[]>();
    for (const block of blocks) versions.set(normal(block.name), [...(versions.get(normal(block.name)) ?? []), block]);
    // A requirement with no version is any version of that name the lockfile pins: nearly always the one.
    const refs = (block: Block): LockedRef[] => block.wants.flatMap(([wanted, version]) => (versions.get(normal(wanted)) ?? [])
      .filter((target) => version === null || target.version === version)
      .map((target): LockedRef => [target.name, target.version]));
    const projects = blocks.filter((block) => block.project);
    const direct = new Set(projects.flatMap(refs).map((ref) => ref.join('\n')));
    // The project and its workspace members are listed too: what they ask for is direct, and they are not dependencies.
    return unique(ecosystem, blocks.filter((block) => !block.project).map((block) => ({
      name: block.name, version: block.version, requires: refs(block),
      ...(flavor !== 'poetry' && projects.length > 0 ? { direct: direct.has(`${block.name}\n${block.version}`) } : {}),
    })));
  };
}

/** go.sum: `module version hash` and `module version/go.mod hash` lines. It does not record what requires what. */
function parseGoSum(text: string): LockedPackage[] {
  const pairs: LockedRef[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [module, version] = line.trim().split(/\s+/);
    if (module && version) pairs.push([module, version.replace(/\/go\.mod$/, '')]);
  }
  return unique('go', pairs);
}

/**
 * Gemfile.lock: the `specs:` of its GEM, GIT and PATH sections at four spaces,
 * their requirements at six, and what the Gemfile asks for under DEPENDENCIES.
 * A PATH gem is the project's own (the gem the repo publishes, an engine in a
 * folder): what it requires is asked for by the project, and it is not listed.
 */
function parseGemfileLock(text: string): LockedPackage[] {
  // "1.15.5-x86_64-linux": the platform is not part of the version, which is written without a `-` of its own.
  const withoutPlatform = (version: string) => version.replace(/-.*$/, '');
  const specs: { name: string; version: string; wants: string[]; own: boolean }[] = [];
  const asked = new Set<string>();
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) { section = line.trim(); continue; }
    const spec = /^ {4}(\S+) \(([^)]+)\)$/.exec(line);
    if (spec) specs.push({ name: spec[1], version: withoutPlatform(spec[2]), wants: [], own: section === 'PATH' });
    const wanted = /^ {6}(\S+)/.exec(line);
    if (wanted && specs.length > 0) specs[specs.length - 1].wants.push(wanted[1]);
    const dependency = section === 'DEPENDENCIES' ? /^ {2}([^\s!]+)/.exec(line) : null;
    if (dependency) asked.add(dependency[1]);
  }
  for (const spec of specs) if (spec.own) for (const name of spec.wants) asked.add(name);
  // Bundler pins one version of each gem.
  const pinned = specs.filter((spec) => !spec.own);
  const versionOf = new Map(pinned.map((spec) => [spec.name, spec.version]));
  return unique('rubygems', pinned.map((spec) => ({
    name: spec.name, version: spec.version, direct: asked.has(spec.name),
    requires: spec.wants.filter((name) => versionOf.has(name)).map((name): LockedRef => [name, versionOf.get(name)!]),
  })), true);
}

/**
 * composer.lock: `packages` and `packages-dev`, each with what it requires. A
 * package may stand for others: `replace` names the ones it contains (a
 * framework, its components) and `provide` the interfaces it implements. It
 * does not say what the project asks for, except through a package taken from
 * a folder (a `path` repository): that one is the project's own, so what it
 * requires is asked for, and it is not listed.
 */
function parseComposerLock(text: string): LockedPackage[] {
  const lock = JSON.parse(text);
  const lower = (name: string) => canonicalName('composer', name);
  const names = (list: unknown) => Object.keys(list ?? {}).map(lower);
  const entries = [lock?.packages, lock?.['packages-dev']]
    .flatMap((list): any[] => (Array.isArray(list) ? list : []))
    .filter((entry) => typeof entry?.name === 'string' && typeof entry.version === 'string')
    // A tag may be written `v1.2.3`; the version is `1.2.3`.
    .map((entry) => ({ ...entry, ref: [lower(entry.name), entry.version.replace(/^v(?=\d)/, '')] as LockedRef, own: entry.dist?.type === 'path' }));
  const pinned = entries.filter((entry) => !entry.own);

  const byName = new Map(pinned.map((entry): [string, LockedRef] => [entry.ref[0], entry.ref]));
  const standIns = new Map<string, LockedRef[]>();
  for (const entry of pinned) {
    for (const name of [...names(entry.replace), ...names(entry.provide)]) standIns.set(name, [...(standIns.get(name) ?? []), entry.ref]);
  }
  // The package of that name when there is one. When several provide it, any would do: all of them count as required.
  const refs = (entry: any): LockedRef[] => names(entry.require).filter(isComposerPackage)
    .flatMap((name) => (byName.has(name) ? [byName.get(name)!] : standIns.get(name) ?? []));

  const viaProject = new Set(entries.filter((entry) => entry.own).flatMap(refs).map((ref) => ref.join('\n')));
  return unique('composer', pinned.map((entry) => ({
    name: entry.ref[0], version: entry.ref[1], requires: refs(entry), ...(viaProject.has(entry.ref.join('\n')) ? { direct: true } : {}),
  })));
}

/** gradle.lockfile: `group:artifact:version=configurations`. It does not record what requires what. */
function parseGradleLock(text: string): LockedPackage[] {
  const pairs: LockedRef[] = [];
  for (const line of text.split(/\r?\n/)) {
    const entry = /^([\w.-]+:[\w.-]+):([^=\s]+)=/.exec(line.trim());
    if (entry) pairs.push([entry[1], entry[2]]);
  }
  return unique('maven', pairs);
}

/**
 * packages.lock.json (.NET): per target framework, each package with its
 * resolved version, what it requires and whether the project asks for it.
 * Project references have no version: what they require is asked for too.
 */
function parseNugetLock(text: string): LockedPackage[] {
  const lock = JSON.parse(text);
  const found: Found[] = [];
  for (const framework of Object.values<any>(lock.dependencies ?? {})) {
    const entries = Object.entries<any>(framework ?? {});
    const isPackage = (entry: any) => entry?.type !== 'Project' && typeof entry?.resolved === 'string';
    // Names are compared ignoring case, and written as the entry of the package has them.
    const byName = new Map(entries.filter(([, entry]) => isPackage(entry)).map(([name, entry]) => [name.toLowerCase(), [name, entry.resolved] as LockedRef]));
    const refs = (entry: any) => Object.keys(entry?.dependencies ?? {}).map((name) => byName.get(name.toLowerCase())).filter((ref): ref is LockedRef => ref !== undefined);
    const viaProjects = new Set(entries.filter(([, entry]) => entry?.type === 'Project').flatMap(([, entry]) => refs(entry)).map((ref) => ref.join('\n')));
    for (const [name, entry] of entries) {
      if (isPackage(entry)) found.push({ name, version: entry.resolved, requires: refs(entry), direct: entry.type === 'Direct' || viaProjects.has(`${name}\n${entry.resolved}`) });
    }
  }
  return unique('nuget', found, true);
}

/**
 * A requirements file that pins what it lists: one compiled by pip-compile or
 * uv, or one where every requirement has an exact version (`pip freeze`).
 * Names are written as PyPI normalizes them, so they match the other lockfiles'.
 */
function parseRequirementsLock(text: string): LockedPackage[] {
  const file = readRequirements(text);
  const normal = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-');
  const versionOf = (requirement: Requirement) => /^={2,3}\s*([^\s,*]+)$/.exec(requirement.spec)?.[1] ?? '';
  const pinned = file.requirements.filter(versionOf);
  if (!file.compiled && pinned.length !== file.requirements.length) return [];

  // The `# via` annotations say who requires each package: read the other way round, what each one requires.
  const annotated = pinned.some((requirement) => requirement.via.length > 0);
  const direct = new Set(directRequirements(file).map((requirement) => normal(requirement.name)));
  const requiredBy = new Map<string, LockedRef[]>();
  for (const requirement of pinned) {
    for (const parent of requirement.via) requiredBy.set(normal(parent), [...(requiredBy.get(normal(parent)) ?? []), [normal(requirement.name), versionOf(requirement)]]);
  }
  return unique('pypi', pinned.map((requirement) => ({
    name: normal(requirement.name), version: versionOf(requirement),
    ...(annotated ? { requires: requiredBy.get(normal(requirement.name)) ?? [], direct: direct.has(normal(requirement.name)) } : {}),
  })));
}

const PARSERS: [RegExp, Parser][] = [
  [/^(package-lock|npm-shrinkwrap)\.json$/, parsePackageLock],
  [/^pnpm-lock\.yaml$/, parsePnpmLock],
  [/^yarn\.lock$/, parseYarnLock],
  [/^Cargo\.lock$/, parseTomlPackages('cargo', 'cargo')],
  [/^poetry\.lock$/, parseTomlPackages('pypi', 'poetry')],
  [/^uv\.lock$/, parseTomlPackages('pypi', 'uv')],
  [/^go\.sum$/, parseGoSum],
  [/^Gemfile\.lock$/, parseGemfileLock],
  [/^composer\.lock$/, parseComposerLock],
  [/^gradle\.lockfile$/, parseGradleLock],
  [/^packages\.lock\.json$/, parseNugetLock],
];

const EXCLUDED_DIR = /(^|\/)(node_modules|vendor|dist|build|target|\.venv|venv|__pycache__|\.git|fixtures|testdata|examples?)(\/|$)/i;
/** `requirements.txt`, `requirements-dev.txt`, `requirements/base.txt`: lockfiles only when they pin what they list. */
const REQUIREMENTS = /(^|\/)(requirements[\w.-]*|requirements\/[\w.-]+)\.txt$/i;
/** A requirements file: a lockfile only when it pins what it lists. */
export const isRequirementsFile = (path: string) => REQUIREMENTS.test(path);
const parserFor = (path: string) => PARSERS.find(([pattern]) => pattern.test(path.split('/').pop() ?? ''))?.[1]
  ?? (REQUIREMENTS.test(path) ? parseRequirementsLock : null);

/**
 * Supported lockfiles within a tree, shallowest first, up to `limit`.
 * Requirements files come after the others: most of them pin nothing, and
 * they must not take the place of a real lockfile.
 */
export function findLockfiles(paths: string[], limit = 6, maxDepth = 4): string[] {
  const depth = (path: string) => path.split('/').length;
  const last = (path: string) => (REQUIREMENTS.test(path) ? 1 : 0);
  return paths
    .filter((path) => parserFor(path) && !EXCLUDED_DIR.test(path) && depth(path) <= maxDepth)
    .sort((a, b) => last(a) - last(b) || depth(a) - depth(b) || a.localeCompare(b))
    .slice(0, limit);
}

/** The packages a lockfile pins. A file that does not parse yields none: a broken lockfile is not the sync's problem. */
export function parseLockfile(path: string, text: string): LockedPackage[] {
  const parser = parserFor(path);
  if (!parser) return [];
  try {
    return parser(text);
  } catch {
    return [];
  }
}
