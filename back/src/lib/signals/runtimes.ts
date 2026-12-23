import type { RuntimeDecl } from './manifests';

/**
 * End of life per runtime version. Static table: a row has to be added when a
 * new version comes out. Dates as published by each project. Go is not here:
 * its policy is "the two latest versions", with no fixed date.
 */
const EOL_DATES: Record<string, Record<string, string>> = {
  node: {
    '4': '2018-04-30', '5': '2016-06-30', '6': '2019-04-30', '7': '2017-06-30', '8': '2019-12-31', '9': '2018-06-30', '10': '2021-04-30', '11': '2019-06-30',
    '12': '2022-04-30', '13': '2020-06-01', '14': '2023-04-30', '15': '2021-06-01', '16': '2023-09-11', '17': '2022-06-01',
    '18': '2025-04-30', '19': '2023-06-01', '20': '2026-04-30', '21': '2024-06-01', '22': '2027-04-30', '23': '2025-06-01',
    '24': '2028-04-30', '25': '2026-06-01', '26': '2029-04-30',
  },
  python: {
    '2.6': '2013-10-29', '2.7': '2020-01-01', '3.0': '2009-06-27', '3.1': '2012-04-09', '3.2': '2016-02-20', '3.3': '2017-09-29', '3.4': '2019-03-18', '3.5': '2020-09-30',
    '3.6': '2021-12-23', '3.7': '2023-06-27', '3.8': '2024-10-07', '3.9': '2025-10-31', '3.10': '2026-10-31',
    '3.11': '2027-10-31', '3.12': '2028-10-31', '3.13': '2029-10-31', '3.14': '2030-10-31', '3.15': '2031-10-31',
  },
  php: {
    '5.3': '2014-08-14', '5.4': '2015-09-03', '5.5': '2016-07-21', '5.6': '2018-12-31',
    '7.0': '2019-01-10', '7.1': '2019-12-01', '7.2': '2020-11-30', '7.3': '2021-12-06', '7.4': '2022-11-28',
    '8.0': '2023-11-26', '8.1': '2025-12-31', '8.2': '2026-12-31', '8.3': '2027-12-31', '8.4': '2028-12-31', '8.5': '2029-12-31', '8.6': '2030-12-31',
  },
};

/** Node's long-term-support lines by codename, as `.nvmrc` may name them: `lts/iron`. */
export const NODE_LTS: Record<string, number> = {
  argon: 4, boron: 6, carbon: 8, dubnium: 10, erbium: 12, fermium: 14, gallium: 16, hydrogen: 18, iron: 20, jod: 22, krypton: 24, lithium: 26,
};

export interface RuntimeStatus extends RuntimeDecl {
  /**
   * The oldest release the declaration allows ("18", "3.11"): the release
   * itself when it names one, the minimum when it is a range. null if it
   * could not be read.
   */
  release: string | null;
  /**
   * The newest release it allows: the same as `release` when it names one
   * ("20", "^20", "3.12.2"), and null when it sets no upper limit (">=20",
   * "^3.10") or could not be read.
   */
  newest: string | null;
  /** Whether it sets a minimum and no upper limit: what runs is then not known from it. */
  open: boolean;
  /** What it allows, to show: "20", "20+", "18 - 22". null if it could not be read. */
  supports: string | null;
  /**
   * The releases the repo is known to run, oldest first: the ones `.nvmrc`,
   * a Dockerfile or a workflow choose. Empty when only what the project
   * supports is declared.
   */
  runs: string[];
  /** The files those were read from. */
  runsIn: string[];
  /**
   * The day (YYYY-MM-DD) the repo is left with no supported release: the end
   * of life of the newest release it runs, or, when what runs is not known,
   * of the last release the declaration allows. null when unknown, and when
   * the declaration is all there is and it sets no upper limit.
   */
  eolDate: string | null;
  /**
   * End of life of the oldest release when there are several: one of the
   * releases it runs, or the one a range still claims to support. null
   * otherwise, or when unknown.
   */
  minEolDate: string | null;
}

/** The releases a declaration allows, oldest and newest; `max` null when there is no upper limit. */
interface Span { min: number | null; max: number | null }

const OPEN: Span = { min: null, max: null };

/** What all of the comparators of a range allow together. */
const intersect = (spans: Span[]): Span => ({
  min: spans.reduce<number | null>((min, span) => (span.min === null ? min : min === null ? span.min : Math.max(min, span.min)), null),
  max: spans.reduce<number | null>((max, span) => (span.max === null ? max : max === null ? span.max : Math.min(max, span.max)), null),
});

/** What any of the alternatives of a range (`a || b`) allows. */
const union = (spans: Span[]): Span => ({
  min: spans.some((span) => span.min === null) ? null : Math.min(...spans.map((span) => span.min!)),
  max: spans.some((span) => span.max === null) ? null : Math.max(...spans.map((span) => span.max!)),
});

const isSet = (part: string | undefined) => part !== undefined && !/^[xX*]$/.test(part);
const isZero = (part: string | undefined) => !isSet(part) || Number(part) === 0;

/** What one comparator (`>=18`, `<3.13`, `^20`) allows, in releases counted as plain numbers. null when it says nothing of them. */
type Comparator = (operator: string, parts: (string | undefined)[]) => Span | null;

/** A range as its alternatives and their comparators: `>=18 <21 || ^22`, `>=3.9,<3.13`. */
function spanOfRange(range: string, comparator: Comparator): Span | null {
  const alternatives: Span[] = [];
  for (const alternative of range.split(/\|\|?/)) {
    const hyphen = /^\s*v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?\s+-\s+v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?\s*$/.exec(alternative);
    const tokens = hyphen
      ? [['>=', hyphen[1], hyphen[2], hyphen[3]], ['<=', hyphen[4], hyphen[5], hyphen[6]]]
      : [...alternative.matchAll(/(~=|~>|===?|!=|>=|<=|>|<|\^|~)?\s*v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?[\w.+-]*/g)]
        .map((match) => [match[1] ?? '', match[2], match[3], match[4]]);
    const spans = tokens.map(([operator, ...parts]) => comparator(operator as string, parts)).filter((span): span is Span => span !== null);
    if (spans.length > 0) alternatives.push(intersect(spans));
  }
  return alternatives.length > 0 ? union(alternatives) : null;
}

/** Node: the release is the major version. */
const nodeComparator: Comparator = (operator, [major, minor, patch]) => {
  if (operator === '!=') return null;
  if (!isSet(major)) return OPEN;
  const release = Number(major);
  switch (operator) {
    case '>=': return { min: release, max: null };
    // ">20" leaves 20 out; ">20.5" still allows the rest of 20.
    case '>': return { min: isSet(minor) || isSet(patch) ? release : release + 1, max: null };
    case '<=': return { min: null, max: release };
    // "<21" stops at 20; "<21.3" allows part of 21.
    case '<': return { min: null, max: isZero(minor) && isZero(patch) ? release - 1 : release };
    default: return { min: release, max: release };
  }
};

/** Releases named by major and minor as plain numbers that keep their order: Python 2.7 is 207 and 3.12 is 312, PHP 8.1 is 801. */
const MAJOR = 100;
const LAST_PYTHON_2 = 2 * MAJOR + 7;
const majorMinor = (release: number) => `${Math.floor(release / MAJOR)}.${release % MAJOR}`;

/**
 * Python: the release is the minor version, of Python 3 or of Python 2. A
 * limit on the major version above ("<4", "^3.10") is no upper limit: there
 * is no Python 4 to stop at. Below ("<3", "^2.7") it stops at 2.7, the last
 * of Python 2.
 */
const pythonComparator: Comparator = (operator, [major, minor, patch]) => {
  const below = operator === '<' || operator === '<=';
  if (operator === '!=' || !isSet(major)) return null;
  if (Number(major) >= 4) return below ? OPEN : null;
  if (Number(major) !== 3 && Number(major) !== 2) return null;
  // "<3" is all of Python 2; ">=3", ">=2" and "<=3" say nothing of which release.
  if (!isSet(minor)) return operator === '<' && Number(major) === 3 ? { min: null, max: LAST_PYTHON_2 } : OPEN;
  const release = Number(major) * MAJOR + Number(minor);
  const within = Number(major) === 2 ? LAST_PYTHON_2 : null;
  switch (operator) {
    case '>=': case '>': return { min: release, max: null };
    case '^': return { min: release, max: within };
    case '<=': return { min: null, max: release };
    case '<': return { min: null, max: isZero(patch) ? (release === 3 * MAJOR ? LAST_PYTHON_2 : release - 1) : release };
    // "~=3.11" is "any 3.x from 3.11 on"; "~=3.11.2" stays within 3.11.
    case '~=': return { min: release, max: isSet(patch) ? release : within };
    default: return { min: release, max: release };
  }
};

/** The last minor of the PHP majors that are over. There was no PHP 6, and there is no PHP 9 yet. */
const LAST_PHP_MINOR: Record<number, number> = { 5: 6, 7: 4 };

/**
 * PHP: the release is the minor version. A range that spans a major version
 * ("^7.2", "7.*") stops at the last release of it, and at none when it is the
 * current one: "^8.1" sets no upper limit until there is a PHP 9.
 */
const phpComparator: Comparator = (operator, [major, minor, patch]) => {
  if (operator === '!=' || !isSet(major)) return null;
  const lastOf = (version: number) => (LAST_PHP_MINOR[version] === undefined ? null : version * MAJOR + LAST_PHP_MINOR[version]);
  const release = Number(major) * MAJOR + (isSet(minor) ? Number(minor) : 0);
  switch (operator) {
    // ">8.1" leaves out 8.1.0 and allows the rest of 8.1.
    case '>=': case '>': return { min: release, max: null };
    case '<=': return { min: null, max: release };
    case '<':
      if (!isZero(patch)) return { min: null, max: release };
      // "<8.0" stops at the last PHP 7, "<7" at the last PHP 5.
      return { min: null, max: isZero(minor) ? lastOf(Number(major) === 7 ? 5 : Number(major) - 1) : release - 1 };
    case '^': return { min: release, max: lastOf(Number(major)) };
    // "~8.1" is any 8.x from 8.1 on; "~8.1.3" stays within 8.1.
    case '~': return { min: release, max: isSet(patch) ? release : lastOf(Number(major)) };
    // A bare "8" is whichever 8.x is the newest.
    default: return { min: release, max: isSet(minor) ? release : lastOf(Number(major)) };
  }
};

/** What a declaration allows, per runtime. Go names the minimum version of the language, nothing more. */
function spanOf(name: RuntimeDecl['name'], version: string): { span: Span; format: (release: number) => string } | null {
  if (name === 'node') {
    // `lts/iron` names a line; `lts/*`, `lts/-1` and the like name whichever is current.
    const lts = /^\s*lts\/(\S*)/i.exec(version);
    const major = lts ? NODE_LTS[lts[1].toLowerCase()] : undefined;
    const span = lts ? (major ? { min: major, max: major } : null) : spanOfRange(version, nodeComparator);
    return span && { span, format: String };
  }
  if (name === 'python') {
    const span = spanOfRange(version.replace(/^\s*(cpython|pypy)-?/i, ''), pythonComparator);
    return span && { span, format: majorMinor };
  }
  if (name === 'php') {
    const span = spanOfRange(version, phpComparator);
    return span && { span, format: majorMinor };
  }
  const go = /(\d+)\.(\d+)/.exec(version);
  return go && { span: { min: Number(go[2]), max: null }, format: (release) => `${go[1]}.${release}` };
}

/**
 * Release version derived from what is declared: node → major, python,
 * go and php → major.minor. Of a range, the oldest release it allows.
 */
export function runtimeRelease(name: RuntimeDecl['name'], version: string): string | null {
  return runtimeStatus({ name, version, source: '' }).release;
}

/** "3.9" before "3.10". */
const byRelease = (a: string, b: string) => {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  return left[0] - right[0] || (left[1] ?? 0) - (right[1] ?? 0);
};

/**
 * What a declaration says, and when the repo runs out of supported releases.
 * `ran` are the releases it is known to run and where that was read: with
 * them the end of life is that of what runs, whatever the declaration allows.
 */
export function runtimeStatus(decl: RuntimeDecl, ran: { runs?: unknown; runsIn?: unknown } = {}): RuntimeStatus {
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []);
  const runs = [...new Set(strings(ran.runs).filter((release) => /^\d+(\.\d+)?$/.test(release)))].sort(byRelease);
  const runsIn = [...new Set(strings(ran.runsIn))];
  const eolOf = (version: string | null) => (version && EOL_DATES[decl.name]?.[version]) || null;

  const read = spanOf(decl.name, String(decl.version ?? ''));
  // A range with no lower limit ("<21") says only where it stops.
  const min = read ? read.span.min ?? read.span.max : null;
  const max = read?.span.max ?? null;
  const release = read && min !== null ? read.format(min) : null;
  const newest = read && max !== null && release !== null ? read.format(max) : null;

  let eolDate: string | null;
  let minEolDate: string | null;
  if (runs.length > 0) {
    // Past it only when every release that runs is: one whose date is not known leaves it open.
    const dates = runs.map(eolOf);
    eolDate = dates.every((date) => date !== null) ? dates.reduce((last, date) => (date! > last! ? date : last)) : null;
    minEolDate = runs.length > 1 ? eolOf(runs[0]) : null;
  } else {
    // The last day any release of the range is supported: Node's odd releases end before the even one they follow.
    eolDate = eolOf(newest);
    for (let between = min ?? 0; read && eolDate && max !== null && between < max; between++) {
      const date = eolOf(read.format(between));
      if (date && date > eolDate) eolDate = date;
    }
    minEolDate = newest === release ? null : eolOf(release);
  }
  return {
    ...decl,
    release,
    newest,
    open: release !== null && newest === null,
    supports: release === null ? null : newest === null ? `${release}+` : newest === release ? release : `${release} - ${newest}`,
    runs,
    runsIn,
    eolDate,
    minEolDate,
  };
}

/** The release a declaration of what runs names, or null when it names none (`lts/*`, `latest`, a range). */
function releaseThatRuns(decl: RuntimeDecl): string | null {
  const status = runtimeStatus(decl);
  // Go's version is always read as a minimum: where the toolchain is chosen, it is the one in use.
  return decl.name === 'go' || status.newest === status.release ? status.release : null;
}

/** A workflow holds for the whole repo, wherever it sits in the tree. */
const repoWide = (source: string) => source.startsWith('.github/');

/**
 * One entry per runtime. What the project supports is the shallowest
 * declaration of a manifest (the root one). What runs is everything the
 * workflows set up, plus the shallowest of the files that choose a version
 * (`.nvmrc`, a Dockerfile): a nested one belongs to a part of the repo.
 */
export function dedupeRuntimes(decls: RuntimeDecl[]): RuntimeStatus[] {
  const depth = (d: RuntimeDecl) => d.source.split('/').length;
  return [...new Set(decls.map((decl) => decl.name))].map((name) => {
    const own = decls.filter((decl) => decl.name === name);
    const declared = own.filter((decl) => decl.role !== 'runs').sort((a, b) => depth(a) - depth(b))[0];

    const chosen = own.filter((decl) => decl.role === 'runs');
    // The shallowest file that chooses a version stands for the repo even when it names none (`lts/*`): a deeper one does not take its place.
    const top = Math.min(...chosen.filter((decl) => !repoWide(decl.source)).map(depth));
    const ran = chosen.map((decl) => ({ decl, release: releaseThatRuns(decl) })).filter((entry) => entry.release !== null);
    const kept = [...ran.filter(({ decl }) => !repoWide(decl.source) && depth(decl) === top), ...ran.filter(({ decl }) => repoWide(decl.source))];

    const primary = declared ?? kept[0]?.decl ?? own[0];
    return runtimeStatus(primary, { runs: kept.map((entry) => entry.release), runsIn: kept.map((entry) => entry.decl.source) });
  });
}

/**
 * Stored runtimes, worked out again from what was read of the repo: a change
 * in how declarations are read, or a new row in the table of dates, shows
 * without a new sync, wherever they are shown.
 */
export function refreshRuntimes(stored: unknown): (Record<string, any> & RuntimeStatus)[] {
  return (Array.isArray(stored) ? stored : [])
    .filter((runtime): runtime is Record<string, any> => !!runtime && typeof runtime === 'object' && ['node', 'python', 'go', 'php'].includes(runtime.name))
    .map((runtime) => ({ ...runtime, ...runtimeStatus({ name: runtime.name, version: String(runtime.version ?? ''), source: String(runtime.source ?? '') }, runtime) }));
}
