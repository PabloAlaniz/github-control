import { describe, expect, it } from 'vitest';
import { assertUsable, describeToken, parseExpiration } from '../../../src/lib/github/token-info';

const headers = (values: Record<string, string>) => new Headers(values);

describe('describeToken', () => {
  it('lists the required scopes a classic token lacks', () => {
    const info = describeToken('ghp_x', 'octocat', headers({ 'x-oauth-scopes': 'repo, workflow' }));
    expect(info).toMatchObject({ login: 'octocat', kind: 'classic', scopes: ['repo', 'workflow'], missingScopes: ['read:org'] });
  });

  it('counts write:org and admin:org as read:org', () => {
    expect(describeToken('ghp_x', 'o', headers({ 'x-oauth-scopes': 'repo, admin:org, workflow' })).missingScopes).toEqual([]);
  });

  it('recognises fine-grained tokens, which report no scopes', () => {
    const info = describeToken('github_pat_x', 'o', headers({}));
    expect(info).toMatchObject({ kind: 'fine-grained', scopes: null, missingScopes: [] });
  });

  it('reads the expiration date', () => {
    const info = describeToken('ghp_x', 'o', headers({
      'x-oauth-scopes': 'repo', 'github-authentication-token-expiration': '2027-03-12 10:00:00 UTC',
    }));
    expect(info.expiresAt).toBe('2027-03-12T10:00:00.000Z');
  });
});

describe('parseExpiration', () => {
  it('accepts UTC and numeric offsets, and nothing else', () => {
    expect(parseExpiration('2027-03-12 10:00:00 -0700')).toBe('2027-03-12T17:00:00.000Z');
    expect(parseExpiration(null)).toBeNull();
    expect(parseExpiration('soon')).toBeNull();
  });
});

describe('assertUsable', () => {
  it('rejects a classic token without repo, and accepts one missing only the optional scopes', () => {
    expect(() => assertUsable(describeToken('ghp_x', 'o', headers({ 'x-oauth-scopes': 'read:org' })))).toThrow(/repo/);
    expect(() => assertUsable(describeToken('ghp_x', 'o', headers({ 'x-oauth-scopes': 'repo' })))).not.toThrow();
    expect(() => assertUsable(describeToken('github_pat_x', 'o', headers({})))).not.toThrow();
  });
});
