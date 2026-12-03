/**
 * Who wrote a change: a person by hand, a person with an AI assistant, an
 * autonomous agent, or a bot. Decided from what git and GitHub record (commit
 * trailers, co-authors, branch names, the pull request body), with rules the
 * policy can extend, so it works for any repo without a script of its own.
 *
 * Pure: no storage or HTTP imports.
 */

export const AUTHORSHIP_CLASSES = ['autonomous', 'assisted', 'manual', 'bot'] as const;
export type AuthorshipClass = (typeof AUTHORSHIP_CLASSES)[number];

/** The rules a policy can set (see `attribution` in domain/policy.ts). */
export interface AttributionRules {
  /** Trailer keys whose value names the agent that made the change, e.g. `Agent: reviewer`. */
  agentTrailers: string[];
  /** Branch prefix → agent, for agents that do not write a trailer. */
  branchAgents: Record<string, string>;
  /** Extra patterns (regular expressions, case ignored) that mark a change as AI-assisted. */
  aiMarkers: string[];
}

export const DEFAULT_ATTRIBUTION: AttributionRules = { agentTrailers: ['Agent'], branchAgents: {}, aiMarkers: [] };

/** What is known about a change: a commit on the default branch or a pull request. */
export interface ChangeFacts {
  /** Commit message(s): every commit of a pull request, joined. */
  message: string;
  branch?: string | null;
  /** Pull request title and body. Read for AI marks only, never for the agent trailer. */
  prText?: string | null;
  authorLogin?: string | null;
  authorName?: string | null;
  authorIsBot?: boolean;
}

export interface Authorship {
  class: AuthorshipClass;
  /** The agent, for autonomous changes. */
  agent: string | null;
  /** The model named in a co-author trailer, e.g. "Opus 5.5". */
  model: string | null;
}

/** Co-authors and links that AI coding tools add on their own. */
const BUILTIN_AI_MARKERS = [
  String.raw`co-authored-by:\s*(claude|copilot|codex|cursor|gemini|devin|openai|chatgpt|aider|jules)`,
  String.raw`claude\.ai/code`,
  String.raw`generated with \[?claude`,
  String.raw`claude-session:`,
];

/** Branch prefixes that AI coding tools use for the branches they open. */
const AI_BRANCH_PREFIXES = ['claude/', 'codex/', 'copilot/', 'cursor/', 'devin/', 'jules/'];

/** Git author names of AI agents committing as themselves. */
const AI_AUTHOR = /^(claude|copilot|codex|cursor|devin|jules)\b/i;

const MODEL = /co-authored-by:\s*claude ((?:opus|sonnet|haiku|fable)[ -][\d.]+)/i;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Ready-to-use form of the rules: compile once, classify many. */
export interface CompiledRules {
  trailer: RegExp | null;
  branchAgents: [string, string][];
  markers: RegExp;
}

export function compileRules(rules: AttributionRules = DEFAULT_ATTRIBUTION): CompiledRules {
  const keys = rules.agentTrailers.map((key) => key.trim()).filter(Boolean);
  const extra = rules.aiMarkers.filter((marker) => isValidPattern(marker));
  return {
    trailer: keys.length ? new RegExp(`^(?:${keys.map(escape).join('|')}):[ \\t]*([\\w.-]+)[ \\t]*$`, 'im') : null,
    // Longest prefix first, so `feat/ui/` wins over `feat/`.
    branchAgents: Object.entries(rules.branchAgents).sort(([a], [b]) => b.length - a.length),
    markers: new RegExp([...BUILTIN_AI_MARKERS, ...extra].map((m) => `(?:${m})`).join('|'), 'i'),
  };
}

export function isValidPattern(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return pattern.length > 0;
  } catch {
    return false;
  }
}

export function isBotLogin(login: string | null | undefined): boolean {
  return !!login && /\[bot\]$/i.test(login);
}

/** True when the git author is an AI agent rather than a person. */
export function isAgentAuthor(facts: Pick<ChangeFacts, 'authorName' | 'authorLogin'>): boolean {
  return AI_AUTHOR.test(facts.authorName ?? '') || AI_AUTHOR.test(facts.authorLogin ?? '');
}

export function extractModel(text: string): string | null {
  const match = MODEL.exec(text);
  if (!match) return null;
  const [family, version] = match[1].split(/[ -]/);
  return `${family[0].toUpperCase()}${family.slice(1).toLowerCase()} ${version}`;
}

/** The first rule that matches decides. */
export function classifyChange(facts: ChangeFacts, rules: CompiledRules): Authorship {
  const model = extractModel(`${facts.message}\n${facts.prText ?? ''}`);
  const branch = facts.branch ?? '';

  const trailer = rules.trailer?.exec(facts.message);
  if (trailer) return { class: 'autonomous', agent: trailer[1].toLowerCase(), model };

  const byBranch = rules.branchAgents.find(([prefix]) => branch.startsWith(prefix));
  if (byBranch) return { class: 'autonomous', agent: byBranch[1], model };

  const marked = rules.markers.test(facts.message) || rules.markers.test(facts.prText ?? '')
    || AI_BRANCH_PREFIXES.some((prefix) => branch.startsWith(prefix)) || isAgentAuthor(facts);
  if (marked) return { class: 'assisted', agent: null, model };

  if (facts.authorIsBot || isBotLogin(facts.authorLogin)) return { class: 'bot', agent: null, model };
  return { class: 'manual', agent: null, model };
}
