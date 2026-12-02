import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeReadmeSections, calculateDocsQuality } from '../github/detection';
import type { DocsQuality } from '../../types';
import type { AnalyzerInput, Analyzer } from './types';

interface ReadmeResult {
  hasReadme: boolean;
  readmeLines: number;
  docsQuality: DocsQuality;
  docsMissing: string[];
  docsFileCount: number;
}

async function readReadme(input: AnalyzerInput, readmePath: string): Promise<string | null> {
  if (input.cloneDir) {
    try {
      return readFileSync(join(input.cloneDir, readmePath), 'utf-8');
    } catch {
      return null;
    }
  }
  if (input.readFile) {
    try {
      return await input.readFile(readmePath);
    } catch {
      return null;
    }
  }
  return null;
}

/** Grades a README by its sections. Unreadable content grades as an empty README. */
export function gradeReadme(hasReadme: boolean, content: string | null, paths: string[]) {
  if (!hasReadme) return { docsQuality: 'missing' as DocsQuality, docsMissing: [] as string[] };
  const sections = analyzeReadmeSections(content ?? '', paths);
  return { docsQuality: calculateDocsQuality(true, sections), docsMissing: sections.missing as string[] };
}

export const analyzeReadme: Analyzer<ReadmeResult> = async (input: AnalyzerInput): Promise<ReadmeResult> => {
  const readmePath = input.paths.find(p => p.toLowerCase() === 'readme.md');
  const hasReadme = !!readmePath;

  const content = readmePath ? await readReadme(input, readmePath) : null;
  const readmeLines = content ? content.split('\n').length : 0;

  const docsFileCount = input.paths.filter(
    p => p.startsWith('docs/') && p.endsWith('.md'),
  ).length;

  return { hasReadme, readmeLines, docsFileCount, ...gradeReadme(hasReadme, content, input.paths) };
};
