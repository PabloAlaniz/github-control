/**
 * Where the line counter gets file contents from GitHub: the repo tree (the
 * blob id of every file), single blobs by id, and the whole tarball when many
 * files are new. Every file read is identified by its git blob id, so counts
 * can be cached by content.
 */
import { createTarDecoder } from 'modern-tar';

export interface TreeFile {
  path: string;
  sha: string;
  size: number;
}

export interface RepoTree {
  /**
   * The id GitHub gives the tree read at a branch (the head commit's id).
   * The same id means the same files; a new commit gives a new one.
   */
  sha: string;
  /** GitHub cuts trees over 100,000 entries; a cut tree lists only part of the files. */
  truncated: boolean;
  files: TreeFile[];
}

/** A repo with no commits has no tree. */
export class EmptyRepoError extends Error {
  constructor(fullName: string) {
    super(`${fullName} has no commits`);
    this.name = 'EmptyRepoError';
  }
}

const API = 'https://api.github.com';

function headers(token: string, accept = 'application/vnd.github+json'): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'User-Agent': 'github-control', Accept: accept };
}

async function failure(res: Response, what: string): Promise<Error> {
  const body = await res.text().catch(() => '');
  return new Error(`${what} failed: ${res.status} ${body.slice(0, 200)}`);
}

export async function fetchTree(token: string, fullName: string, ref: string): Promise<RepoTree> {
  const res = await fetch(`${API}/repos/${fullName}/git/trees/${encodeURIComponent(ref)}?recursive=1`, {
    headers: headers(token),
  });
  // 409: "Git Repository is empty".
  if (res.status === 409) throw new EmptyRepoError(fullName);
  if (!res.ok) throw await failure(res, `Tree of ${fullName}`);
  const data = await res.json() as {
    sha: string; truncated: boolean; tree: { path: string; type: string; sha: string; size?: number }[];
  };
  return {
    sha: data.sha,
    truncated: data.truncated,
    files: data.tree
      .filter((entry) => entry.type === 'blob')
      .map((entry) => ({ path: entry.path, sha: entry.sha, size: entry.size ?? 0 })),
  };
}

/** The raw bytes of one blob. */
export async function fetchBlob(token: string, fullName: string, sha: string): Promise<Uint8Array> {
  const res = await fetch(`${API}/repos/${fullName}/git/blobs/${sha}`, {
    headers: headers(token, 'application/vnd.github.raw'),
  });
  if (!res.ok) throw await failure(res, `Blob ${sha} of ${fullName}`);
  return new Uint8Array(await res.arrayBuffer());
}

const encoder = new TextEncoder();

/** The id git gives a file's content: SHA-1 of "blob <size>\0" followed by the bytes. */
export async function gitBlobSha(bytes: Uint8Array): Promise<string> {
  const header = encoder.encode(`blob ${bytes.length}\0`);
  const buffer = new Uint8Array(header.length + bytes.length);
  buffer.set(header);
  buffer.set(bytes, header.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', buffer));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Streams the repo's tarball at `ref` and hands over each file the caller
 * wants (by path), with its content and blob id. Files are read one at a
 * time, so memory holds one file, not the archive.
 */
export async function streamTarball(
  token: string,
  fullName: string,
  ref: string,
  wants: (path: string) => boolean,
  onFile: (file: { path: string; sha: string; bytes: Uint8Array }) => Promise<void> | void,
): Promise<void> {
  const res = await fetch(`${API}/repos/${fullName}/tarball/${encodeURIComponent(ref)}`, {
    headers: headers(token), redirect: 'follow',
  });
  if (!res.ok || !res.body) throw await failure(res, `Tarball of ${fullName}`);

  const entries = res.body
    .pipeThrough(new DecompressionStream('gzip'))
    .pipeThrough(createTarDecoder());

  for await (const entry of entries) {
    // Entries are prefixed with "{owner}-{repo}-{sha}/".
    const name = entry.header.name;
    const path = name.slice(name.indexOf('/') + 1);
    if (entry.header.type !== 'file' || !path || !wants(path)) {
      await drain(entry.body);
      continue;
    }
    const bytes = await readAll(entry.body);
    await onFile({ path, sha: await gitBlobSha(bytes), bytes });
  }
}

async function drain(body: ReadableStream<Uint8Array>): Promise<void> {
  const reader = body.getReader();
  while (!(await reader.read()).done) { /* skip */ }
}

async function readAll(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
