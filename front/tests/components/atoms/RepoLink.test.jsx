import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { RepoLink } from '@/components/atoms/RepoLink/RepoLink';

describe('RepoLink', () => {
    it('links to the repo on GitHub in a new tab', () => {
        render(<RepoLink fullName="acme/api" />);
        const link = screen.getByRole('link', { name: 'Open acme/api on GitHub' });
        expect(link).toHaveAttribute('href', 'https://github.com/acme/api');
        expect(link).toHaveAttribute('target', '_blank');
    });

    it('uses the given href when there is one', () => {
        render(<RepoLink fullName="acme/api" href="https://ghe.example/acme/api" />);
        expect(screen.getByRole('link')).toHaveAttribute('href', 'https://ghe.example/acme/api');
    });

    it('does not trigger the click handler of the row it sits in', () => {
        const onRow = vi.fn();
        render(<div onClick={onRow}><RepoLink fullName="acme/api" /></div>);
        fireEvent.click(screen.getByRole('link'));
        expect(onRow).not.toHaveBeenCalled();
    });
});
