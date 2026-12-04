/**
 * The text files the line counter knows: their language, what kind of
 * content they hold and how their comments are written.
 *
 * Kinds follow GitHub Linguist's split: `code` is programming and markup
 * (what "lines of code" means), `data` is configuration and data files
 * (JSON, YAML, CSV...), `docs` is prose. A file with an extension not listed
 * here is not counted at all.
 */

export type FileKind = 'code' | 'data' | 'docs';

/** How comments are written; `plain` files have none. */
export type Syntax = 'c' | 'hash' | 'sql' | 'xml' | 'lua' | 'haskell' | 'plain';

export interface LanguageInfo {
  language: string;
  kind: FileKind;
  syntax: Syntax;
}

export interface CommentSyntax {
  line: string[];
  block: [string, string][];
  /** Quotes that open a string; a string never spans lines unless listed in `multiline`. */
  quotes: string[];
  multiline: string[];
}

export const SYNTAXES: Record<Syntax, CommentSyntax> = {
  c: { line: ['//'], block: [['/*', '*/']], quotes: ['"', "'", '`'], multiline: ['`'] },
  hash: { line: ['#'], block: [], quotes: ['"""', "'''", '"', "'"], multiline: ['"""', "'''"] },
  sql: { line: ['--'], block: [['/*', '*/']], quotes: ["'", '"'], multiline: [] },
  xml: { line: [], block: [['<!--', '-->']], quotes: [], multiline: [] },
  lua: { line: ['--'], block: [['--[[', ']]']], quotes: ['"', "'"], multiline: [] },
  haskell: { line: ['--'], block: [['{-', '-}']], quotes: ['"'], multiline: [] },
  plain: { line: [], block: [], quotes: [], multiline: [] },
};

const code = (language: string, syntax: Syntax): LanguageInfo => ({ language, kind: 'code', syntax });
const data = (language: string, syntax: Syntax = 'plain'): LanguageInfo => ({ language, kind: 'data', syntax });
const docs = (language: string): LanguageInfo => ({ language, kind: 'docs', syntax: 'plain' });

const BY_EXTENSION: Record<string, LanguageInfo> = {
  // JavaScript family
  '.js': code('JavaScript', 'c'), '.mjs': code('JavaScript', 'c'), '.cjs': code('JavaScript', 'c'),
  '.jsx': code('JavaScript', 'c'),
  '.ts': code('TypeScript', 'c'), '.mts': code('TypeScript', 'c'), '.cts': code('TypeScript', 'c'),
  '.tsx': code('TypeScript', 'c'),
  '.vue': code('Vue', 'xml'), '.svelte': code('Svelte', 'xml'), '.astro': code('Astro', 'xml'),
  // C family and other brace languages
  '.c': code('C', 'c'), '.h': code('C', 'c'),
  '.cpp': code('C++', 'c'), '.cc': code('C++', 'c'), '.cxx': code('C++', 'c'), '.hpp': code('C++', 'c'),
  '.cs': code('C#', 'c'), '.java': code('Java', 'c'), '.kt': code('Kotlin', 'c'), '.kts': code('Kotlin', 'c'),
  '.scala': code('Scala', 'c'), '.groovy': code('Groovy', 'c'), '.gradle': code('Groovy', 'c'),
  '.swift': code('Swift', 'c'), '.m': code('Objective-C', 'c'), '.go': code('Go', 'c'), '.rs': code('Rust', 'c'),
  '.dart': code('Dart', 'c'), '.php': code('PHP', 'c'), '.sol': code('Solidity', 'c'), '.zig': code('Zig', 'c'),
  // Styles
  '.css': code('CSS', 'c'), '.scss': code('SCSS', 'c'), '.sass': code('Sass', 'c'), '.less': code('Less', 'c'),
  // Hash-comment languages
  '.py': code('Python', 'hash'), '.rb': code('Ruby', 'hash'), '.pl': code('Perl', 'hash'),
  '.sh': code('Shell', 'hash'), '.bash': code('Shell', 'hash'), '.zsh': code('Shell', 'hash'),
  '.fish': code('Shell', 'hash'), '.ps1': code('PowerShell', 'hash'), '.r': code('R', 'hash'),
  '.ex': code('Elixir', 'hash'), '.exs': code('Elixir', 'hash'), '.nim': code('Nim', 'hash'),
  '.tf': code('HCL', 'hash'), '.hcl': code('HCL', 'hash'),
  // Others
  '.sql': code('SQL', 'sql'), '.lua': code('Lua', 'lua'), '.hs': code('Haskell', 'haskell'),
  '.html': code('HTML', 'xml'), '.htm': code('HTML', 'xml'),
  // Data and configuration
  '.json': data('JSON'), '.jsonc': data('JSON', 'c'), '.json5': data('JSON', 'c'),
  '.yml': data('YAML', 'hash'), '.yaml': data('YAML', 'hash'), '.toml': data('TOML', 'hash'),
  '.ini': data('INI'), '.xml': data('XML', 'xml'), '.csv': data('CSV'), '.tsv': data('CSV'),
  '.graphql': data('GraphQL', 'hash'), '.gql': data('GraphQL', 'hash'), '.proto': data('Protocol Buffers', 'c'),
  // Prose
  '.md': docs('Markdown'), '.mdx': docs('Markdown'), '.rst': docs('reStructuredText'), '.txt': docs('Text'),
  '.adoc': docs('AsciiDoc'),
};

const BY_FILENAME: Record<string, LanguageInfo> = {
  dockerfile: code('Dockerfile', 'hash'),
  makefile: code('Makefile', 'hash'),
  gemfile: code('Ruby', 'hash'),
  rakefile: code('Ruby', 'hash'),
  justfile: code('Just', 'hash'),
};

/** The language of a path by its file name, or null when the file is not counted. */
export function languageOf(path: string): LanguageInfo | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (BY_FILENAME[name]) return BY_FILENAME[name];
  if (name.startsWith('dockerfile.') || name.endsWith('.dockerfile')) return BY_FILENAME.dockerfile;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  return BY_EXTENSION[name.slice(dot)] ?? null;
}
