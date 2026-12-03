import React from 'react';
import { SquareArrowOutUpRight } from 'lucide-react';
import { cn } from '../../../lib/utils';

/** Small icon button that opens a repo on GitHub; goes next to the repo's name, never wraps it. */
export function RepoLink({ fullName, href, size = 12, className }) {
    const url = href || `https://github.com/${fullName}`;
    return (
        <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            title={`Open ${fullName} on GitHub`}
            aria-label={`Open ${fullName} on GitHub`}
            onClick={(e) => e.stopPropagation()}
            className={cn('inline-flex flex-shrink-0 items-center rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-blue-600', className)}
        >
            <SquareArrowOutUpRight size={size} aria-hidden="true" />
        </a>
    );
}
