import { useEffect, useId, useRef } from 'react';
import { AlertCircle } from 'lucide-react';
import { cn } from '../../../lib/utils';

/** Input classes shared by the wizard's text fields. */
export const fieldInputClass = (invalid) => cn(
    'block h-11 w-full rounded-lg border bg-white px-3 text-[15px] text-gray-900 placeholder:text-gray-500',
    'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1',
    invalid ? 'border-red-600' : 'border-gray-400 hover:border-gray-500',
);

/**
 * A labelled field whose hint and error are read out with the input
 * (`aria-describedby`). `children` receives the props to spread on the input.
 * The input takes focus when an error appears, so a rejected answer is where
 * the operator's attention already is.
 */
export function SetupField({ id, label, hint, error, children }) {
    const hintId = useId();
    const errorId = useId();
    const ref = useRef(null);

    useEffect(() => {
        if (error) ref.current?.focus();
    }, [error]);

    const describedBy = [error && errorId, hint && hintId].filter(Boolean).join(' ') || undefined;

    return (
        <div className="space-y-1.5">
            <label htmlFor={id} className="block text-sm font-medium text-gray-900">{label}</label>
            {children({ id, ref, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}
            {error && (
                <p id={errorId} className="flex items-start gap-1.5 text-sm text-red-700">
                    <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                </p>
            )}
            {hint && <div id={hintId} className="text-[13px] leading-relaxed text-gray-600">{hint}</div>}
        </div>
    );
}
