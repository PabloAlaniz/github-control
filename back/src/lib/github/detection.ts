// Pure functions — no AppConfig, no Octokit, no side effects

export interface TestingMetadata {
  hasUnitTests: boolean;
  hasIntegrationTests: boolean;
  hasE2eTests: boolean;
  hasLintConfig: boolean;
  hasTypeChecking: boolean;
  hasSecurityScan: boolean;
  hasPerfTests: boolean;
  testFramework: string | null;
  e2eFramework: string | null;
  lintTool: string | null;
}

export type DocsQuality = 'missing' | 'needs_work' | 'good' | 'excellent';

// ── Code file utilities ─────────────────────────────

export const CODE_EXTENSIONS = [
  '.js', '.jsx', '.ts', '.tsx', '.py', '.go', '.java', '.rb', '.php',
  '.c', '.cpp', '.h', '.hpp', '.cs', '.swift', '.kt', '.rs', '.sql',
  '.sh', '.bash', '.yml', '.yaml', '.json', '.md',
];

export const EXCLUDED_DIRS = [
  'node_modules', 'vendor', 'dist', 'build', '.git', '.github',
  'coverage', '__pycache__', '.next', '.cache', 'public/assets',
];

/**
 * Check if a file path represents a code file based on extension
 * @param path - File path to check
 * @returns true if the file has a recognized code extension
 */
export function isCodeFile(path: string): boolean {
  const ext = '.' + path.split('.').pop()?.toLowerCase();
  return CODE_EXTENSIONS.includes(ext);
}

/**
 * Check if a file path should be excluded from analysis
 * 
 * Excludes common directories like node_modules, dist, build, etc.
 * 
 * @param path - File path to check
 * @returns true if the path contains or starts with an excluded directory
 */
export function isExcludedPath(path: string): boolean {
  return EXCLUDED_DIRS.some(dir => path.includes(`/${dir}/`) || path.startsWith(`${dir}/`));
}

// ── Docs quality ────────────────────────────────────
//
// Graded on the sections a README has, after Standard Readme
// (https://github.com/RichardLitt/standard-readme): four essential sections
// and four recommended ones. Length does not count.

export const ESSENTIAL_SECTIONS = ['description', 'install', 'usage', 'license'] as const;
export const RECOMMENDED_SECTIONS = ['contributing', 'docs', 'badges', 'toc'] as const;
export type ReadmeSection = typeof ESSENTIAL_SECTIONS[number] | typeof RECOMMENDED_SECTIONS[number];

export interface ReadmeSections {
  present: ReadmeSection[];
  missing: ReadmeSection[];
}

const HEADING_PATTERNS: Partial<Record<ReadmeSection, RegExp>> = {
  install: /(?<!\p{L})(install(ation|ing)?|instalaci[oó]n|instalar|getting started|quick ?start|inicio r[aá]pido|empezar|empezando|primeros pasos|set ?up|requirements|requisitos|prerequisit(e|es|os))(?!\p{L})/iu,
  usage: /(?<!\p{L})(usage|uso|examples?|ejemplos?|how to use|c[oó]mo usar|modo de uso|quick ?start|getting started|inicio r[aá]pido|try it|tutorial|commands|comandos|cli)(?!\p{L})/iu,
  license: /(?<!\p{L})(licen[cs]e|licencia)(?!\p{L})/iu,
  contributing: /(?<!\p{L})(contribut(ing|e|ion|ions)|contribuir|contribuciones|development|desarrollo)(?!\p{L})/iu,
  docs: /(?<!\p{L})(documentation|documentaci[oó]n|docs|api|reference|referencia)(?!\p{L})/iu,
  toc: /(?<!\p{L})(table of contents|contents|[ií]ndice|tabla de contenidos?)(?!\p{L})/iu,
};

const BADGE_PATTERN = /shields\.io|\/badge|badge\.svg|badgen\.net|\/badges?\//i;

interface ParsedReadme {
  headings: { level: number; text: string }[];
  /** Lines before the first level-2-or-deeper heading, outside code blocks. */
  intro: string[];
}

/**
 * Drops HTML tags, keeping their text. Only used to match heading and prose
 * text against patterns; the result is never rendered.
 */
function stripTags(text: string): string {
  let out = '';
  let inTag = false;
  for (const ch of text) {
    if (ch === '<') inTag = true;
    else if (ch === '>' && inTag) inTag = false;
    else if (!inTag) out += ch;
  }
  return out;
}

function parseReadme(content: string): ParsedReadme {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const headings: ParsedReadme['headings'] = [];
  const intro: string[] = [];
  let inFence = false;
  let introDone = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s{0,3}(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;

    let heading: { level: number; text: string } | null = null;
    const atx = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    const next = lines[i + 1];
    if (atx) {
      heading = { level: atx[1].length, text: atx[2] };
    } else if (line.trim() && next !== undefined && /^\s{0,3}(=+|-+)\s*$/.test(next) && !/^\s*[-*+]\s/.test(line)) {
      heading = { level: next.trim().startsWith('=') ? 1 : 2, text: line.trim() };
      i++;
    } else {
      const html = /^\s*<h([1-6])[^>]*>(.*?)<\/h\1>/i.exec(line);
      if (html) heading = { level: Number(html[1]), text: stripTags(html[2]) };
    }

    if (heading) {
      headings.push(heading);
      if (heading.level >= 2) introDone = true;
      continue;
    }
    if (!introDone) intro.push(line);
  }
  return { headings, intro };
}

/** A line of real prose: not blank, not only images/badges/links-to-images, not an HTML tag line. */
function isProse(line: string): boolean {
  const stripped = stripTags(line
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '') // linked images
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')) // images
    .replace(/^\s*>\s?/, '')
    .trim();
  return /[\p{L}]{3,}/u.test(stripped) && !/^[-=*_\s|:]+$/.test(stripped);
}

/**
 * Which of the graded sections a README has. `paths` are the repo's (or app's)
 * file paths, relative to the README's directory: a LICENSE or CONTRIBUTING file,
 * or two or more .md files under docs/, count as those sections.
 */
export function analyzeReadmeSections(content: string, paths: string[]): ReadmeSections {
  const { headings, intro } = parseReadme(content);
  const lower = paths.map(p => p.toLowerCase());
  const hasHeading = (key: ReadmeSection) => {
    const re = HEADING_PATTERNS[key];
    return !!re && headings.some(h => re.test(h.text));
  };

  const found: Record<ReadmeSection, boolean> = {
    description: intro.some(isProse),
    install: hasHeading('install'),
    usage: hasHeading('usage'),
    license: hasHeading('license') || lower.some(p => /^licen[cs]e(\.|$)/.test(p)),
    contributing: hasHeading('contributing') || lower.some(p => /^(\.github\/)?contributing(\.|$)/.test(p)),
    docs: hasHeading('docs') || lower.filter(p => p.startsWith('docs/') && p.endsWith('.md')).length >= 2,
    badges: content.split('\n').slice(0, 15).some(l => BADGE_PATTERN.test(l)),
    toc: hasHeading('toc'),
  };

  const all = [...ESSENTIAL_SECTIONS, ...RECOMMENDED_SECTIONS];
  return {
    present: all.filter(k => found[k]),
    missing: all.filter(k => !found[k]),
  };
}

export function calculateDocsQuality(hasReadme: boolean, sections: ReadmeSections): DocsQuality {
  if (!hasReadme) return 'missing';
  const essentials = ESSENTIAL_SECTIONS.filter(k => sections.present.includes(k)).length;
  const recommended = RECOMMENDED_SECTIONS.filter(k => sections.present.includes(k)).length;
  if (essentials === ESSENTIAL_SECTIONS.length && recommended >= 2) return 'excellent';
  if (essentials >= 3) return 'good';
  return 'needs_work';
}

// ── Testing metadata detection ──────────────────────

function detectTestTypes(paths: string[]) {
  const hasUnitTests = paths.some(p =>
    p.startsWith('test/unit/') || p.startsWith('tests/unit/')
  );

  const hasIntegrationTests = paths.some(p =>
    p.includes('/integration/') ||
    p.startsWith('test/integration/') || p.startsWith('tests/integration/')
  );

  let hasE2eTests = false;
  let e2eFramework: string | null = null;
  if (paths.some(p => /playwright\.config\.[jt]s$/.test(p))) {
    hasE2eTests = true; e2eFramework = 'playwright';
  } else if (paths.some(p => /cypress\.config\.[jt]s$/.test(p) || p.startsWith('cypress/'))) {
    hasE2eTests = true; e2eFramework = 'cypress';
  } else if (paths.some(p => p.startsWith('e2e/') || p.startsWith('test/e2e/') || p.startsWith('tests/e2e/'))) {
    hasE2eTests = true;
  }

  let testFramework: string | null = null;
  if (paths.some(p => /vitest\.config\.[jt]s$/.test(p))) testFramework = 'vitest';
  else if (paths.some(p => /jest\.config\.[jt]sx?$/.test(p) || p === 'jest.config.json')) testFramework = 'jest';
  else if (paths.some(p => p === 'pytest.ini' || p === 'conftest.py' || p.endsWith('/conftest.py'))) testFramework = 'pytest';
  else if (paths.some(p => /_test\.go$/.test(p))) testFramework = 'go-test';

  return { hasUnitTests, hasIntegrationTests, hasE2eTests, testFramework, e2eFramework };
}

function detectLintConfig(paths: string[]) {
  const eslintConfigs = [
    '.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', '.eslintrc.yaml',
    'eslint.config.js', 'eslint.config.mjs', 'eslint.config.ts', 'eslint.config.mts',
  ];
  if (paths.some(p => eslintConfigs.includes(p))) return { hasLintConfig: true, lintTool: 'eslint' as string | null };
  if (paths.includes('biome.json') || paths.includes('biome.jsonc')) return { hasLintConfig: true, lintTool: 'biome' as string | null };
  if (paths.includes('ruff.toml') || paths.includes('.ruff.toml')) return { hasLintConfig: true, lintTool: 'ruff' as string | null };
  if (paths.includes('.flake8')) return { hasLintConfig: true, lintTool: 'flake8' as string | null };
  if (paths.includes('.golangci.yml') || paths.includes('.golangci.yaml')) return { hasLintConfig: true, lintTool: 'golangci-lint' as string | null };
  if (paths.includes('.rubocop.yml')) return { hasLintConfig: true, lintTool: 'rubocop' as string | null };
  return { hasLintConfig: false, lintTool: null as string | null };
}

function detectTypeChecking(paths: string[], language?: string | null) {
  if (paths.includes('tsconfig.json')) return { hasTypeChecking: true };
  if (paths.includes('mypy.ini') || paths.includes('.mypy.ini') || paths.includes('pyrightconfig.json') || paths.includes('py.typed')) return { hasTypeChecking: true };
  const implicitlyTyped = ['go', 'rust', 'java', 'kotlin', 'swift', 'c#'];
  if (language && implicitlyTyped.includes(language.toLowerCase())) return { hasTypeChecking: true };
  return { hasTypeChecking: false };
}

function detectSecurityScan(paths: string[]) {
  const indicators = [
    '.github/dependabot.yml', '.github/dependabot.yaml', '.snyk',
    '.github/workflows/codeql.yml', '.github/workflows/codeql-analysis.yml',
    'trivy.yaml', 'trivy.yml', '.github/workflows/security.yml',
  ];
  const has = indicators.some(i => paths.includes(i)) || paths.some(p => p.startsWith('.github/codeql/'));
  return { hasSecurityScan: has };
}

function detectPerfTests(paths: string[]) {
  const has = paths.some(p =>
    p.startsWith('benchmark/') || p.startsWith('benchmarks/') || p.startsWith('perf/') ||
    /\.bench\.[jt]sx?$/.test(p) ||
    p === 'k6.js' || p.startsWith('k6/') ||
    p === 'artillery.yml' || p === 'artillery.yaml' ||
    p === 'lighthouserc.js' || p === '.lighthouserc.js'
  );
  return { hasPerfTests: has };
}

/** Run all detection functions on a list of file paths. */
export function detectAllTestingMetadata(paths: string[], language?: string | null): TestingMetadata {
  return {
    ...detectTestTypes(paths),
    ...detectLintConfig(paths),
    ...detectTypeChecking(paths, language),
    ...detectSecurityScan(paths),
    ...detectPerfTests(paths),
  };
}
