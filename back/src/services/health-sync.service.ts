import type { AppContext } from '../application/context';
import { ACTIONS } from '../domain/activity';
import { getOctokit, readRepoFile } from '../lib/github';
import { runPipeline, runAppPipeline } from '../lib/analyzers/pipeline';
import { enrichFromGitHub } from '../lib/analyzers/github-enricher';
import type { PipelineResult } from '../lib/analyzers/types';
import type { SnapshotInput } from '../lib/metrics/types';
import { appSlugify } from '../lib/slugify';
import { LOC_METHOD } from '../lib/loc/tally';

export interface HealthSyncResult {
  health: Record<string, unknown>;
  metadata: { size_kb: number; topics: string[]; license: string | null; is_fork: boolean };
  apps: { detected: number; synced: number };
}

/**
 * Full repo health sync using the unified analyzer pipeline.
 *
 * Lines are not counted here: the sync records the tree it saw, and the line
 * counter (loc-sync.service) recounts the repo in the background when that
 * tree changes. The snapshot takes the latest counts already stored.
 */
export async function syncRepoHealth(
  ctx: AppContext,
  owner: string,
  repo: string,
  actor: { type: string; name: string } = { type: 'user', name: 'manual_sync' },
): Promise<HealthSyncResult> {
  const fullName = `${owner}/${repo}`;

  const row = await ctx.storage.repos.getLanguage(fullName);
  if (!row) throw new NotFoundError('Repo not found in database');

  // Fetch file tree from GitHub API (paths source for analyzers)
  const octokit = getOctokit(ctx.config);
  const { data: repoData } = await octokit.repos.get({ owner, repo });
  const { data: treeData } = await octokit.git.getTree({
    owner, repo, tree_sha: repoData.default_branch, recursive: 'true',
  });
  const tree = treeData.tree;
  const paths = tree.map(item => item.path || '');

  // No clone here: analyzers read the files they need (the README) through the API.
  const readFile = (path: string) => readRepoFile(octokit, owner, repo, path, repoData.default_branch);

  // Run the unified pipeline (same functions as batch sync)
  const result = await runPipeline({
    paths,
    language: repoData.language,
    readFile,
  });

  // Enrich with GitHub API metadata
  const metadata = await enrichFromGitHub(octokit, owner, repo);

  // Update repo health (pipeline results)
  await ctx.storage.health.updateRepoHealth(fullName, result, result.stack, result.docsQuality, {
    size: metadata.repo_size_kb,
    default_branch: metadata.default_branch,
    topics: metadata.topics,
    license: metadata.license_key ? { key: metadata.license_key, name: metadata.license_name ?? '' } : null,
    homepage: metadata.homepage,
    fork: metadata.is_fork,
    parent: metadata.parent_repo ? { full_name: metadata.parent_repo } : null,
    has_issues: metadata.has_issues,
    has_projects: metadata.has_projects,
    has_wiki: metadata.has_wiki,
    has_pages: metadata.has_pages,
    has_discussions: metadata.has_discussions,
    subscribers_count: metadata.subscribers_count,
    is_template: metadata.is_template,
  }, treeData.sha);

  // Write daily snapshot to repo_metrics_history (non-fatal)
  try {
    const lines = await ctx.storage.repos.getRepo(fullName);
    const counted = Boolean(lines?.loc_counted_at);
    const snapshotInput: SnapshotInput = {
      repoId: row.id,
      fullName,
      code: {
        sizeKb: metadata.repo_size_kb,
        fileCount: lines?.file_count ?? null,
        loc: lines?.loc ?? null,
        totalLines: lines?.total_lines ?? null,
        // Counts from before the line counter existed are not comparable with its own.
        method: counted ? LOC_METHOD : null,
      },
      github: {
        stars: metadata.stars, forks: metadata.forks, watchers: metadata.watchers,
        subscribersCount: metadata.subscribers_count, openIssues: metadata.open_issues,
      },
      health: {
        hasCi: result.hasCi, hasTests: result.hasTests, hasReadme: result.hasReadme,
        readmeLines: result.readmeLines, hasGitignore: result.hasGitignore ?? false,
        hasRoadmap: result.hasRoadmap ?? false, docsFileCount: result.docsFileCount ?? 0,
        docsQuality: result.docsQuality ?? 'missing',
      },
      meta: {
        language: metadata.language, isPrivate: metadata.is_private,
        isArchived: metadata.is_archived, isFork: metadata.is_fork,
        isTemplate: metadata.is_template, defaultBranch: metadata.default_branch,
      },
    };
    await ctx.storage.metrics.upsertSnapshot(snapshotInput);
  } catch (snapshotErr: any) {
    console.warn(`Snapshot write failed for ${fullName}:`, snapshotErr.message);
  }

  await ctx.storage.activity.logActivity({
    action: ACTIONS.HEALTH_UPDATE,
    entityType: 'repo',
    entityId: fullName,
    fieldChanged: 'health_metrics',
    newValue: 'Synced health and metadata',
    actorType: actor.type,
    actorName: actor.name,
    metadata: {
      hasReadme: result.hasReadme, hasCi: result.hasCi, hasTests: result.hasTests,
      docsQuality: result.docsQuality, repoSizeKb: metadata.repo_size_kb,
    },
  });

  // Auto-detect and sync monorepo apps (non-fatal, per-app)
  const appsResult = { detected: 0, synced: 0 };
  if (result.isMonorepo && result.apps.length > 0) {
    appsResult.detected = result.apps.length;

    for (const app of result.apps) {
      try {
        const slug = appSlugify(fullName, app.appName);
        await ctx.storage.apps.upsertApp({
          repo_full_name: fullName,
          app_path: app.appPath,
          app_name: app.appName,
          slug,
          stack: app.stack || null,
          detection_source: app.detectionSource,
        });

        // Run per-app pipeline scoped to app path
        const appResult = await runAppPipeline({ paths, language: null, readFile }, app.appPath);

        await ctx.storage.apps.updateAppHealth(slug, {
          hasCi: appResult.hasCi ?? false,
          hasTests: appResult.hasTests ?? false,
          hasReadme: appResult.hasReadme ?? false,
          readmeLines: appResult.readmeLines ?? 0,
          stack: appResult.stack ?? null,
          docsQuality: appResult.docsQuality ?? 'missing',
          docsMissing: appResult.docsMissing ?? [],
        }, {
          hasUnitTests: appResult.hasUnitTests ?? false,
          hasIntegrationTests: appResult.hasIntegrationTests ?? false,
          hasE2eTests: appResult.hasE2eTests ?? false,
          hasLintConfig: appResult.hasLintConfig ?? false,
          hasTypeChecking: appResult.hasTypeChecking ?? false,
          hasSecurityScan: appResult.hasSecurityScan ?? false,
          hasPerfTests: appResult.hasPerfTests ?? false,
          testFramework: appResult.testFramework ?? null,
          e2eFramework: appResult.e2eFramework ?? null,
          lintTool: appResult.lintTool ?? null,
        });
        appsResult.synced++;
      } catch (appError: any) {
        console.warn(`App sync failed for ${fullName}/${app.appName}:`, appError.message);
      }
    }

    // Prune apps no longer detected in the repo
    const detectedSlugs = result.apps.map(a => appSlugify(fullName, a.appName));
    try {
      await ctx.storage.apps.deleteStaleApps(fullName, detectedSlugs);
    } catch (err: any) {
      console.warn(`Stale app cleanup failed for ${fullName}:`, err.message);
    }
  }

  return {
    health: { ...result, stack: result.stack, docsQuality: result.docsQuality },
    metadata: {
      size_kb: metadata.repo_size_kb,
      topics: metadata.topics,
      license: metadata.license_key,
      is_fork: metadata.is_fork,
    },
    apps: appsResult,
  };
}

/** Sync health for a single app (used by repo-apps routes). */
export async function syncAppHealth(
  ctx: AppContext,
  owner: string,
  repo: string,
  appPath: string,
  slug: string,
  preloadedTree?: any[],
) {
  const octokit = getOctokit(ctx.config);

  // Get tree from preloaded data or fetch fresh
  let paths: string[];
  let ref: string | undefined;
  if (preloadedTree) {
    paths = preloadedTree.map((item: any) => item.path || '');
  } else {
    const { data: repoData } = await octokit.repos.get({ owner, repo });
    ref = repoData.default_branch;
    const { data: treeData } = await octokit.git.getTree({
      owner, repo, tree_sha: repoData.default_branch, recursive: 'true',
    });
    paths = treeData.tree.map(item => item.path || '');
  }

  // Run pipeline scoped to app path
  const readFile = (path: string) => readRepoFile(octokit, owner, repo, path, ref);
  const appResult = await runAppPipeline({ paths, language: null, readFile }, appPath);

  const health = {
    hasCi: appResult.hasCi ?? false,
    hasTests: appResult.hasTests ?? false,
    hasReadme: appResult.hasReadme ?? false,
    readmeLines: appResult.readmeLines ?? 0,
    stack: appResult.stack ?? null,
    docsQuality: appResult.docsQuality ?? 'missing',
    docsMissing: appResult.docsMissing ?? [],
  };

  await ctx.storage.apps.updateAppHealth(slug, health, {
    hasUnitTests: appResult.hasUnitTests ?? false,
    hasIntegrationTests: appResult.hasIntegrationTests ?? false,
    hasE2eTests: appResult.hasE2eTests ?? false,
    hasLintConfig: appResult.hasLintConfig ?? false,
    hasTypeChecking: appResult.hasTypeChecking ?? false,
    hasSecurityScan: appResult.hasSecurityScan ?? false,
    hasPerfTests: appResult.hasPerfTests ?? false,
    testFramework: appResult.testFramework ?? null,
    e2eFramework: appResult.e2eFramework ?? null,
    lintTool: appResult.lintTool ?? null,
  });

  return health;
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}
