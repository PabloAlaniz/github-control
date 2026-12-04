/**
 * Counts the lines of one file the way tokei does: each line is code,
 * comment or blank. A line with any code on it is code, even when it also
 * holds a comment; a line inside a block comment is a comment.
 *
 * Strings are tracked so that comment markers inside them ("http://...",
 * "src/*") are not taken for comments. Pure: no I/O, same result on Node and
 * on Workers.
 */
import { SYNTAXES, type Syntax } from './languages';

export interface LineCounts {
  /** Every line; equals code + comments + blanks. */
  lines: number;
  code: number;
  comments: number;
  blanks: number;
}

export const ZERO_COUNTS: LineCounts = { lines: 0, code: 0, comments: 0, blanks: 0 };

/** Bytes inspected for a NUL, the sign of a binary file (as git does). */
const BINARY_SNIFF_BYTES = 8000;

export function isBinary(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, BINARY_SNIFF_BYTES);
  for (let i = 0; i < end; i++) if (bytes[i] === 0) return true;
  return false;
}

const decoder = new TextDecoder('utf-8');

/** Line counts of a file's content. Binary content counts as nothing. */
export function countLines(content: Uint8Array | string, syntax: Syntax): LineCounts {
  if (typeof content !== 'string') {
    if (isBinary(content)) return { ...ZERO_COUNTS };
    content = decoder.decode(content);
  }
  if (content.length === 0) return { ...ZERO_COUNTS };

  const rules = SYNTAXES[syntax];
  const lines = content.split('\n');
  // A final newline ends the last line; it does not start another.
  if (lines[lines.length - 1] === '') lines.pop();

  const counts: LineCounts = { lines: lines.length, code: 0, comments: 0, blanks: 0 };
  /** Closing marker of the block comment or multi-line string the previous line left open. */
  let openComment: string | null = null;
  let openString: string | null = null;

  for (const raw of lines) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    let hasCode = false;
    let hasComment = false;
    let i = 0;

    while (i < line.length) {
      if (openComment !== null) {
        const end = line.indexOf(openComment, i);
        if (line.slice(i, end === -1 ? line.length : end).trim()) hasComment = true;
        if (end === -1) { i = line.length; break; }
        hasComment = true;
        i = end + openComment.length;
        openComment = null;
        continue;
      }

      if (openString !== null) {
        hasCode = true;
        const close = findClosingQuote(line, i, openString);
        if (close === -1) { i = line.length; break; }
        i = close + openString.length;
        openString = null;
        continue;
      }

      const ch = line[i];
      if (ch === ' ' || ch === '\t') { i++; continue; }

      const block = rules.block.find(([start]) => line.startsWith(start, i));
      if (block) {
        hasComment = true;
        openComment = block[1];
        i += block[0].length;
        continue;
      }
      if (rules.line.some((marker) => line.startsWith(marker, i))) {
        hasComment = true;
        break;
      }
      const quote = rules.quotes.find((q) => line.startsWith(q, i));
      if (quote) {
        hasCode = true;
        openString = quote;
        i += quote.length;
        continue;
      }
      hasCode = true;
      i++;
    }

    // Only some strings may span lines.
    if (openString !== null && !rules.multiline.includes(openString)) openString = null;

    if (hasCode) counts.code++;
    else if (hasComment) counts.comments++;
    else counts.blanks++;
  }
  return counts;
}

/** Index of the quote that closes a string opened before `from`, skipping escaped ones; -1 if none on this line. */
function findClosingQuote(line: string, from: number, quote: string): number {
  for (let i = from; i < line.length; i++) {
    if (line[i] === '\\') { i++; continue; }
    if (line.startsWith(quote, i)) return i;
  }
  return -1;
}
