/**
 * Remediation: a failing check fixed by a pull request that adds the missing
 * file, written from a template of the policy.
 *
 *   templates:
 *     security:                 # a standards check, or a custom check with `files`
 *       path: SECURITY.md
 *       content: |
 *         Report vulnerabilities at https://github.com/{{full_name}}/security/advisories/new
 *
 * Variables: {{owner}}, {{repo}}, {{full_name}}, {{default_branch}}, {{year}}.
 * Pure: no storage or HTTP imports.
 */
import { z } from 'zod';
import { globToRegExp } from './glob';
import type { CustomCheck } from './policy';

// ── Community files (shared with the standards checklist) ──

/** Locations GitHub recognizes for community files. */
export const COMMUNITY_DIRS = ['', '.github/', 'docs/'];

/** The standards checks that a single file makes pass, with the names GitHub accepts. */
export const COMMUNITY_FILES = {
  codeowners: { label: 'CODEOWNERS', names: /^codeowners$/i, publicOnly: false },
  license: { label: 'License', names: /^(licen[sc]e|copying)(\.|$)/i, publicOnly: true },
  security: { label: 'Security policy', names: /^security\.(md|rst|txt)$/i, publicOnly: true },
  contributing: { label: 'Contributing guide', names: /^contributing(\.(md|rst|txt))?$/i, publicOnly: true },
} as const;
export type CommunityFileKey = keyof typeof COMMUNITY_FILES;

export function isCommunityFileKey(key: string): key is CommunityFileKey {
  return Object.hasOwn(COMMUNITY_FILES, key);
}

/** Is `path` one of the places GitHub looks for this community file? */
export function isCommunityFile(path: string, key: CommunityFileKey): boolean {
  const dir = COMMUNITY_DIRS.find((d) => path.toLowerCase().startsWith(d) && !path.slice(d.length).includes('/'));
  return dir !== undefined && COMMUNITY_FILES[key].names.test(path.slice(dir.length));
}

// ── Templates ───────────────────────────────────────

export interface Template {
  /** Where the file is written, relative to the repo root. */
  path: string;
  content: string;
}

export const TEMPLATE_VARIABLES = ['owner', 'repo', 'full_name', 'default_branch', 'year'] as const;
export type TemplateVariables = Record<(typeof TEMPLATE_VARIABLES)[number], string>;

const VARIABLE = /\{\{\s*([\w.-]+)\s*\}\}/g;

/** Built in, so the community files can be fixed before the policy says anything. */
export const DEFAULT_TEMPLATES: Record<string, Template> = {
  security: {
    path: 'SECURITY.md',
    content: [
      '# Security policy',
      '',
      '## Reporting a vulnerability',
      '',
      'Please do not open a public issue for a security problem.',
      'Report it privately at https://github.com/{{full_name}}/security/advisories/new',
      'and we will answer as soon as we can.',
      '',
    ].join('\n'),
  },
  contributing: {
    path: 'CONTRIBUTING.md',
    content: [
      '# Contributing to {{repo}}',
      '',
      'Thanks for your interest in contributing!',
      '',
      '1. Open an issue to discuss the change you have in mind.',
      '2. Fork the repository and create a branch from `{{default_branch}}`.',
      '3. Make your change, with tests where they apply.',
      '4. Open a pull request describing what it changes and why.',
      '',
    ].join('\n'),
  },
};

export const TemplateSchema = z.object({
  path: z.string().trim().min(1).max(200)
    .regex(/^[\w.-]+(\/[\w.-]+)*$/, 'path must be a relative file path (letters, digits, ".", "_", "-" and "/")')
    .refine((path) => !path.split('/').some((part) => /^\.+$/.test(part)), 'path cannot contain "." or ".." segments'),
  content: z.string().min(1).max(20_000),
}).strict();

/** The variables a template uses that are not known. */
export function unknownVariables(content: string): string[] {
  const names = [...content.matchAll(VARIABLE)].map((match) => match[1]);
  return [...new Set(names.filter((name) => !(TEMPLATE_VARIABLES as readonly string[]).includes(name)))];
}

export function renderTemplate(content: string, variables: TemplateVariables): string {
  return content.replace(VARIABLE, (whole, name: string) =>
    (Object.hasOwn(variables, name) ? variables[name as keyof TemplateVariables] : whole));
}

export function templateVariables(fullName: string, defaultBranch: string, now = new Date()): TemplateVariables {
  const [owner, repo] = fullName.split('/');
  return { owner, repo, full_name: fullName, default_branch: defaultBranch, year: String(now.getUTCFullYear()) };
}

/**
 * Why a template cannot fix its check: the check does not exist, is not about a
 * file, or the path would not make it pass. Empty when the template is usable.
 */
export function templateErrors(id: string, template: Template, checks: CustomCheck[]): string[] {
  const errors: string[] = [];
  if (isCommunityFileKey(id)) {
    if (!isCommunityFile(template.path, id)) {
      errors.push(`templates.${id}: "${template.path}" is not where GitHub looks for the ${COMMUNITY_FILES[id].label.toLowerCase()}`);
    }
  } else {
    const check = checks.find((c) => c.id === id);
    if (!check) {
      errors.push(`templates.${id}: no check with that id (${Object.keys(COMMUNITY_FILES).join(', ')}, or one in health.checks)`);
    } else if (!check.files) {
      errors.push(`templates.${id}: the check asks for files to be absent, a new file cannot fix it`);
    } else if (!check.files.some((pattern) => globToRegExp(pattern).test(template.path))) {
      errors.push(`templates.${id}: "${template.path}" does not match the check's files (${check.files.join(', ')})`);
    }
  }
  for (const name of unknownVariables(template.content)) {
    errors.push(`templates.${id}: unknown variable {{${name}}} (known: ${TEMPLATE_VARIABLES.join(', ')})`);
  }
  return errors;
}

// ── What a check says about a repo ──────────────────

export type CheckState = 'missing' | 'passing' | 'not_applicable';

/** Whether a repo fails a file check, from its tree. Pure. */
export function fileCheckState(
  id: string,
  checks: CustomCheck[],
  repo: { paths: string[]; isPrivate: boolean; license?: string | null },
): CheckState | null {
  if (isCommunityFileKey(id)) {
    const file = COMMUNITY_FILES[id];
    if (file.publicOnly && repo.isPrivate) return 'not_applicable';
    if (id === 'license' && repo.license) return 'passing';
    return repo.paths.some((path) => isCommunityFile(path, id)) ? 'passing' : 'missing';
  }
  const check = checks.find((c) => c.id === id);
  if (!check?.files) return null;
  if (check.only && (check.only === 'private') !== repo.isPrivate) return 'not_applicable';
  const patterns = check.files.map(globToRegExp);
  return repo.paths.some((path) => patterns.some((pattern) => pattern.test(path))) ? 'passing' : 'missing';
}

/** The branch a remediation pull request comes from: one per check, so it is never opened twice. */
export const remediationBranch = (id: string) => `github-control/add-${id}`;

export function pullRequestText(id: string, label: string, path: string) {
  return {
    title: `Add ${path}`,
    message: `Add ${path}\n\nFixes the "${label}" check of GitHub Control.`,
    body: [
      `Adds \`${path}\`, so the **${label}** check passes.`,
      '',
      'Opened by GitHub Control from a template of the policy (`templates.' + id + '`). Review the content before merging: it is generic and may need details of this project.',
    ].join('\n'),
  };
}
