import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ATTRIBUTION, classifyChange, compileRules, extractModel, isAgentAuthor, isBotLogin,
} from '@back/domain/authorship';

const defaults = compileRules();
const classify = (facts: Parameters<typeof classifyChange>[0], rules = defaults) => classifyChange(facts, rules);

describe('authorship', () => {
  it('names the agent from the trailer, whatever its case and spacing', () => {
    expect(classify({ message: 'feat: x\n\nAgent: Reviewer' })).toEqual({ class: 'autonomous', agent: 'reviewer', model: null });
    expect(classify({ message: 'fix: y\n\nagent:   night-shift  \n' })).toMatchObject({ agent: 'night-shift' });
    // Not a trailer: in the middle of a line.
    expect(classify({ message: 'docs: the Agent: field' }).class).toBe('manual');
  });

  it('reads the trailer keys the policy names (a project-specific one, e.g. Foodamine-Agent)', () => {
    const rules = compileRules({ ...DEFAULT_ATTRIBUTION, agentTrailers: ['Foodamine-Agent'] });
    const message = 'feat(x): y (#2267)\n\nFoodamine-Agent: sommelier\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';
    expect(classify({ message }, rules)).toEqual({ class: 'autonomous', agent: 'sommelier', model: 'Opus 5.5' });
    // The default key no longer applies once replaced.
    expect(classify({ message: 'x\n\nAgent: other' }, rules).class).toBe('manual');
    // No keys at all: no trailer rule.
    expect(classify({ message: 'x\n\nAgent: other' }, compileRules({ ...DEFAULT_ATTRIBUTION, agentTrailers: [] })).class).toBe('manual');
  });

  it('never takes the agent from the pull request body', () => {
    expect(classify({ message: 'feat: x', prText: 'Agent: sneaky' }).class).toBe('manual');
  });

  it('maps branch prefixes to agents, the longest prefix first', () => {
    const rules = compileRules({ ...DEFAULT_ATTRIBUTION, branchAgents: { 'intel/': 'scout', 'intel/jr/': 'scout-jr' } });
    expect(classify({ message: 'x', branch: 'intel/jr/weekly' }, rules)).toMatchObject({ class: 'autonomous', agent: 'scout-jr' });
    expect(classify({ message: 'x', branch: 'intel/weekly' }, rules)).toMatchObject({ agent: 'scout' });
    expect(classify({ message: 'x', branch: 'feat/intel/x' }, rules).class).toBe('manual');
  });

  it('marks AI-assisted changes from co-authors, session links, tool branches and agent authors', () => {
    const assisted = [
      { message: 'feat: x\n\nCo-authored-by: Claude Fable 5.2 <noreply@anthropic.com>' },
      { message: 'feat: x\n\nCo-Authored-By: Copilot <x@github.com>' },
      { message: 'feat: x', prText: '🤖 Generated with [Claude Code](https://claude.com/claude-code)' },
      { message: 'fix: y\n\nhttps://claude.ai/code/session_123' },
      { message: 'fix: y\n\nClaude-Session: abc' },
      { message: 'fix: y', branch: 'codex/fix-z' },
      { message: 'fix: y', authorName: 'Claude' },
      { message: 'fix: y', authorLogin: 'Copilot' },
    ];
    for (const facts of assisted) expect(classify(facts)).toMatchObject({ class: 'assisted', agent: null });
  });

  it('adds the policy markers to the built-in ones', () => {
    const rules = compileRules({ ...DEFAULT_ATTRIBUTION, aiMarkers: ['co-authored-by:\\s*marvin', '', '(bad'] });
    expect(classify({ message: 'x\n\nCo-authored-by: Marvin <m@x>' }, rules).class).toBe('assisted');
    expect(classify({ message: 'plain' }, rules).class).toBe('manual');
  });

  it('tells bots from people', () => {
    expect(classify({ message: 'Bump x from 1 to 2', authorName: 'dependabot[bot]', authorIsBot: true }).class).toBe('bot');
    expect(classify({ message: 'chore: release 1.2.0', authorLogin: 'github-actions[bot]' }).class).toBe('bot');
    expect(classify({ message: 'fix: typo', authorLogin: 'ana' }).class).toBe('manual');
    // A bot co-author does not make a person's commit a bot's.
    expect(classify({ message: 'x\n\nCo-authored-by: dependabot[bot] <x>', authorLogin: 'ana' }).class).toBe('manual');
  });

  it('extracts the model from a Claude co-author', () => {
    expect(extractModel('Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>')).toBe('Opus 5.5');
    expect(extractModel('co-authored-by: claude sonnet-4.5 <x>')).toBe('Sonnet 4.5');
    expect(extractModel('Co-authored-by: Claude <noreply@anthropic.com>')).toBeNull();
    expect(extractModel('nothing')).toBeNull();
  });

  it('recognizes bot logins and agent authors', () => {
    expect(isBotLogin('renovate[bot]')).toBe(true);
    expect(isBotLogin('ana')).toBe(false);
    expect(isBotLogin(null)).toBe(false);
    expect(isAgentAuthor({ authorName: 'Devin AI' })).toBe(true);
    expect(isAgentAuthor({ authorName: 'Claudette', authorLogin: 'claudette' })).toBe(false);
  });
});
