import { describe, it, expect } from 'vitest';
import { gitBlobSha } from '@back/lib/loc/github-source';
import { breakdownOf, LOC_METHOD, tallyFiles, type CountedFile } from '@back/lib/loc/tally';

const file = (path: string, language: string, fileClass: CountedFile['class'], code: number, comments = 0, blanks = 0): CountedFile => ({
  path, language, syntax: 'c', class: fileClass,
  counts: { lines: code + comments + blanks, code, comments, blanks },
});

describe('gitBlobSha', () => {
  it('gives the id git gives the same content', async () => {
    // `printf 'hello\n' | git hash-object --stdin` and the empty blob.
    expect(await gitBlobSha(new TextEncoder().encode('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
    expect(await gitBlobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  });
});

describe('tallyFiles', () => {
  const files = [
    file('apps/web/src/a.ts', 'TypeScript', 'code', 100, 20, 10),
    file('apps/web/src/b.ts', 'TypeScript', 'code', 50),
    file('apps/api/main.go', 'Go', 'code', 30, 5),
    file('data/clients.json', 'JSON', 'data', 1000),
    file('package-lock.json', 'JSON', 'generated', 5000),
    file('README.md', 'Markdown', 'docs', 40),
  ];

  it('counts only the code lines of source files as lines of code, and every line as total', () => {
    const { repo } = tallyFiles(files);
    expect(repo.loc).toBe(180);
    expect(repo.fileCount).toBe(3);
    expect(repo.totalLines).toBe(130 + 50 + 35 + 1000 + 5000 + 40);
    expect(repo.byClass).toEqual({ code: 215, data: 1000, generated: 5000, docs: 40 });
    expect(repo.byLanguage.TypeScript).toEqual({ files: 2, code: 150, comments: 20, blanks: 10, other: 0 });
    expect(repo.byLanguage.JSON).toEqual({ files: 2, code: 0, comments: 0, blanks: 0, other: 6000 });
  });

  it('adds up each app by its path', () => {
    const { apps } = tallyFiles(files, ['apps/web', 'apps/api', 'apps/empty']);
    expect(apps.get('apps/web')).toMatchObject({ loc: 150, fileCount: 2, totalLines: 180 });
    expect(apps.get('apps/api')).toMatchObject({ loc: 30, fileCount: 1, totalLines: 35 });
    expect(apps.get('apps/empty')).toMatchObject({ loc: 0, fileCount: 0, totalLines: 0 });
  });

  it('stores the method with the breakdown', () => {
    expect(breakdownOf(tallyFiles(files).repo)).toMatchObject({ method: LOC_METHOD, classes: { code: 215 } });
  });
});
