/**
 * The version of a runtime a repo really runs, read where it is chosen: the
 * image a Dockerfile starts from, what a workflow sets up, `.tool-versions`.
 * A manifest says which versions the project supports (`engines`,
 * `requires-python`); these files say which one is used. Pure.
 */
import { parse as parseYaml } from 'yaml';
import type { RuntimeDecl } from './manifests';
import { NODE_LTS } from './runtimes';

const EXCLUDED_DIR = /(^|\/)(node_modules|vendor|dist|build|target|\.venv|venv|__pycache__|\.git|\.devcontainer|fixtures|testdata|examples?)(\/|$)/i;

const DOCKERFILE = /^(Dockerfile|Containerfile)(\.[\w.-]+)?$|\.Dockerfile$/i;
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/i;

const isWorkflow = (path: string) => WORKFLOW.test(path);

/**
 * The files that say what runs: `.tool-versions` at the root, the shallowest
 * Dockerfiles and the first workflows by name. Each is one more file to read
 * per sync, so only a few of them.
 */
export function findRuntimeFiles(paths: string[], dockerfiles = 2, workflows = 5): string[] {
  const depth = (path: string) => path.split('/').length;
  const images = paths
    .filter((path) => DOCKERFILE.test(path.split('/').pop() ?? '') && !/\.dockerignore$/i.test(path) && !EXCLUDED_DIR.test(path) && depth(path) <= 3)
    .sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))
    .slice(0, dockerfiles);
  const flows = paths.filter(isWorkflow).sort((a, b) => a.localeCompare(b)).slice(0, workflows);
  return [...paths.filter((path) => path === '.tool-versions'), ...images, ...flows];
}

export function parseRuntimeFile(path: string, text: string): RuntimeDecl[] {
  const found = path === '.tool-versions' ? parseToolVersions(text) : isWorkflow(path) ? parseWorkflow(text) : parseDockerfile(text);
  const seen = new Set<string>();
  return found
    .filter(([name, version]) => version && !seen.has(`${name} ${version}`) && seen.add(`${name} ${version}`))
    .map(([name, version]) => ({ name, version, source: path, role: 'runs' as const }));
}

type Found = [name: RuntimeDecl['name'], version: string];

/** asdf and mise: `nodejs 20.11.0`, `python 3.12.1 3.11.9` (the first is the one used), `golang 1.22.0`. */
function parseToolVersions(text: string): Found[] {
  const tools: Record<string, RuntimeDecl['name']> = { nodejs: 'node', node: 'node', python: 'python', golang: 'go', go: 'go', php: 'php' };
  return text.split(/\r?\n/).flatMap((line): Found[] => {
    const [tool, version] = line.replace(/#.*$/, '').trim().split(/\s+/);
    return tools[tool] && version ? [[tools[tool], version]] : [];
  });
}

/** Images that are a runtime, with the version in the tag: the official ones, their mirrors, and the usual derived ones. */
const IMAGES: Array<[RegExp, RuntimeDecl['name']]> = [
  [/^(?:(?:docker\.io|index\.docker\.io|registry\.hub\.docker\.com|mirror\.gcr\.io|public\.ecr\.aws\/docker)\/)?(?:library\/)?node$/, 'node'],
  [/^(?:(?:docker\.io|index\.docker\.io|registry\.hub\.docker\.com|mirror\.gcr\.io|public\.ecr\.aws\/docker)\/)?(?:library\/)?python$/, 'python'],
  [/^(?:(?:docker\.io|index\.docker\.io|registry\.hub\.docker\.com|mirror\.gcr\.io|public\.ecr\.aws\/docker)\/)?(?:library\/)?golang$/, 'go'],
  [/^(?:docker\.io\/)?(?:cimg|circleci|bitnami)\/node$/, 'node'],
  [/^(?:docker\.io\/)?(?:cimg|circleci|bitnami)\/python$/, 'python'],
  [/^(?:docker\.io\/)?(?:cimg|circleci)\/go$|^(?:docker\.io\/)?bitnami\/golang$/, 'go'],
  [/^(?:(?:docker\.io|index\.docker\.io|registry\.hub\.docker\.com|mirror\.gcr\.io|public\.ecr\.aws\/docker)\/)?(?:library\/)?php$/, 'php'],
  [/^(?:docker\.io\/)?(?:(?:cimg|circleci|serversideup)\/php|bitnami\/php-fpm)$/, 'php'],
  [/^(?:public\.ecr\.aws|amazon)\/lambda\/nodejs$/, 'node'],
  [/^(?:public\.ecr\.aws|amazon)\/lambda\/python$/, 'python'],
];

/** `node:22-alpine` → node 22, `python:3.12.4-slim` → python 3.12.4, `node:iron` → node lts/iron. A tag with no version (`latest`, `alpine`) says nothing. */
function runtimeOfImage(image: string): Found | null {
  const [reference] = image.split('@');
  const colon = reference.lastIndexOf(':');
  const tagged = colon > reference.lastIndexOf('/');
  const repository = (tagged ? reference.slice(0, colon) : reference).toLowerCase();
  const tag = tagged ? reference.slice(colon + 1) : '';

  // Distroless carries the version in the name: `gcr.io/distroless/nodejs22-debian12`.
  const distroless = /^gcr\.io\/distroless\/nodejs(\d+)(?:-|$)/.exec(repository);
  if (distroless) return ['node', distroless[1]];

  // FrankenPHP's tag starts with its own version: `dunglas/frankenphp:1.2-php8.4-bookworm`.
  if (/^(?:docker\.io\/)?dunglas\/frankenphp$/.test(repository)) {
    const php = /(?:^|-)php(\d+(?:\.\d+){0,2})(?=$|-)/.exec(tag)?.[1];
    return php ? ['php', php] : null;
  }

  const name = IMAGES.find(([pattern]) => pattern.test(repository))?.[1];
  if (!name) return null;
  const version = /^v?(\d+(?:\.\d+){0,2})(?=$|[-_])/.exec(tag)?.[1];
  if (version) return [name, version];
  // Node's images are also tagged by the codename of a long-term-support line.
  const codename = name === 'node' ? /^([a-z]+)(?=$|-)/.exec(tag)?.[1] : undefined;
  return codename && NODE_LTS[codename] ? [name, `lts/${codename}`] : null;
}

/** The images a Dockerfile starts its stages from, with `ARG` defaults filled in. */
function parseDockerfile(text: string): Found[] {
  const args = new Map<string, string>();
  const found: Found[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const arg = /^ARG\s+(\w+)=["']?([^"'\s]*)["']?/i.exec(line);
    if (arg) { args.set(arg[1], arg[2]); continue; }
    const from = /^FROM\s+(?:--\S+\s+)*(\S+)/i.exec(line);
    if (!from) continue;
    const image = from[1].replace(/\$\{(\w+)(?::-([^}]*))?\}|\$(\w+)/g, (_, braced, fallback, bare) => args.get(braced ?? bare) ?? fallback ?? '');
    const runtime = runtimeOfImage(image);
    if (runtime) found.push(runtime);
  }
  return found;
}

const SETUP: Record<string, [RuntimeDecl['name'], string]> = {
  'actions/setup-node': ['node', 'node-version'],
  'actions/setup-python': ['python', 'python-version'],
  'actions/setup-go': ['go', 'go-version'],
  'shivammathur/setup-php': ['php', 'php-version'],
};

/**
 * What the jobs of a workflow set up (`actions/setup-node` and the like, with
 * the versions of a matrix or an `env` it refers to) and the images they run in.
 */
function parseWorkflow(text: string): Found[] {
  let workflow: any;
  try { workflow = parseYaml(text); } catch { return []; }
  const found: Found[] = [];
  // A literal can list several versions, one per line; an expression is one value.
  const scalars = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(scalars)
    : typeof value === 'number' ? [String(value)]
    : typeof value !== 'string' ? []
    // One version per line (`python-version: |`); a line is taken whole, so `>= 18` stays the range it is.
    : value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));

  for (const job of Object.values(workflow?.jobs ?? {}) as any[]) {
    if (!job || typeof job !== 'object') continue;
    const matrix = job.strategy?.matrix && typeof job.strategy.matrix === 'object' ? job.strategy.matrix : {};
    /** A value as written, or the ones it stands for: `${{ matrix.node }}`, `${{ env.NODE_VERSION }}`. */
    const resolve = (value: unknown): string[] => scalars(value).flatMap((version) => {
      const reference = /^\$\{\{\s*(matrix|env)\.([\w-]+)\s*\}\}$/.exec(version);
      // Any other expression (`inputs`, `vars`, a default with `||`) is not known here.
      if (!reference) return version.includes('${{') ? [] : [version];
      if (reference[1] === 'env') return scalars(job.env?.[reference[2]] ?? workflow.env?.[reference[2]]).filter((item) => !item.includes('${{'));
      const included = Array.isArray(matrix.include) ? matrix.include.map((entry: any) => entry?.[reference[2]]) : [];
      return scalars([matrix[reference[2]], ...included]).filter((item) => !item.includes('${{'));
    });

    const image = typeof job.container === 'string' ? job.container : job.container?.image;
    for (const name of resolve(image)) {
      const runtime = runtimeOfImage(name);
      if (runtime) found.push(runtime);
    }
    for (const step of Array.isArray(job.steps) ? job.steps : []) {
      const setup = SETUP[String(step?.uses ?? '').split('@')[0].toLowerCase()];
      if (!setup) continue;
      for (const version of resolve(step.with?.[setup[1]])) found.push([setup[0], version]);
    }
  }
  return found;
}
