/**
 * Matches the modules a repo imports with the packages it declares. On npm
 * the two share a name; on PyPI the module is often called something else
 * (`pyyaml` is imported as `yaml`); a Composer package is used by its
 * namespaces, which its lockfile gives. Pure.
 */
import { PHP_DEPTH, type ImportReader } from './imports';

/**
 * What a repo imports of one module: `[ecosystem, module, files, sites, test files]`.
 * A Python module has a row for itself and one for each package above it, and so does a PHP name.
 */
export type UsageRow = [ecosystem: string, module: string, files: number, sites: number, testFiles: number];

/** Modules kept per repo, most imported first: past it the list is cut, and says nothing of the ones left out. */
export const MAX_USAGE_ROWS = 3000;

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
  djangorestframework: ['rest_framework'],
  'django-cors-headers': ['corsheaders'],
  'django-filter': ['django_filters'],
  'django-environ': ['environ'],
  'django-crispy-forms': ['crispy_forms'],
  'django-allauth': ['allauth'],
  pymongo: ['pymongo', 'bson', 'gridfs'],
  grpcio: ['grpc'],
  'grpcio-tools': ['grpc_tools'],
  'grpcio-status': ['grpc_status'],
  gitpython: ['git'],
  pygithub: ['github'],
  pyserial: ['serial'],
  pyusb: ['usb'],
  'python-docx': ['docx'],
  'python-pptx': ['pptx'],
  'scikit-image': ['skimage'],
  'opencv-contrib-python': ['cv2'],
  'opencv-contrib-python-headless': ['cv2'],
  'mysql-connector-python': ['mysql'],
  mysqlclient: ['mysqldb'],
  pyzmq: ['zmq'],
  'python-telegram-bot': ['telegram'],
  pynacl: ['nacl'],
  'python-decouple': ['decouple'],
  'websocket-client': ['websocket'],
  'python-socketio': ['socketio'],
  'python-engineio': ['engineio'],
  'absl-py': ['absl'],
  pycryptodomex: ['cryptodome'],
  'faiss-cpu': ['faiss'],
  'faiss-gpu': ['faiss'],
  'python-levenshtein': ['levenshtein'],
  'python-ldap': ['ldap'],
  'python-gnupg': ['gnupg'],
  'python-snappy': ['snappy'],
  'python-memcached': ['memcache'],
  'python-consul': ['consul'],
  'python-gitlab': ['gitlab'],
  'python-keycloak': ['keycloak'],
  pywin32: ['win32api', 'win32con', 'win32com', 'win32file', 'win32gui', 'pythoncom', 'pywintypes'],
  'antlr4-python3-runtime': ['antlr4'],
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
 * (`known`), its well-known names, or its own with `_`, with `.`, and with
 * `.` only at the start, the way a package of a shared namespace is
 * (`google-cloud-bigquery-storage` is `google.cloud.bigquery_storage`).
 */
export function pypiModules(name: string, known?: ModuleMap): string[] {
  const normal = normalizePypi(name);
  // `a-b-c`: `a_b_c`, `a.b_c`, `a.b.c`.
  const parts = normal.split('-');
  const spelled = parts.map((_, dots) => [parts.slice(0, dots + 1).join('.'), ...parts.slice(dots + 1)].join('_'));
  return known?.get(normal) ?? PYPI_MODULES[normal] ?? [...new Set(spelled)];
}

/**
 * A repo's imports, ready to ask about one package at a time. Null for an
 * ecosystem whose imports are not read and, when the list was `cut` at its
 * limit, for a package it has no row of: it may be one of those left out.
 * A Composer package needs its `modules`, and PHP among the `readers` the
 * repo was read with: without either, nothing is known of it.
 */
export function indexUsage(rows: UsageRow[], known?: ModuleMap, cut = false, readers: ImportReader[] = []): (ecosystem: string, name: string, modules?: string[]) => PackageImports | null {
  const npm = new Map<string, UsageRow>();
  const pypi = new Map<string, UsageRow>();
  const composer = new Map<string, UsageRow>();
  for (const row of rows) {
    if (row[0] === 'npm') npm.set(row[1], row);
    else if (row[0] === 'pypi') pypi.set(row[1], row);
    else if (row[0] === 'composer') composer.set(row[1], row);
  }
  return (ecosystem, name, modules) => {
    if (ecosystem === 'npm') {
      const row = npm.get(name);
      return !row && cut ? null : { files: row?.[2] ?? 0, sites: row?.[3] ?? 0, test_files: row?.[4] ?? 0 };
    }
    const isPhp = ecosystem === 'composer' && modules !== undefined && readers.includes('php');
    if (ecosystem !== 'pypi' && !isPhp) return null;
    const table = isPhp ? composer : pypi;
    const wanted = isPhp ? new Set(modules.map((module) => module.split('\\').slice(0, PHP_DEPTH).join('\\'))) : pypiModules(name, known);
    const total: PackageImports = { files: 0, sites: 0, test_files: 0 };
    let found = false;
    for (const module of wanted) {
      // A module's row already counts the files that import anything under it.
      const row = table.get(module);
      if (!row) continue;
      found = true;
      total.files += row[2];
      total.sites += row[3];
      total.test_files += row[4];
    }
    return !found && cut ? null : total;
  };
}

/**
 * What the imports found say of a declared package: imported by the product's
 * code, only by its tests, not imported the way tooling never is, or not
 * imported at all (the one worth a look before removing it).
 */
export type ImportKind = 'code' | 'tests' | 'tool' | 'none';

/** npm packages that are run, or loaded by a tool from its configuration, and not imported. */
const NPM_TOOLS = [
  /^@types\//, /^(typescript|tslib|tsx|ts-node|ts-jest|nodemon|concurrently|rimraf|cross-env|husky|lint-staged|wrangler|turbo|nx|lerna)$/,
  /^(@[^/]+\/)?(eslint|prettier|stylelint|babel|webpack|rollup|postcss|tailwindcss|jest|vitest|vite|esbuild|parcel)([-/]|$)/,
  /^(@eslint|@typescript-eslint|@babel|@tailwindcss|@vitest|@rollup|@swc|@commitlint|@changesets)\//,
  /^(autoprefixer|sass|less|mocha|nyc|c8|cypress|playwright|npm-run-all2?|patch-package|standard|xo|oxlint|biome|@biomejs\/biome)$/,
  // A plugin or a preset wherever the word is; a loader or a command only when the name ends in it (`cli-table3` is a library).
  /(^|[-/])(plugin|preset)(-|$)/, /[-/](loader|cli)$/,
];

/** PyPI packages (normalized names) that are run, or loaded by name at run time, and not imported. */
const PYPI_TOOLS = [
  /^types-/, /-stubs$/, /^(pytest|flake8|pylint|mypy|sphinx|sphinxcontrib|mkdocs|hatch|poetry|flit|tox|nox)-/,
  /^(pytest|ruff|black|isort|flake8|pylint|mypy|pyright|bandit|autopep8|yapf|pre-commit|tox|nox|coverage|sphinx|mkdocs)$/,
  /^(setuptools|setuptools-scm|wheel|build|twine|pip|pip-tools|hatchling|hatch|poetry|poetry-core|flit|flit-core|uv)$/,
  /^(gunicorn|uvicorn|hypercorn|daphne|uwsgi|uvloop|httptools|watchfiles|websockets|greenlet)$/,
  /^(psycopg2|psycopg2-binary|psycopg|psycopg-binary|asyncpg|aiosqlite|pymysql|mysqlclient|aiomysql|cx-oracle|oracledb|pyodbc)$/,
  /^(python-multipart|email-validator|cryptography|bcrypt|argon2-cffi|orjson|ujson|lxml|html5lib|openpyxl|xlrd|pyarrow|tzdata)$/,
];

/**
 * Whether a package is of the kind that is not imported: a command, a plugin
 * or a preset named in a configuration file, types, a database driver or an
 * optional backend another package loads by name. A list of names, so it
 * misses the ones nobody thought of.
 */
export function isToolPackage(ecosystem: string, name: string): boolean {
  if (ecosystem === 'npm') return NPM_TOOLS.some((pattern) => pattern.test(name));
  if (ecosystem === 'pypi') return PYPI_TOOLS.some((pattern) => pattern.test(normalizePypi(name)));
  return false;
}

/** `tool` is whether nobody expects the package to be imported: its kind, or a declaration for development only. */
export function importKind(imports: PackageImports, tool: boolean): ImportKind {
  if (imports.files > 0) return 'code';
  if (imports.test_files > 0) return 'tests';
  return tool ? 'tool' : 'none';
}
