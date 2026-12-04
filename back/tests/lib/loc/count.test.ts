import { describe, it, expect } from 'vitest';
import { countLines, isBinary } from '@back/lib/loc/count';

const lines = (...rows: string[]) => rows.join('\n');

describe('countLines', () => {
  it('splits code, comments and blanks in a C-style file', () => {
    const source = lines(
      '// header comment',
      'import x from "y";',
      '',
      '/* a block',
      '   that spans',
      '',
      '   lines */',
      'const a = 1; // trailing comment is still code',
      '/* inline */ const b = 2;',
      '   ',
      'export {};',
    );
    expect(countLines(source, 'c')).toEqual({ lines: 11, code: 4, comments: 4, blanks: 3 });
  });

  it('does not take comment markers inside strings for comments', () => {
    const source = lines(
      'const url = "http://example.com";',
      "const glob = 'src/*';",
      'const after = 1;',
      'const tpl = `a /* not',
      'a comment */`;',
    );
    expect(countLines(source, 'c')).toEqual({ lines: 5, code: 5, comments: 0, blanks: 0 });
  });

  it('handles escaped quotes inside strings', () => {
    expect(countLines('const s = "a \\" // b";\n// real comment\n', 'c'))
      .toEqual({ lines: 2, code: 1, comments: 1, blanks: 0 });
  });

  it('counts hash comments, and keeps # inside strings and docstrings as code', () => {
    const source = lines(
      '#!/usr/bin/env python',
      '# comment',
      'def f():',
      '    """Docstring with # inside',
      '    still the docstring"""',
      '    return "#not a comment"',
    );
    expect(countLines(source, 'hash')).toEqual({ lines: 6, code: 4, comments: 2, blanks: 0 });
  });

  it('knows SQL, XML, Lua and Haskell comments', () => {
    expect(countLines('-- c\nSELECT 1; /* x */\n/* y\n*/', 'sql')).toEqual({ lines: 4, code: 1, comments: 3, blanks: 0 });
    expect(countLines('<!-- c -->\n<div>\n<!--\nx\n-->', 'xml')).toEqual({ lines: 5, code: 1, comments: 4, blanks: 0 });
    expect(countLines('--[[ block\nstill ]]\n-- line\nprint(1)', 'lua')).toEqual({ lines: 4, code: 1, comments: 3, blanks: 0 });
    expect(countLines('{- block -}\n-- line\nmain = 1', 'haskell')).toEqual({ lines: 3, code: 1, comments: 2, blanks: 0 });
  });

  it('counts every non-blank line of a plain file as code', () => {
    expect(countLines('{\n  "a": "// b"\n\n}\n', 'plain')).toEqual({ lines: 4, code: 3, comments: 0, blanks: 1 });
  });

  it('counts a last line without a newline, and no extra line after a final newline', () => {
    expect(countLines('a\nb', 'plain').lines).toBe(2);
    expect(countLines('a\nb\n', 'plain').lines).toBe(2);
    expect(countLines('a\r\nb\r\n', 'plain')).toEqual({ lines: 2, code: 2, comments: 0, blanks: 0 });
    expect(countLines('', 'c')).toEqual({ lines: 0, code: 0, comments: 0, blanks: 0 });
    expect(countLines('\n', 'c')).toEqual({ lines: 1, code: 0, comments: 0, blanks: 1 });
  });

  it('reads bytes as UTF-8 and counts binary content as nothing', () => {
    expect(countLines(new TextEncoder().encode('ñandú\n// é\n'), 'c')).toEqual({ lines: 2, code: 1, comments: 1, blanks: 0 });
    const binary = new Uint8Array([0x89, 0x50, 0x00, 0x0a, 0x41]);
    expect(isBinary(binary)).toBe(true);
    expect(countLines(binary, 'plain')).toEqual({ lines: 0, code: 0, comments: 0, blanks: 0 });
  });
});
