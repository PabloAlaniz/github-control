import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { fetchSetupStatus } from '../lib/setup';
import { login } from '../lib/auth';
import { useSetupWizard } from '../hooks/useSetupWizard';
import { SetupLayout, ServerStep, GithubStep, AccountStep, ReviewStep } from '../components/organisms/SetupWizard';

const STEP_COMPONENTS = { server: ServerStep, github: GithubStep, account: AccountStep, review: ReviewStep };

function Wizard({ status, initialCode }) {
    const navigate = useNavigate();
    const wizard = useSetupWizard({
        status,
        initialCode,
        async onDone({ username, password, createdAccount }) {
            if (createdAccount) {
                await login(username, password);
                navigate('/?welcome=1', { replace: true });
            } else {
                navigate('/login', { replace: true, state: { notice: 'Setup is complete. Sign in with the account set in the environment.' } });
            }
        },
    });

    // The first step takes focus in its field; later ones announce themselves by focusing the heading.
    const firstStep = useRef(wizard.stepId);
    const moved = wizard.stepId !== firstStep.current;
    if (moved) firstStep.current = null;

    const Step = STEP_COMPONENTS[wizard.stepId];
    return (
        <SetupLayout
            steps={wizard.steps} active={wizard.active} stepId={wizard.stepId}
            onGoTo={wizard.goTo} needsGithub={wizard.needs.github}
        >
            <Step key={wizard.stepId} wizard={wizard} focusHeading={firstStep.current === null} />
        </SetupLayout>
    );
}

/** First-run wizard: shown only while the server reports it is not configured. */
export function SetupPage() {
    const [status, setStatus] = useState(null);
    const [params] = useSearchParams();
    // The code from the log's link is read once and then taken out of the address bar.
    const [initialCode] = useState(() => params.get('code') ?? '');

    useEffect(() => {
        document.title = 'Set up · GitHub Control';
        if (initialCode) window.history.replaceState(window.history.state, '', window.location.pathname);
        let active = true;
        fetchSetupStatus().then((s) => { if (active) setStatus(s); });
        return () => { active = false; };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    if (!status) {
        return (
            <div className="flex min-h-screen items-center justify-center bg-gray-50 text-sm text-gray-600" aria-busy="true">
                <Loader2 size={18} className="mr-2 motion-safe:animate-spin" aria-hidden="true" />
                Loading setup…
            </div>
        );
    }
    if (status.configured) {
        return <Navigate to="/" replace />;
    }
    return <Wizard status={status} initialCode={initialCode} />;
}
