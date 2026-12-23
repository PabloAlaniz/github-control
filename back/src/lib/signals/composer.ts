/**
 * What composer.lock says of the packages a composer.json declares: the
 * namespaces each one is used by, and whether it may be used without any of
 * them being named. Pure.
 */
import { canonicalName, type Dependency } from './manifests';

const parse = (text: string | null): any => { try { return JSON.parse(text ?? ''); } catch { return null; } };

/** The namespaces an `autoload` section maps to folders, lowercase and without the last `\`. PHP ignores their case. */
function namespacesOf(autoload: any): string[] {
  return ['psr-4', 'psr-0'].flatMap((standard) => Object.keys(autoload?.[standard] ?? {}))
    .map((prefix) => prefix.replace(/\\+$/, '').toLowerCase())
    // `Legacy_` is the start of a class name, not a namespace.
    .filter((namespace) => /^[a-z_]\w*(\\[a-z_]\w*)*$/.test(namespace) && !namespace.endsWith('_'));
}

const isWithin = (namespace: string, other: string) => namespace === other || namespace.startsWith(`${other}\\`);

/**
 * Whether a package may do its work without the code naming it: a Composer
 * plugin, one Laravel loads by itself, or one with functions or classes
 * outside the namespaces it declares.
 */
const worksUnnamed = (entry: any): boolean => entry.type === 'composer-plugin'
  || [entry.extra?.laravel?.providers, entry.autoload?.files, entry.autoload?.classmap].some((list) => Array.isArray(list) && list.length > 0);

/** The dependencies of a composer.json with `modules` and `implicit` filled in where its lockfile gives them away. */
export function describeComposer(dependencies: Dependency[], manifest: string, lockfile: string | null): Dependency[] {
  const lock = parse(lockfile);
  const entries = [lock?.packages, lock?.['packages-dev']]
    .flatMap((list): any[] => (Array.isArray(list) ? list : [])).filter((entry) => typeof entry?.name === 'string');
  if (entries.length === 0) return dependencies;

  const name = (written: string) => canonicalName('composer', written);
  const byName = new Map(entries.map((entry) => [name(entry.name), entry]));
  // What a package suggests is what it uses when it finds it installed: Laravel sends mail with one, and queries with another.
  const suggested = new Set(entries.flatMap((entry) => Object.keys(entry.suggest ?? {})).map(name));
  const project = parse(manifest);
  const own = [...namespacesOf(project?.autoload), ...namespacesOf(project?.['autoload-dev'])];

  return dependencies.map((dependency) => {
    const entry = byName.get(dependency.name);
    if (!entry) return dependency;
    // Some tools are published as the application they are, `App\` included.
    const namespaces = [...new Set(namespacesOf(entry.autoload))].filter((namespace) => !own.some((mine) => isWithin(namespace, mine)));
    // What is under another one is already counted there.
    const modules = namespaces.filter((namespace) => !namespaces.some((other) => other !== namespace && isWithin(namespace, other)));
    return {
      ...dependency,
      ...(modules.length > 0 ? { modules } : {}),
      ...(suggested.has(dependency.name) || worksUnnamed(entry) ? { implicit: true } : {}),
    };
  });
}
