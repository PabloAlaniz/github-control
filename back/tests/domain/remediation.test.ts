import { describe, it, expect } from 'vitest';
import {
  DEFAULT_TEMPLATES, fileCheckState, isCommunityFile, renderTemplate, templateErrors, templateVariables, unknownVariables,
} from '@back/domain/remediation';
import { buildPolicy, parsePolicyDocument, serializePolicy } from '@back/domain/policy';
import type { CustomCheck } from '@back/domain/policy';

const CHECKS: CustomCheck[] = [
  { id: 'dependabot', label: 'Dependabot', weight: 5, files: ['.github/dependabot.yml', '.github/dependabot.yaml'] },
  { id: 'no-env', label: 'No .env', weight: 5, forbidden: ['.env'] },
  { id: 'private-only', label: 'Private', weight: 5, files: ['OWNERS'], only: 'private' },
];

describe('templates', () => {
  it('fills in the known variables and leaves unknown ones as they are', () => {
    const vars = templateVariables('acme/api', 'main', new Date('2026-12-05T00:00:00Z'));
    expect(renderTemplate('{{ full_name }} on {{default_branch}}, {{year}} by {{owner}}/{{repo}} {{nope}}', vars))
      .toBe('acme/api on main, 2026 by acme/api {{nope}}');
  });

  it('lists the variables it does not know', () => {
    expect(unknownVariables('{{repo}} {{nope}} {{ nope }} {{other}}')).toEqual(['nope', 'other']);
  });

  it('accepts a template whose path makes the check pass', () => {
    expect(templateErrors('security', { path: '.github/SECURITY.md', content: 'x' }, [])).toEqual([]);
    expect(templateErrors('dependabot', { path: '.github/dependabot.yml', content: 'x' }, CHECKS)).toEqual([]);
  });

  it.each([
    ['a path GitHub does not look at', 'security', 'src/SECURITY.md', /not where GitHub looks/],
    ['a path outside the check', 'dependabot', 'dependabot.yml', /does not match the check's files/],
    ['a check about absent files', 'no-env', '.env', /cannot fix it/],
    ['a check that does not exist', 'nope', 'X.md', /no check with that id/],
  ])('refuses %s', (_label, id, path, message) => {
    expect(templateErrors(id, { path, content: 'x' }, CHECKS)).toEqual([expect.stringMatching(message)]);
  });

  it('refuses unknown variables', () => {
    expect(templateErrors('security', { path: 'SECURITY.md', content: '{{owner}} {{team}}' }, []))
      .toEqual([expect.stringMatching(/unknown variable \{\{team\}\}/)]);
  });

  it('defaults make their own checks pass and use known variables only', () => {
    for (const [id, template] of Object.entries(DEFAULT_TEMPLATES)) expect(templateErrors(id, template, [])).toEqual([]);
  });
});

describe('templates in the policy', () => {
  it('keeps the defaults and adds or replaces with the document', () => {
    const { document, errors } = parsePolicyDocument(`
health:
  checks:
    - { id: dependabot, label: Dependabot, files: [.github/dependabot.yml] }
templates:
  security: { path: .github/SECURITY.md, content: "Mail security@{{owner}}.example" }
  dependabot: { path: .github/dependabot.yml, content: "version: 2" }
`);
    expect(errors).toEqual([]);
    const policy = buildPolicy(document!);
    expect(Object.keys(policy.templates).sort()).toEqual(['contributing', 'dependabot', 'security']);
    expect(policy.templates.security.path).toBe('.github/SECURITY.md');
    // Written out, the document reads back the same.
    expect(buildPolicy(parsePolicyDocument(serializePolicy(policy)).document!).templates).toEqual(policy.templates);
  });

  it.each([
    ['a path that climbs out of the repo', 'templates: { security: { path: ../SECURITY.md, content: x } }', /path/],
    ['an absolute path', 'templates: { security: { path: /SECURITY.md, content: x } }', /path/],
    ['a template for no check', 'templates: { nope: { path: X.md, content: x } }', /no check with that id/],
    ['an unknown key', 'templates: { security: { path: SECURITY.md, content: x, branch: y } }', /Unrecognized key/],
  ])('rejects %s', (_label, yaml, message) => {
    const { document, errors } = parsePolicyDocument(yaml);
    expect(document).toBeNull();
    expect(errors.join('\n')).toMatch(message);
  });
});

describe('fileCheckState', () => {
  const repo = (paths: string[], extra: { isPrivate?: boolean; license?: string | null } = {}) =>
    ({ paths, isPrivate: false, ...extra });

  it('finds community files where GitHub looks for them', () => {
    expect(fileCheckState('security', [], repo(['docs/security.md']))).toBe('passing');
    expect(fileCheckState('security', [], repo(['src/SECURITY.md']))).toBe('missing');
    expect(isCommunityFile('.github/CODEOWNERS', 'codeowners')).toBe(true);
  });

  it('counts a license GitHub detected without a file', () => {
    expect(fileCheckState('license', [], repo([], { license: 'MIT' }))).toBe('passing');
    expect(fileCheckState('license', [], repo([]))).toBe('missing');
  });

  it('skips public-only files in private repos and respects "only" in custom checks', () => {
    expect(fileCheckState('security', [], repo([], { isPrivate: true }))).toBe('not_applicable');
    expect(fileCheckState('codeowners', [], repo([], { isPrivate: true }))).toBe('missing');
    expect(fileCheckState('private-only', CHECKS, repo([]))).toBe('not_applicable');
  });

  it('runs custom file checks and knows nothing of other ones', () => {
    expect(fileCheckState('dependabot', CHECKS, repo(['.github/dependabot.yaml']))).toBe('passing');
    expect(fileCheckState('dependabot', CHECKS, repo(['README.md']))).toBe('missing');
    expect(fileCheckState('no-env', CHECKS, repo([]))).toBeNull();
  });
});
