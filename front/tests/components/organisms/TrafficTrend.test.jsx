import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TrafficTrend } from '@/components/organisms/TrafficTrend';
import { addDays, todayUtc } from '@/lib/trafficSeries';

const mockApiFetch = vi.fn();
vi.mock('@/lib/api', () => ({ apiFetch: (...args) => mockApiFetch(...args) }));

const today = todayUtc();
const ago = (n) => addDays(today, -n);
const trafficDay = (n, views) => ({ day: ago(n), views, views_unique: views, clones: 0, clones_unique: 0 });

function respond(body) {
    mockApiFetch.mockResolvedValue({ ok: true, json: async () => ({ days: 30, traffic: [], stars: [], popularity: [], ...body }) });
}

describe('TrafficTrend', () => {
    beforeEach(() => vi.clearAllMocks());

    it('compares the last 7 full days of views with the 7 before', async () => {
        // Days 14..8 ago: 1 view each; days 7..1 ago: 2 each; today is partial and left out.
        respond({ traffic: [...Array.from({ length: 14 }, (_, i) => trafficDay(14 - i, i < 7 ? 1 : 2)), trafficDay(0, 50)] });
        render(<TrafficTrend days="30" repos={['acme/web']} />);

        expect(await screen.findByText('Evolution, last 30 days')).toBeInTheDocument();
        expect(screen.getByText('14')).toBeInTheDocument();
        expect(screen.getByText('+100% vs the previous 7 days')).toBeInTheDocument();
        expect(screen.getByText('views in the last 7 full days')).toBeInTheDocument();
        expect(screen.queryByText(/has not reported/)).not.toBeInTheDocument();
        expect(JSON.parse(mockApiFetch.mock.calls[0][1].body)).toEqual({ days: 30, repos: ['acme/web'] });
    });

    it('leaves out the days GitHub has not reported yet and says so', async () => {
        // Reported up to 3 days ago; the 2 days since and today are not in yet.
        respond({ traffic: Array.from({ length: 14 }, (_, i) => trafficDay(16 - i, i < 7 ? 1 : 2)) });
        render(<TrafficTrend days="30" />);

        expect(await screen.findByText('14')).toBeInTheDocument();
        expect(screen.getByText('+100% vs the previous 7 days')).toBeInTheDocument();
        expect(screen.getByText(/in the 7 days to/)).toBeInTheDocument();
        expect(screen.getByText(/GitHub has not reported traffic after .* yet/)).toBeInTheDocument();
    });

    it('shows forks from the daily snapshots', async () => {
        respond({
            traffic: [trafficDay(1, 3)],
            popularity: [{ day: ago(2), stars: 5, forks: 2, watchers: 1 }, { day: ago(1), stars: 6, forks: 3, watchers: 1 }],
        });
        render(<TrafficTrend days="30" />);
        await userEvent.click(await screen.findByRole('button', { name: 'Forks' }));
        expect(screen.getByRole('button', { name: 'Forks' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText(/forks now, \+1 since/)).toBeInTheDocument();
    });

    it('says when a metric has nothing in the period', async () => {
        respond({ traffic: [trafficDay(1, 3)] });
        render(<TrafficTrend days="30" />);
        await userEvent.click(await screen.findByRole('button', { name: 'Watchers' }));
        expect(screen.getByText('Nothing recorded for watchers in this period yet.')).toBeInTheDocument();
    });

    it('renders nothing without any history or when the request fails', async () => {
        respond({});
        const first = render(<TrafficTrend days="30" />);
        await waitFor(() => expect(mockApiFetch).toHaveBeenCalled());
        expect(first.container).toBeEmptyDOMElement();

        mockApiFetch.mockRejectedValue(new Error('offline'));
        const second = render(<TrafficTrend days="30" />);
        await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
        expect(second.container).toBeEmptyDOMElement();
    });
});
