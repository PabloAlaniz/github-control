import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { SetupPage } from '@/pages/SetupPage';

const mockFetchStatus = vi.fn();
const mockSubmit = vi.fn();
const mockLogin = vi.fn();
const mockOwners = vi.fn();
const mockVerifyCode = vi.fn();

class SetupError extends Error {
  constructor(message, field, status) {
    super(message);
    this.field = field;
    this.status = status;
  }
}

vi.mock('@/lib/setup', () => ({
  fetchSetupStatus: (...args) => mockFetchStatus(...args),
  submitSetup: (...args) => mockSubmit(...args),
  fetchSetupOwners: (...args) => mockOwners(...args),
  verifySetupCode: (...args) => mockVerifyCode(...args),
}));
vi.mock('@/lib/auth', () => ({
  login: (...args) => mockLogin(...args),
}));

const STORAGE_OPTIONS = [
  { id: 'json', label: 'JSON files', description: 'Readable files' },
  { id: 'csv', label: 'CSV files', description: 'Spreadsheet friendly' },
];
const unconfigured = (needs = { storage: true, github: true, admin: true }) => ({
  configured: false, needs, storageOptions: STORAGE_OPTIONS,
});

function LoginStub() {
  return <div>login page: {useLocation().state?.notice}</div>;
}

function renderPage(entry = '/setup') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="/" element={<div>home page</div>} />
        <Route path="/login" element={<LoginStub />} />
      </Routes>
    </MemoryRouter>,
  );
}

const primary = (name) => screen.getByRole('button', { name });

async function passServer(user, code = ' code-123 ') {
  await user.type(await screen.findByLabelText('Setup code'), code);
  await user.click(primary('Continue'));
}

async function passGithub(user) {
  await user.type(await screen.findByLabelText(/Paste it here/), 'ghp_token');
  await user.click(primary('Check token'));
  await screen.findByText(/Connected as/);
  await user.click(primary('Continue'));
}

async function passAccount(user) {
  await user.type(await screen.findByLabelText('Username'), 'admin');
  await user.type(screen.getByLabelText('Password'), 'correct horse');
  await user.type(screen.getByLabelText('Confirm password'), 'correct horse');
  await user.click(primary('Continue'));
}

describe('SetupPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mockVerifyCode.mockResolvedValue({ ok: true });
    mockSubmit.mockResolvedValue({ githubLogin: 'octocat' });
    mockLogin.mockResolvedValue(undefined);
    mockOwners.mockResolvedValue({
      login: 'octocat',
      owners: [
        { login: 'octocat', type: 'User', repos: 12 },
        { login: 'acme-org', type: 'Organization', repos: 4 },
      ],
      token: { kind: 'classic', scopes: ['repo', 'workflow'], missingScopes: ['read:org'], expiresAt: '2099-03-12T10:00:00.000Z' },
    });
  });

  it('walks through the steps, signs in and opens the dashboard', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured());
    const user = userEvent.setup();
    renderPage();

    await passServer(user);
    expect(mockVerifyCode).toHaveBeenCalledWith('code-123');
    expect(await screen.findByRole('heading', { name: 'Connect GitHub' })).toHaveFocus();
    await passGithub(user);
    await passAccount(user);

    await screen.findByRole('heading', { name: 'Review and finish' });
    await user.click(screen.getByText('Change'));
    await user.click(screen.getByLabelText(/CSV files/));
    await user.click(primary('Finish setup'));

    await screen.findByText('home page');
    expect(mockSubmit).toHaveBeenCalledWith({
      setupCode: 'code-123',
      storage: { driver: 'csv' },
      github: { token: 'ghp_token', excludedOwners: [] },
      admin: { username: 'admin', password: 'correct horse' },
    });
    expect(mockLogin).toHaveBeenCalledWith('admin', 'correct horse');
    expect(sessionStorage.getItem('ghc-setup-progress')).toBeNull();
  });

  it('fills in and checks the code from the link in the log', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured());
    renderPage('/setup?code=from-log');

    expect(await screen.findByLabelText('Setup code')).toHaveValue('from-log');
    expect(await screen.findByText('Code accepted.')).toBeInTheDocument();
    expect(mockVerifyCode).toHaveBeenCalledWith('from-log');
  });

  it('keeps the operator on the first step while the code is wrong', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured());
    mockVerifyCode.mockRejectedValue(new SetupError('That is not the current setup code.', 'setupCode'));
    const user = userEvent.setup();
    renderPage();
    await passServer(user, 'nope');

    expect(await screen.findByText('That is not the current setup code.')).toBeInTheDocument();
    expect(screen.getByLabelText('Setup code')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Setup code')).toHaveFocus();
    expect(screen.queryByRole('heading', { name: 'Connect GitHub' })).not.toBeInTheDocument();
  });

  it('links to GitHub\'s token form with the needed scopes ticked', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured());
    const user = userEvent.setup();
    renderPage();
    await passServer(user);

    const link = await screen.findByRole('link', { name: /Create a token on GitHub/ });
    expect(link).toHaveAttribute(
      'href', 'https://github.com/settings/tokens/new?scopes=repo,read:org,workflow&description=github-control',
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows what the token reaches, the scopes it lacks and when it expires', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured());
    const user = userEvent.setup();
    renderPage();
    await passServer(user);
    await user.type(await screen.findByLabelText(/Paste it here/), 'ghp_token');
    await user.click(primary('Check token'));

    expect(await screen.findByText('@octocat')).toBeInTheDocument();
    expect(screen.getByText(/2 accounts · 16 repositories/)).toBeInTheDocument();
    expect(screen.getByText(/Organizations whose membership is private will not appear/)).toBeInTheDocument();
    expect(screen.getByText(/Expires on/)).toBeInTheDocument();
    expect(mockOwners).toHaveBeenCalledWith('code-123', 'ghp_token');
  });

  it('leaves out the unchecked accounts', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured());
    const user = userEvent.setup();
    renderPage();
    await passServer(user);
    await user.type(await screen.findByLabelText(/Paste it here/), 'ghp_token');
    await user.click(primary('Check token'));
    await user.click(await screen.findByLabelText('acme-org'));
    await user.click(primary('Continue'));
    await passAccount(user);

    expect(await screen.findByText(/syncing 1 of 2 accounts/)).toBeInTheDocument();
    await user.click(primary('Finish setup'));
    await screen.findByText('home page');
    expect(mockSubmit.mock.calls[0][0].github).toEqual({ token: 'ghp_token', excludedOwners: ['acme-org'] });
  });

  it('forgets the check of a token that was replaced, and says when one is rejected', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured());
    const user = userEvent.setup();
    renderPage();
    await passServer(user);
    await user.type(await screen.findByLabelText(/Paste it here/), 'ghp_token');
    await user.click(primary('Check token'));
    await screen.findByLabelText('acme-org');

    await user.type(screen.getByLabelText(/Paste it here/), '2');
    expect(screen.queryByLabelText('acme-org')).not.toBeInTheDocument();
    mockOwners.mockRejectedValueOnce(new SetupError('GitHub rejected the token: invalid or expired token', 'token', 400));
    await user.click(primary('Check token'));

    expect(await screen.findByText(
      'GitHub rejected the token: invalid or expired token. Create a new token with the link above and check it again.',
    )).toBeInTheDocument();
    expect(screen.getByLabelText(/Paste it here/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('can show the token it was given', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured());
    const user = userEvent.setup();
    renderPage();
    await passServer(user);
    const input = await screen.findByLabelText(/Paste it here/);
    expect(input).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show token' }));
    expect(input).toHaveAttribute('type', 'text');
  });

  it('marks the steps the environment answered and skips them', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured({ storage: false, github: false, admin: true }));
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findAllByText('Set by the environment')).not.toHaveLength(0);
    await passServer(user, 'code');
    await passAccount(user);
    await screen.findByRole('heading', { name: 'Review and finish' });
    expect(screen.queryByText('Where data is kept')).not.toBeInTheDocument();
    await user.click(primary('Finish setup'));

    await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith({
      setupCode: 'code', admin: { username: 'admin', password: 'correct horse' },
    }));
  });

  it('goes to the login page, saying why, when no account had to be created', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured({ storage: true, github: false, admin: false }));
    const user = userEvent.setup();
    renderPage();
    await passServer(user, 'code');
    await user.click(await screen.findByRole('button', { name: 'Finish setup' }));

    expect(await screen.findByText(/Setup is complete/)).toBeInTheDocument();
    expect(mockSubmit).toHaveBeenCalledWith({ setupCode: 'code', storage: { driver: 'json' } });
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('does not move on when the passwords differ', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured({ storage: false, github: false, admin: true }));
    const user = userEvent.setup();
    renderPage();
    await passServer(user, 'code');
    await user.type(await screen.findByLabelText('Username'), 'admin');
    await user.type(screen.getByLabelText('Password'), 'correct horse');
    await user.type(screen.getByLabelText('Confirm password'), 'correct horsex');
    await user.click(primary('Continue'));

    expect(await screen.findByText('The passwords do not match.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeInTheDocument();
  });

  it('sends a rejected answer back to the step it belongs to', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured({ storage: false, github: false, admin: true }));
    mockSubmit.mockRejectedValue(new SetupError('That is not the current setup code.', 'setupCode'));
    const user = userEvent.setup();
    renderPage();
    await passServer(user, 'code');
    await passAccount(user);
    await user.click(await screen.findByRole('button', { name: 'Finish setup' }));

    expect(await screen.findByText('That is not the current setup code.')).toBeInTheDocument();
    expect(screen.getByLabelText('Setup code')).toHaveFocus();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('shows an error it cannot place next to the finish button', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured({ storage: false, github: false, admin: true }));
    mockSubmit.mockRejectedValue(new SetupError('Could not reach the server. Is it still running?'));
    const user = userEvent.setup();
    renderPage();
    await passServer(user, 'code');
    await passAccount(user);
    await user.click(await screen.findByRole('button', { name: 'Finish setup' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server');
    expect(screen.getByRole('button', { name: 'Finish setup' })).toBeEnabled();
  });

  it('remembers progress across a reload, but never the password', async () => {
    mockFetchStatus.mockResolvedValue(unconfigured({ storage: false, github: false, admin: true }));
    const user = userEvent.setup();
    const { unmount } = renderPage();
    await passServer(user, 'code');
    await user.type(await screen.findByLabelText('Username'), 'admin');
    await user.type(screen.getByLabelText('Password'), 'correct horse');
    unmount();

    const saved = sessionStorage.getItem('ghc-setup-progress');
    expect(saved).toContain('admin');
    expect(saved).not.toContain('correct horse');

    renderPage();
    expect(await screen.findByLabelText('Username')).toHaveValue('admin');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('leaves immediately when the server is already configured', async () => {
    mockFetchStatus.mockResolvedValue({ configured: true });
    renderPage();
    await screen.findByText('home page');
  });
});
