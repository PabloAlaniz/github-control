/**
 * Decides what each file of a repo counts as, after GitHub Linguist: its
 * language by name, then lockfiles, minified bundles and the files a repo
 * marks in `.gitattributes` (`linguist-generated`, `linguist-vendored`,
 * `linguist-documentation`) taken out of "lines of code".
 */
import { isExcludedPath } from '../github/detection';
import { languageOf, type FileKind, type Syntax } from './languages';

/** What a file counts as: its language's kind, or generated / vendored when it is not the repo's own code. */
export type FileClass = FileKind | 'generated' | 'vendored';

export interface ClassifiedFile {
  path: string;
  language: string;
  syntax: Syntax;
  class: FileClass;
}

const LOCKFILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'composer.lock', 'gemfile.lock',
  'poetry.lock', 'pipfile.lock', 'deno.lock', 'bun.lock', 'flake.lock', 'go.sum',
]);

const GENERATED_NAME = /\.min\.(js|css)$|\.(pb|pb\.gw)\.go$|_pb2(_grpc)?\.py$|\.generated\.[a-z]+$|\.g\.dart$|\.freezed\.dart$/;

type LinguistAttribute = 'generated' | 'vendored' | 'documentation';

interface AttributeRule {
  matches: (path: string) => boolean;
  /** true: set; false: unset (`-attr` or `attr=false`). */
  values: Partial<Record<LinguistAttribute, boolean>>;
}

export interface GitAttributes {
  rules: AttributeRule[];
}

export const NO_ATTRIBUTES: GitAttributes = { rules: [] };

/** Reads the linguist attributes of a `.gitattributes` file; other attributes are ignored. */
export function parseGitAttributes(text: string): GitAttributes {
  const rules: AttributeRule[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [pattern, ...attributes] = line.split(/\s+/);
    const values: AttributeRule['values'] = {};
    for (const attribute of attributes) {
      const match = /^(-|!)?linguist-(generated|vendored|documentation)(?:=(true|false))?$/.exec(attribute);
      if (!match) continue;
      values[match[2] as LinguistAttribute] = !match[1] && match[3] !== 'false';
    }
    if (Object.keys(values).length > 0) rules.push({ matches: globMatcher(pattern), values });
  }
  return { rules };
}

/** A gitattributes pattern as a test on repo-relative paths. */
export function globMatcher(pattern: string): (path: string) => boolean {
  let glob = pattern.replace(/\/+$/, '');
  // Without a slash a pattern matches the file name at any depth.
  const anchored = glob.includes('/');
  glob = glob.replace(/^\//, '');

  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') { source += '(?:.*/)?'; i += 2; } else { source += '.*'; i += 1; }
    } else if (ch === '*') source += '[^/]*';
    else if (ch === '?') source += '[^/]';
    else if (ch === '[') {
      const end = glob.indexOf(']', i + 1);
      if (end === -1) source += '\\[';
      else { source += `[${glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`; i = end; }
    } else source += ch.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  const regex = new RegExp(`^${source}$`);
  return anchored
    ? (path) => regex.test(path)
    : (path) => regex.test(path.slice(path.lastIndexOf('/') + 1));
}

function attributeOf(attributes: GitAttributes, path: string, name: LinguistAttribute): boolean | undefined {
  let value: boolean | undefined;
  // The last matching line wins, as in git.
  for (const rule of attributes.rules) {
    if (rule.values[name] !== undefined && rule.matches(path)) value = rule.values[name];
  }
  return value;
}

/** How a file counts, or null when it is not counted at all (unknown type, or under node_modules, dist...). */
export function classifyFile(path: string, attributes: GitAttributes = NO_ATTRIBUTES): ClassifiedFile | null {
  if (isExcludedPath(path)) return null;
  const info = languageOf(path);
  if (!info) return null;

  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  let fileClass: FileClass = info.kind;
  const generated = attributeOf(attributes, path, 'generated');
  const vendored = attributeOf(attributes, path, 'vendored');
  const documentation = attributeOf(attributes, path, 'documentation');

  if (generated ?? (LOCKFILES.has(name) || GENERATED_NAME.test(name))) fileClass = 'generated';
  else if (vendored) fileClass = 'vendored';
  else if (documentation) fileClass = 'docs';

  return { path, language: info.language, syntax: info.syntax, class: fileClass };
}
