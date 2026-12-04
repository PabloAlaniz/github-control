import { describe, it, expect } from 'vitest';
import { classifyFile, globMatcher, parseGitAttributes } from '@back/lib/loc/classify';
import { languageOf } from '@back/lib/loc/languages';

const classOf = (path: string, attributes?: string) =>
  classifyFile(path, attributes === undefined ? undefined : parseGitAttributes(attributes))?.class ?? null;

describe('languageOf', () => {
  it('knows languages by extension and by file name', () => {
    expect(languageOf('src/app.tsx')).toMatchObject({ language: 'TypeScript', kind: 'code', syntax: 'c' });
    expect(languageOf('main.PY')).toMatchObject({ language: 'Python', syntax: 'hash' });
    expect(languageOf('Dockerfile')).toMatchObject({ language: 'Dockerfile', kind: 'code' });
    expect(languageOf('deploy/api.dockerfile')).toMatchObject({ language: 'Dockerfile' });
    expect(languageOf('data/x.json')).toMatchObject({ kind: 'data' });
    expect(languageOf('README.md')).toMatchObject({ kind: 'docs' });
  });

  it('counts nothing for unknown or extensionless files', () => {
    expect(languageOf('logo.png')).toBeNull();
    expect(languageOf('.gitignore')).toBeNull();
    expect(languageOf('LICENSE')).toBeNull();
  });
});

describe('classifyFile', () => {
  it('tells code from data and docs', () => {
    expect(classOf('src/index.ts')).toBe('code');
    expect(classOf('tools/reportes/datos/clients.json')).toBe('data');
    expect(classOf('config.yml')).toBe('data');
    expect(classOf('docs/guide.md')).toBe('docs');
  });

  it('leaves out excluded directories entirely', () => {
    expect(classOf('node_modules/x/index.js')).toBeNull();
    expect(classOf('web/dist/app.js')).toBeNull();
    expect(classOf('.github/workflows/ci.yml')).toBeNull();
  });

  it('marks lockfiles and minified or generated files as generated', () => {
    expect(classOf('package-lock.json')).toBe('generated');
    expect(classOf('apps/web/pnpm-lock.yaml')).toBe('generated');
    expect(classOf('public/vendor.min.js')).toBe('generated');
    expect(classOf('api/v1/service.pb.go')).toBe('generated');
    expect(classOf('proto/thing_pb2.py')).toBe('generated');
  });

  it('applies the linguist attributes of .gitattributes, last match winning', () => {
    const attributes = [
      '# data dumps',
      'tools/reportes/datos/** linguist-generated',
      'third_party/** linguist-vendored',
      'site/**/*.js linguist-documentation',
      'src/gen/*.ts linguist-generated=true',
      'src/gen/keep.ts -linguist-generated',
      '*.lock.json linguist-generated text eol=lf',
      'package-lock.json linguist-generated=false',
    ].join('\n');
    expect(classOf('tools/reportes/datos/2025/a.json', attributes)).toBe('generated');
    expect(classOf('third_party/lib/a.c', attributes)).toBe('vendored');
    expect(classOf('site/assets/js/a.js', attributes)).toBe('docs');
    expect(classOf('src/gen/api.ts', attributes)).toBe('generated');
    expect(classOf('src/gen/keep.ts', attributes)).toBe('code');
    expect(classOf('deep/dir/deps.lock.json', attributes)).toBe('generated');
    // An attribute set to false overrides the built-in lockfile rule.
    expect(classOf('package-lock.json', attributes)).toBe('data');
  });
});

describe('globMatcher', () => {
  it('matches names at any depth without a slash, and from the root with one', () => {
    expect(globMatcher('*.json')('a/b/c.json')).toBe(true);
    expect(globMatcher('/build.js')('build.js')).toBe(true);
    expect(globMatcher('/build.js')('sub/build.js')).toBe(false);
    expect(globMatcher('docs/*.md')('docs/a.md')).toBe(true);
    expect(globMatcher('docs/*.md')('docs/x/a.md')).toBe(false);
    expect(globMatcher('docs/**/*.md')('docs/x/y/a.md')).toBe(true);
    expect(globMatcher('docs/**/*.md')('docs/a.md')).toBe(true);
    expect(globMatcher('**/fixtures/**')('a/fixtures/b/c.ts')).toBe(true);
    expect(globMatcher('file?.[jt]s')('file1.ts')).toBe(true);
    expect(globMatcher('file?.[jt]s')('file1.cs')).toBe(false);
  });
});
