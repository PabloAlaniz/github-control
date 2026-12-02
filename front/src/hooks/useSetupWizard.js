import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchSetupOwners, submitSetup, verifySetupCode } from '../lib/setup';

/** Progress kept across a reload of the tab. Never the token or the password. */
const SAVED_KEY = 'ghc-setup-progress';

/** Which step owns each field the server can complain about. */
const STEP_OF_FIELD = {
    setupCode: 'server', token: 'github', username: 'account', password: 'account', storage: 'review',
};

const MIN_PASSWORD = 8;

function readSaved() {
    try {
        return JSON.parse(sessionStorage.getItem(SAVED_KEY) ?? 'null') ?? {};
    } catch {
        return {};
    }
}

/**
 * The steps of the wizard for what the server still needs. A step the
 * environment already answered stays in the list, marked `provided`, so the
 * operator sees it is done rather than wondering where it went.
 */
export function wizardSteps(needs) {
    return [
        { id: 'server', title: 'Verify the server' },
        { id: 'github', title: 'Connect GitHub', provided: !needs.github },
        { id: 'account', title: 'Create your account', provided: !needs.admin },
        { id: 'review', title: 'Review and finish' },
    ];
}

/**
 * State and actions of the first-run wizard: moving between steps, checking
 * the setup code and the token as the operator goes, and the final submit.
 */
export function useSetupWizard({ status, initialCode = '', onDone }) {
    const needs = status.needs ?? { storage: true, github: true, admin: true };
    const steps = useMemo(() => wizardSteps(needs), [needs.github, needs.admin]); // eslint-disable-line react-hooks/exhaustive-deps
    const active = steps.filter((step) => !step.provided);

    const saved = useMemo(readSaved, []);
    const fromLink = !!initialCode;
    const [stepId, setStepId] = useState(() => (
        !fromLink && active.some((step) => step.id === saved.stepId) ? saved.stepId : 'server'
    ));
    const [setupCode, setSetupCode] = useState(initialCode || saved.setupCode || '');
    const [verifiedCode, setVerifiedCode] = useState(fromLink ? '' : saved.verifiedCode || '');
    const [driver, setDriver] = useState(() => {
        const ids = (status.storageOptions ?? []).map((option) => option.id);
        return ids.includes(saved.driver) ? saved.driver : ids[0] ?? 'json'; // the first option is the recommended one
    });
    const [token, setToken] = useState('');
    /** The last token checked: `{ token, login, owners, report }`. */
    const [check, setCheck] = useState(null);
    const [excluded, setExcluded] = useState(saved.excluded ?? []);
    const [username, setUsername] = useState(saved.username ?? '');
    const [password, setPassword] = useState('');
    const [confirm, setConfirm] = useState('');
    const [errors, setErrors] = useState({});
    const [formError, setFormError] = useState('');
    const [busy, setBusy] = useState(null); // 'code' | 'token' | 'saving'

    useEffect(() => {
        try {
            sessionStorage.setItem(SAVED_KEY, JSON.stringify({ stepId, setupCode, verifiedCode, driver, excluded, username }));
        } catch {
            // Private mode or full storage: the wizard still works, it just forgets on reload.
        }
    }, [stepId, setupCode, verifiedCode, driver, excluded, username]);

    const code = setupCode.trim();
    const codeVerified = !!code && verifiedCode === code;
    const checked = check && check.token === token.trim() ? check : null;

    const index = active.findIndex((step) => step.id === stepId);
    const fail = (field, message) => setErrors((prev) => ({ ...prev, [field]: message }));
    const clear = (field) => setErrors((prev) => {
        if (!(field in prev)) return prev;
        const next = { ...prev };
        delete next[field];
        return next;
    });

    const goTo = useCallback((id) => {
        setFormError('');
        setStepId(id);
    }, []);
    const back = () => index > 0 && goTo(active[index - 1].id);
    const forward = () => index < active.length - 1 && goTo(active[index + 1].id);

    const verifyCode = useCallback(async (value) => {
        const trimmed = value.trim();
        if (!trimmed) {
            fail('setupCode', 'Enter the setup code from the server log.');
            return false;
        }
        setBusy('code');
        try {
            await verifySetupCode(trimmed);
            setVerifiedCode(trimmed);
            clear('setupCode');
            return true;
        } catch (err) {
            fail('setupCode', err.message);
            return false;
        } finally {
            setBusy(null);
        }
    }, []);

    // A code that came in the link is checked straight away.
    useEffect(() => {
        if (fromLink) verifyCode(initialCode);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    async function checkToken() {
        const value = token.trim();
        if (!value) {
            fail('token', 'Paste a GitHub token first.');
            return false;
        }
        setBusy('token');
        try {
            const result = await fetchSetupOwners(code, value);
            setCheck({ token: value, login: result.login, owners: result.owners, report: result.token ?? null });
            setExcluded([]);
            clear('token');
            return true;
        } catch (err) {
            setCheck(null);
            if (err.field === 'setupCode') {
                fail('setupCode', err.message);
                goTo('server');
            } else if (err.status === 400) {
                // GitHub said no: say what to do about it.
                fail('token', `${err.message}. Create a new token with the link above and check it again.`);
            } else {
                fail('token', err.message);
            }
            return false;
        } finally {
            setBusy(null);
        }
    }

    function validateAccount() {
        let ok = true;
        if (!username.trim()) { fail('username', 'Choose a username.'); ok = false; }
        if (password.length < MIN_PASSWORD) { fail('password', `Use at least ${MIN_PASSWORD} characters.`); ok = false; }
        else if (password !== confirm) { fail('confirm', 'The passwords do not match.'); ok = false; }
        return ok;
    }

    async function submit() {
        setFormError('');
        setBusy('saving');
        try {
            await submitSetup({
                setupCode: code,
                ...(needs.storage && { storage: { driver } }),
                ...(needs.github && { github: { token: token.trim(), excludedOwners: checked ? excluded : [] } }),
                ...(needs.admin && { admin: { username: username.trim(), password } }),
            });
            try { sessionStorage.removeItem(SAVED_KEY); } catch { /* nothing kept */ }
            await onDone({ username: username.trim(), password, createdAccount: needs.admin });
        } catch (err) {
            const owner = err.field && STEP_OF_FIELD[err.field];
            if (owner && owner !== 'review' && active.some((step) => step.id === owner)) {
                fail(err.field, err.message);
                goTo(owner);
            } else {
                setFormError(err.message);
            }
        } finally {
            setBusy(null);
        }
    }

    /** The step's primary action: check what needs checking, then move on. */
    async function next() {
        setFormError('');
        if (stepId === 'server') {
            if (codeVerified || await verifyCode(setupCode)) forward();
        } else if (stepId === 'github') {
            if (checked) forward();
            else await checkToken();
        } else if (stepId === 'account') {
            if (validateAccount()) forward();
        } else {
            await submit();
        }
    }

    return {
        steps, active, stepId, index, needs,
        storageOptions: status.storageOptions ?? [],
        values: { setupCode, driver, token, excluded, username, password, confirm },
        set: {
            setupCode: (value) => { setSetupCode(value); clear('setupCode'); },
            driver: setDriver,
            token: (value) => { setToken(value); clear('token'); },
            excluded: setExcluded,
            username: (value) => { setUsername(value); clear('username'); },
            password: (value) => { setPassword(value); clear('password'); },
            confirm: (value) => { setConfirm(value); clear('confirm'); },
        },
        codeVerified, checked, errors, formError, busy,
        checkToken, next, back, goTo,
        /** Checks the confirmation once the operator leaves the field, not on every key. */
        confirmBlur: () => { if (confirm && password !== confirm) fail('confirm', 'The passwords do not match.'); },
    };
}
