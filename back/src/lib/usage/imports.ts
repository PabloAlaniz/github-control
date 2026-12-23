/**
 * Reads which modules a source file imports, to tell how much a repo really
 * uses each of its dependencies.
 *
 * It reads text, not syntax: an import inside a string or a block comment
 * counts, and one built at run time (`require(name)`) does not. Good enough
 * to tell a package used in two files from one used in two hundred. Pure:
 * no I/O, same result on Node and on Workers.
 */

/** How a file's imports are read. */
export type ImportReader = 'js' | 'py' | 'php';

/** Every reader there is. Stored with what a repo imports, so one read before a reader existed is read again. */
export const IMPORT_READERS: ImportReader[] = ['js', 'py', 'php'];

/** One module a file imports, and in how many statements. */
export type ModuleImports = [module: string, sites: number];

const JS_LANGUAGES = new Set(['JavaScript', 'TypeScript', 'Vue', 'Svelte', 'Astro']);

/** The reader for a language of the line counter, or null when its imports are not read. */
export function importReaderOf(language: string): ImportReader | null {
  if (JS_LANGUAGES.has(language)) return 'js';
  if (language === 'PHP') return 'php';
  return language === 'Python' ? 'py' : null;
}

/** Tests and their helpers, by path: what they import says little about what the product needs. */
export function isTestPath(path: string): boolean {
  return /(^|\/)(tests?|testing|__tests__|__mocks__|__fixtures__|fixtures|spec|specs|e2e|cypress|playwright)\//i.test(path)
    || /\.(test|spec|stories)\.[a-z]+$/i.test(path)
    || /(^|\/)(test_[^/]*|[^/]*_test|tests?|conftest)\.py$/i.test(path)
    || /[a-z0-9_]Test\.php$/.test(path)
    || /(^|\/)(setup-?tests?|(jest|vitest)\.setup)\.[a-z]+$/i.test(path);
}

const JS_PATTERNS = [
  // import x from 'pkg' · import type { X } from 'pkg' · export * from 'pkg'
  /\b(?:import|export)\s+(?:type\s+)?[^'"`;()]*?\bfrom\s*['"]([^'"\n]+)['"]/g,
  // import 'pkg'
  /\bimport\s*['"]([^'"\n]+)['"]/g,
  // import('pkg') · require('pkg')
  /\b(?:import|require)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
];

/** The package a specifier belongs to: `@scope/name/sub` → `@scope/name`. Null for paths, aliases and built-ins. */
export function packageOfSpecifier(specifier: string): string | null {
  if (!/^(@[a-z0-9][\w.~-]*\/)?[a-z0-9][\w.~-]*(\/|$)/i.test(specifier)) return null;
  if (specifier.includes(':')) return null;
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function jsImports(text: string): Map<string, number> {
  // Whole-line comments are left out; a commented-out import is not an import.
  const code = text.replace(/^\s*(\/\/|\*).*$/gm, '');
  const found = new Map<string, number>();
  for (const pattern of JS_PATTERNS) {
    for (const match of code.matchAll(pattern)) {
      const name = packageOfSpecifier(match[1]);
      if (name) found.set(name, (found.get(name) ?? 0) + 1);
    }
  }
  return found;
}

/** Segments kept of a dotted Python module: enough to tell `google.cloud.storage` from `google.cloud.bigquery`. */
const PY_DEPTH = 3;

/** Modules whose packages live one level below: what matters is what is imported from them. */
const PY_NAMESPACES = new Set(['google', 'google.cloud', 'azure', 'azure.storage', 'azure.mgmt', 'opentelemetry', 'zope']);

const shorten = (module: string) => module.split('.').slice(0, PY_DEPTH).join('.');

function pyImports(text: string): Map<string, number> {
  const found = new Map<string, number>();
  const add = (module: string) => {
    const name = shorten(module).toLowerCase();
    found.set(name, (found.get(name) ?? 0) + 1);
  };
  for (const line of text.split('\n')) {
    const from = /^\s*from\s+([A-Za-z_][\w.]*)\s+import\s+\(?\s*([A-Za-z_]\w*)?/.exec(line);
    if (from) {
      add(PY_NAMESPACES.has(from[1]) && from[2] ? `${from[1]}.${from[2]}` : from[1]);
      continue;
    }
    const plain = /^\s*import\s+([A-Za-z_][\w.]*(?:\s+as\s+\w+)?(?:\s*,\s*[A-Za-z_][\w.]*(?:\s+as\s+\w+)?)*)\s*(?:#.*)?$/.exec(line);
    if (plain) for (const part of plain[1].split(',')) add(part.trim().split(/\s+/)[0]);
  }
  return found;
}

/** Levels kept of a PHP name: enough to tell the components of a vendor apart (`Symfony\Component\Security\Core`). */
export const PHP_DEPTH = 4;

const PHP_NAME = '[A-Za-z_]\\w*(?:\\\\[A-Za-z_]\\w*)';

function phpImports(text: string): Map<string, number> {
  // Whole-line comments are left out; `#[` opens an attribute.
  const code = text.replace(/^[ \t]*(\/\/|\/?\*|#(?!\[)).*$/gm, '');
  const found = new Map<string, number>();
  const add = (name: string) => {
    const kept = name.split('\\').slice(0, PHP_DEPTH).join('\\').toLowerCase();
    found.set(kept, (found.get(kept) ?? 0) + 1);
  };
  // use A\B; · use A\B as C, D\E; · use function A\b; · use A\{B, C as D};
  const rest = code.replace(/^([ \t]*)use\s+(?:function\s+|const\s+)?([^;()]+);/gm, (_, indent: string, clause: string) => {
    const group = /^([^{]*)\{([^}]*)\}\s*$/.exec(clause);
    const names = (group ? group[2].split(',').map((part) => group[1].trim() + part.trim().replace(/^(function|const)\s+/, '')) : clause.split(','))
      .map((part) => part.trim().split(/\s+/)[0].replace(/^\\/, ''));
    for (const name of names) {
      // One level inside a class is a trait named by its alias; at the top of the file, a class or a namespace.
      if (new RegExp(`^${PHP_NAME}${indent ? '+' : '*'}$`).test(name)) add(name);
    }
    return '';
  });
  // \A\B wherever it is; A\B too in a file without a namespace, where it means the same.
  const absolute = /^[ \t]*namespace\s/m.test(code) ? '\\\\' : '\\\\?';
  for (const [, name] of rest.matchAll(new RegExp(`(?<![\\w\\\\$])${absolute}(${PHP_NAME}+)`, 'g'))) add(name);
  return found;
}

/** Most modules kept per file: a file that imports more is generated, not written. */
const MAX_MODULES = 200;

/** The modules a file imports, most imported first. Relative imports are left out. */
export function extractImports(text: string, reader: ImportReader): ModuleImports[] {
  const found = { js: jsImports, py: pyImports, php: phpImports }[reader](text);
  return [...found.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, MAX_MODULES);
}
