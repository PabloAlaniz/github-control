// Barrel re-export — preserves backward compat for `@back/lib/github` imports
export { getOctokit } from './client';
export { getAuthenticatedUser, getViewerLogin, getReposWithMetrics, listOwners, getRepoDetails, getRepoReadme, readRepoFile, decodeBase64Utf8, archiveRepo, getAllOpenPRs } from './repos';
export { checkRepoHealth, getRepoTree, checkAppHealth, countFileLines, computeCodeMetrics, countLocFromTarball } from './health';
export type { CodeMetrics, TarballLocResult } from './health';
export type { TestingMetadata, DocsQuality, ReadmeSection, ReadmeSections } from './detection';
export { detectAllTestingMetadata, calculateDocsQuality, analyzeReadmeSections, ESSENTIAL_SECTIONS, RECOMMENDED_SECTIONS, isCodeFile, isExcludedPath, CODE_EXTENSIONS, EXCLUDED_DIRS } from './detection';
export type { DetectedApp } from './apps';
export { detectRepoApps } from './apps';
export type { BranchCiStatus, CiCheck } from './workflows';
export { getBranchCiStatus, combineChecks, toCiStatusInput } from './workflows';
