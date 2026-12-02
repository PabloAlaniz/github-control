import { forwardRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { fieldInputClass } from './SetupField';

/** A password-style input with a button to show what was typed or pasted. */
export const SecretInput = forwardRef(function SecretInput({ revealLabel, className, ...props }, ref) {
    const [shown, setShown] = useState(false);
    return (
        <div className="relative">
            <input
                ref={ref}
                type={shown ? 'text' : 'password'}
                className={cn(fieldInputClass(props['aria-invalid']), 'pr-12', className)}
                {...props}
            />
            <button
                type="button"
                onClick={() => setShown((value) => !value)}
                aria-pressed={shown}
                aria-label={`Show ${revealLabel}`}
                title={shown ? `Hide ${revealLabel}` : `Show ${revealLabel}`}
                className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-gray-600 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
            >
                {shown ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
        </div>
    );
});
