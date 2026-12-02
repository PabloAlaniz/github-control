import { Check, KeyRound, Lock, SquareTerminal } from 'lucide-react';
import { cn } from '../../../lib/utils';

function StepMarker({ state, number }) {
    if (state === 'done' || state === 'provided') {
        return (
            <span className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
                state === 'done' ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-700',
            )}>
                <Check size={14} strokeWidth={2.5} aria-hidden="true" />
            </span>
        );
    }
    return (
        <span className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums',
            state === 'current' ? 'border-2 border-blue-600 bg-[var(--surface)] text-blue-700' : 'border-gray-400 text-gray-600',
        )}>
            {number}
        </span>
    );
}

const STATE_LABEL = { done: 'done', current: 'current step', upcoming: 'not started', provided: 'set by the environment' };

/**
 * The step list. Steps already done can be revisited; a step the environment
 * answered is shown as done, with the reason.
 */
function StepList({ steps, active, stepId, onGoTo }) {
    const currentIndex = active.findIndex((step) => step.id === stepId);
    let number = 0;
    return (
        <ol className="space-y-1">
            {steps.map((step) => {
                if (!step.provided) number += 1;
                const activeIndex = active.findIndex((other) => other.id === step.id);
                const state = step.provided ? 'provided'
                    : step.id === stepId ? 'current'
                        : activeIndex < currentIndex ? 'done' : 'upcoming';
                const content = (
                    <>
                        <StepMarker state={state} number={number} />
                        <span className="min-w-0">
                            <span className={cn(
                                'block text-sm',
                                state === 'current' ? 'font-semibold text-gray-900' : 'font-medium text-gray-700',
                            )}>
                                {step.title}
                            </span>
                            {state === 'provided' && <span className="block text-xs text-gray-600">Set by the environment</span>}
                            <span className="sr-only"> ({STATE_LABEL[state]})</span>
                        </span>
                    </>
                );
                return (
                    <li key={step.id}>
                        {state === 'done' ? (
                            <button
                                type="button" onClick={() => onGoTo(step.id)}
                                className="flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                            >
                                {content}
                            </button>
                        ) : (
                            <div className="flex items-start gap-3 px-2 py-2" aria-current={state === 'current' ? 'step' : undefined}>
                                {content}
                            </div>
                        )}
                    </li>
                );
            })}
        </ol>
    );
}

/** What the operator should have at hand, before they find out halfway through. */
function NeedsList({ needsGithub }) {
    return (
        <div className="space-y-3 text-[13px] leading-relaxed text-gray-600">
            <p className="text-xs font-semibold text-gray-900">Have at hand</p>
            <p className="flex gap-2.5">
                <SquareTerminal size={16} className="mt-0.5 shrink-0 text-gray-500" aria-hidden="true" />
                <span>The server log, for the setup code</span>
            </p>
            {needsGithub && (
                <p className="flex gap-2.5">
                    <KeyRound size={16} className="mt-0.5 shrink-0 text-gray-500" aria-hidden="true" />
                    <span>Your GitHub account, to create a token</span>
                </p>
            )}
            <p className="flex gap-2.5 border-t border-gray-200 pt-3">
                <Lock size={16} className="mt-0.5 shrink-0 text-gray-500" aria-hidden="true" />
                <span>Your token and your data stay on this server.</span>
            </p>
        </div>
    );
}

/**
 * The wizard's frame: a rail with the steps on wide screens, a compact
 * "Step n of m" bar on narrow ones, and the current step in the middle.
 */
export function SetupLayout({ steps, active, stepId, onGoTo, needsGithub, children }) {
    const index = active.findIndex((step) => step.id === stepId);
    const progress = ((index + 1) / active.length) * 100;

    return (
        <div className="min-h-screen bg-gray-50 selection:bg-blue-100 selection:text-gray-900 md:grid md:grid-cols-[18.5rem_1fr]">
            <aside className="hidden border-r border-gray-200 bg-white md:block">
                <div className="sticky top-0 flex h-screen flex-col px-5 py-8">
                    <div className="px-2">
                        <p className="text-sm font-semibold text-gray-900">GitHub Control</p>
                        <p className="text-[13px] text-gray-600">First-run setup</p>
                    </div>
                    <nav aria-label="Setup steps" className="mt-10">
                        <StepList steps={steps} active={active} stepId={stepId} onGoTo={onGoTo} />
                    </nav>
                    <div className="mt-auto px-2">
                        <NeedsList needsGithub={needsGithub} />
                    </div>
                </div>
            </aside>

            <div className="sticky top-0 z-10 border-b border-gray-200 bg-white md:hidden">
                <div className="flex items-baseline justify-between px-4 pb-2.5 pt-3">
                    <p className="text-sm font-semibold text-gray-900">GitHub Control</p>
                    <p className="text-[13px] tabular-nums text-gray-600">Step {index + 1} of {active.length}</p>
                </div>
                <div
                    role="progressbar" aria-label="Setup progress"
                    aria-valuemin={1} aria-valuemax={active.length} aria-valuenow={index + 1}
                    aria-valuetext={`Step ${index + 1} of ${active.length}`}
                    className="h-0.5 bg-gray-200"
                >
                    <div className="h-full bg-blue-600 transition-[width] duration-300 ease-out" style={{ width: `${progress}%` }} />
                </div>
            </div>

            <main className="flex justify-center px-4 pb-0 pt-8 md:px-12 md:pb-16 md:pt-20">
                <div className="w-full max-w-xl">{children}</div>
            </main>
        </div>
    );
}
