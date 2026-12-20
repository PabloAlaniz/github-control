/**
 * Matches the modules a repo imports with the packages it declares. On npm
 * the two share a name; on PyPI the module is often called something else
 * (`pyyaml` is imported as `yaml`). Pure.
 */

/**
 * What a repo imports of one module: `[ecosystem, module, files, sites, test files]`.
 * A Python module has a row for itself and one for each package above it.
 */
export type UsageRow = [ecosystem: string, module: string, files: number, sites: number, testFiles: number];

export interface PackageImports {
  /** Files, tests aside, that import it. */
  files: number;
  /** Import statements in those files. */
  sites: number;
  /** Test files that import it. */
  test_files: number;
}

/** PyPI packages imported under another name, lowercase. */
const PYPI_MODULES: Record<string, string[]> = {
  pyyaml: ['yaml'],
  'python-dateutil': ['dateutil'],
  beautifulsoup4: ['bs4'],
  pillow: ['pil'],
  'python-dotenv': ['dotenv'],
  pyjwt: ['jwt'],
  'python-jose': ['jose'],
  'scikit-learn': ['sklearn'],
  'opencv-python': ['cv2'],
  'opencv-python-headless': ['cv2'],
  'psycopg2-binary': ['psycopg2'],
  'psycopg-binary': ['psycopg'],
  'python-multipart': ['multipart', 'python_multipart'],
  'google-api-python-client': ['googleapiclient', 'apiclient'],
  'google-auth': ['google.auth', 'google.oauth2'],
  protobuf: ['google.protobuf'],
  'opentelemetry-api': ['opentelemetry.trace', 'opentelemetry.metrics', 'opentelemetry.context', 'opentelemetry.propagate', 'opentelemetry.baggage'],
  attrs: ['attr', 'attrs'],
  dnspython: ['dns'],
  pycryptodome: ['crypto'],
  pyopenssl: ['openssl'],
  'python-slugify': ['slugify'],
  'python-json-logger': ['pythonjsonlogger'],
  'python-magic': ['magic'],
  pymupdf: ['fitz', 'pymupdf'],
  setuptools: ['setuptools', 'pkg_resources'],
  'msgpack-python': ['msgpack'],
  'ruamel.yaml': ['ruamel.yaml'],
};

const normalizePypi = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-');

/**
 * Modules of PyPI packages that neither the name nor the table above gives
 * away: `acme-toolkit-lib` imported as `acme_toolkit`. By package name.
 */
export type ModuleMap = Map<string, string[]>;

/** A module map with its names and modules normalized, and no module listed under another of the same package. */
export function moduleMap(entries: Iterable<[string, string[]]>): ModuleMap {
  const map: ModuleMap = new Map();
  for (const [name, listed] of entries) {
    const modules = [...new Set(listed.map((module) => module.trim().toLowerCase()).filter(Boolean))];
    // A module's row already counts what is imported from below it.
    const top = modules.filter((module) => !modules.some((other) => other !== module && module.startsWith(`${other}.`)));
    if (top.length > 0) map.set(normalizePypi(name), top);
  }
  return map;
}

/**
 * The modules a PyPI package may be imported as: the ones it is told
 * (`known`), its well-known names, or its own with `_` and with `.`.
 */
export function pypiModules(name: string, known?: ModuleMap): string[] {
  const normal = normalizePypi(name);
  return known?.get(normal) ?? PYPI_MODULES[normal] ?? [...new Set([normal.replace(/-/g, '_'), normal.replace(/-/g, '.')])];
}

/** A repo's imports, ready to ask about one package at a time. */
export function indexUsage(rows: UsageRow[], known?: ModuleMap): (ecosystem: string, name: string) => PackageImports | null {
  const npm = new Map<string, UsageRow>();
  const pypi = new Map<string, UsageRow>();
  for (const row of rows) {
    if (row[0] === 'npm') npm.set(row[1], row);
    else if (row[0] === 'pypi') pypi.set(row[1], row);
  }
  return (ecosystem, name) => {
    if (ecosystem === 'npm') {
      const row = npm.get(name);
      return { files: row?.[2] ?? 0, sites: row?.[3] ?? 0, test_files: row?.[4] ?? 0 };
    }
    if (ecosystem !== 'pypi') return null;
    const modules = pypiModules(name, known);
    const total: PackageImports = { files: 0, sites: 0, test_files: 0 };
    for (const module of modules) {
      // A module's row already counts the files that import anything under it.
      const row = pypi.get(module);
      if (!row) continue;
      total.files += row[2];
      total.sites += row[3];
      total.test_files += row[4];
    }
    return total;
  };
}
