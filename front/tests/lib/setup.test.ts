import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchSetupStatus, submitSetup, verifySetupCode } from '@/lib/setup';

const respond = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue({ ok: status >= 200 && status < 300, status, json: async () => body });

afterEach(() => vi.unstubAllGlobals());

describe('fetchSetupStatus', () => {
  it('returns the wizard data while the server is not configured', async () => {
    const status = { configured: false, needs: { storage: true, github: true, admin: true }, storageOptions: [] };
    vi.stubGlobal('fetch', respond(200, status));
    expect(await fetchSetupStatus()).toEqual(status);
  });

  it('treats errors, odd payloads and network failures as configured', async () => {
    vi.stubGlobal('fetch', respond(401, { error: 'nope' }));
    expect(await fetchSetupStatus()).toEqual({ configured: true, authRequired: true });
    vi.stubGlobal('fetch', respond(200, { hello: 'world' }));
    expect(await fetchSetupStatus()).toEqual({ configured: true, authRequired: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await fetchSetupStatus()).toEqual({ configured: true, authRequired: true });
    vi.stubGlobal('fetch', respond(200, { configured: true, authRequired: false }));
    expect(await fetchSetupStatus()).toEqual({ configured: true, authRequired: false });
  });
});

describe('submitSetup', () => {
  it('posts the answers and returns the result', async () => {
    const fetchMock = respond(200, { ok: true, githubLogin: 'octocat' });
    vi.stubGlobal('fetch', fetchMock);
    const answers = { setupCode: 'c', storage: { driver: 'json' } };
    expect(await submitSetup(answers)).toMatchObject({ githubLogin: 'octocat' });
    expect(fetchMock).toHaveBeenCalledWith('/api/setup', expect.objectContaining({
      method: 'POST', body: JSON.stringify(answers),
    }));
  });

  it('raises the server message with the field it belongs to', async () => {
    vi.stubGlobal('fetch', respond(400, { error: 'Password must be at least 8 characters', field: 'password' }));
    await expect(submitSetup({ setupCode: 'c' })).rejects.toMatchObject({
      message: 'Password must be at least 8 characters', field: 'password', status: 400,
    });
  });

  it('says so when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(submitSetup({ setupCode: 'c' })).rejects.toThrow('Could not reach the server');
  });
});

describe('verifySetupCode', () => {
  it('posts the code and raises a rejection', async () => {
    const fetchMock = respond(403, { error: 'That is not the current setup code.', field: 'setupCode' });
    vi.stubGlobal('fetch', fetchMock);
    await expect(verifySetupCode('nope')).rejects.toMatchObject({ field: 'setupCode' });
    expect(fetchMock).toHaveBeenCalledWith('/api/setup/verify-code', expect.objectContaining({
      body: JSON.stringify({ setupCode: 'nope' }),
    }));
  });
});
