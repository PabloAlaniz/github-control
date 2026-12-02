import type { TokenReport } from './github-token';

const API_BASE = import.meta.env.VITE_API_URL || '';

/** Which wizard field a server error is about, when the server says. */
export type SetupField = 'setupCode' | 'storage' | 'token' | 'username' | 'password';

export class SetupError extends Error {
  constructor(message: string, readonly field?: SetupField, readonly status?: number) {
    super(message);
  }
}

async function post<T>(path: string, body: unknown, fallback: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new SetupError('Could not reach the server. Is it still running?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new SetupError(data.error || fallback, data.field, res.status);
  return data;
}

export interface SetupStatus {
  configured: boolean;
  /** False when the server runs with sign-in turned off. */
  authRequired?: boolean;
  /** Present when the server is a demo instance with fictional data. */
  demo?: { readOnly: boolean; resetMinutes: number };
  /** Which sections the wizard has to ask for (absent once configured). */
  needs?: { storage: boolean; github: boolean; admin: boolean };
  storageOptions?: { id: string; label: string; description: string }[];
}

export interface SetupAnswers {
  setupCode: string;
  storage?: { driver: string };
  github?: { token: string; orgs?: string[]; excludedOwners?: string[] };
  admin?: { username: string; password: string };
}

/**
 * Asks the server whether it still needs first-run setup. Any failure counts
 * as "configured": the wizard must never get in the way of a working app.
 */
export async function fetchSetupStatus(): Promise<SetupStatus> {
  try {
    const res = await fetch(`${API_BASE}/api/setup/status`);
    if (!res.ok) return { configured: true, authRequired: true };
    const status = await res.json();
    if (status?.configured === false) return status;
    return { configured: true, authRequired: status?.authRequired !== false, demo: status?.demo };
  } catch {
    return { configured: true, authRequired: true };
  }
}

export function submitSetup(answers: SetupAnswers): Promise<{ githubLogin: string | null }> {
  return post('/api/setup', answers, 'Setup failed');
}

/** Confirms the setup code before the wizard asks for anything else. */
export function verifySetupCode(setupCode: string): Promise<{ ok: true }> {
  return post('/api/setup/verify-code', { setupCode }, 'Could not check the setup code');
}

export interface RepoOwner {
  login: string;
  type: 'User' | 'Organization';
  repos: number;
}

export interface TokenCheck {
  login: string;
  owners: RepoOwner[];
  /** Absent from older servers. */
  token?: TokenReport;
}

/** The accounts a token can see repos of, to choose which ones to sync, and what the token allows. */
export function fetchSetupOwners(setupCode: string, token: string): Promise<TokenCheck> {
  return post('/api/setup/github/owners', { setupCode, token }, 'Could not list the accounts');
}
