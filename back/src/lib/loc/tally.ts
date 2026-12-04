/**
 * Adds up the per-file line counts of a repo (and of each of its apps) into
 * the figures the dashboard shows: lines of code, total lines and a
 * per-language breakdown.
 */
import type { ClassifiedFile, FileClass } from './classify';
import type { LineCounts } from './count';

/** Version of the counting rules. A snapshot's delta is only shown against one counted the same way. */
export const LOC_METHOD = 'lines-v1';

export interface LanguageTally {
  files: number;
  code: number;
  comments: number;
  blanks: number;
  /** Lines in files that are not the repo's own code (data, docs, generated, vendored). */
  other: number;
}

export interface LocTally {
  /** Code lines (no blanks, no comments) of the repo's own source files. */
  loc: number;
  /** Every line of every counted text file. */
  totalLines: number;
  /** Source files behind `loc`. */
  fileCount: number;
  byLanguage: Record<string, LanguageTally>;
  byClass: Partial<Record<FileClass, number>>;
}

export interface CountedFile extends ClassifiedFile {
  counts: LineCounts;
}

export function emptyTally(): LocTally {
  return { loc: 0, totalLines: 0, fileCount: 0, byLanguage: {}, byClass: {} };
}

export function addFile(tally: LocTally, file: CountedFile): void {
  const { counts } = file;
  tally.totalLines += counts.lines;
  tally.byClass[file.class] = (tally.byClass[file.class] ?? 0) + counts.lines;
  const language = (tally.byLanguage[file.language] ??= { files: 0, code: 0, comments: 0, blanks: 0, other: 0 });
  language.files++;
  if (file.class === 'code') {
    tally.loc += counts.code;
    tally.fileCount++;
    language.code += counts.code;
    language.comments += counts.comments;
    language.blanks += counts.blanks;
  } else {
    language.other += counts.lines;
  }
}

/** Totals of the whole repo and of each app (by path prefix). */
export function tallyFiles(files: CountedFile[], appPaths: string[] = []): { repo: LocTally; apps: Map<string, LocTally> } {
  const repo = emptyTally();
  const apps = new Map(appPaths.map((p) => [p, emptyTally()]));
  for (const file of files) {
    addFile(repo, file);
    for (const appPath of appPaths) {
      if (file.path.startsWith(`${appPath}/`)) addFile(apps.get(appPath)!, file);
    }
  }
  return { repo, apps };
}

/** What gets stored as `loc_breakdown`: the counts per language and per class. */
export function breakdownOf(tally: LocTally) {
  return { method: LOC_METHOD, languages: tally.byLanguage, classes: tally.byClass };
}
