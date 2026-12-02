import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { getGoogleAuthErrorMessage, startGoogleAuth } from '../auth/googleAuth';
import { RootTraceMark, RootTraceWordmark } from '../components/public/RootTraceMark';
import '../styles/roottrace-public.css';

type AuthMode = 'signin' | 'signup';

const DATA_SOURCES = ['Apple Health', 'Health Connect', 'Fitbit / Pixel Watch', 'CSV'];

export const AuthPage: React.FC = () => {
  const { user, login, register, loginDemo } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const mode = searchParams.get('mode') === 'signup' ? 'signup' : 'signin';
  const signingUp = mode === 'signup';

  const panelRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const animation = panelRef.current?.animate(
      [{ transform: `translateX(${signingUp ? '100%' : '-100%'})` }, { transform: 'translateX(0)' }],
      { duration: 480, easing: 'cubic-bezier(0.2, 0.65, 0.35, 1)' },
    );
    return () => animation?.cancel();
  }, [signingUp]);

  const [signInEmail, setSignInEmail] = useState('');
  const [signInPassword, setSignInPassword] = useState('');
  const [showSignInPw, setShowSignInPw] = useState(false);
  const [fullName, setFullName] = useState('');
  const [signUpEmail, setSignUpEmail] = useState('');
  const [signUpPassword, setSignUpPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [dataSource, setDataSource] = useState('');
  const [showSignUpPw, setShowSignUpPw] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const redirectTo = (location.state as { from?: string } | null)?.from || '/dashboard';
  const email = signingUp ? signUpEmail : signInEmail;
  const password = signingUp ? signUpPassword : signInPassword;
  const showPassword = signingUp ? showSignUpPw : showSignInPw;
  const showSignupDetails = signingUp && (signUpPassword.length > 0 || confirmPassword.length > 0);
  const busy = submitting || demoLoading;

  useEffect(() => {
    window.scrollTo(0, 0);
    const oauthErr = getGoogleAuthErrorMessage(searchParams.get('auth_error'));
    setError(oauthErr);
  }, [mode, searchParams]);

  useEffect(() => {
    if (user && !busy) navigate(redirectTo, { replace: true });
  }, [user, busy, navigate, redirectTo]);

  const switchMode = (nextMode: AuthMode) => {
    setError(null);
    setSearchParams({ mode: nextMode }, { replace: true, state: location.state });
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (signingUp) {
      if (!fullName.trim()) {
        setError('Please enter your full name.');
        return;
      }
      if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        setError('Password must be at least 8 characters and include a letter and a number.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Please confirm your password.');
        return;
      }
      if (!acknowledged) {
        setError('Please confirm that you understand what RootTrace does.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (signingUp) {
        await register({ full_name: fullName.trim(), email: email.trim(), password, data_source: dataSource || undefined });
        navigate('/dashboard?onboarding=1', { replace: true });
      } else {
        await login(email.trim(), password);
        navigate(redirectTo, { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : signingUp ? 'Could not create account.' : 'Invalid email or password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemo = async () => {
    if (busy) return;
    setError(null);
    setDemoLoading(true);
    try {
      await loginDemo();
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Judge Demo session.');
    } finally {
      setDemoLoading(false);
    }
  };

  const handleGoogle = async () => {
    if (busy || googleLoading) return;
    setError(null);
    // Open during the click so the browser can treat the new tab as user-initiated.
    const googleTab = window.open('', '_blank');
    if (!googleTab) {
      setError('Allow new tabs for Google sign-in, or continue with email and password.');
      return;
    }

    setGoogleLoading(true);
    try {
      googleTab.opener = null;
      const authUrl = await startGoogleAuth(mode, signingUp ? dataSource || undefined : undefined);
      if (!googleTab.closed) googleTab.location.replace(authUrl);
    } catch (err) {
      if (!googleTab.closed) {
        googleTab.close();
        setError(err instanceof Error ? err.message : 'Unable to start Google sign-in.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className={`rl-scope rt-auth ${signingUp ? 'rt-auth--signup' : 'rt-auth--signin'}`}>
      <aside className="rt-auth-story" aria-label="About RootTrace">
        <div className="rt-auth-art" aria-hidden="true"><i /><i /><i /></div>
        <Link to="/" className="rt-brand rt-auth-brand" aria-label="RootTrace home">
          <RootTraceMark />
          <RootTraceWordmark />
        </Link>
        <div className="rt-auth-pitch">
          <p key={mode}>{signingUp ? (
            <>Every answer links back<br className="rt-wide-break" /> to your own records.</>
          ) : (
            <>Stop guessing what<br className="rt-wide-break" /> works for your body.<br className="rt-wide-break" /> Start proving it.</>
          )}</p>
          <div>The AI suggests · Python decides · You approve</div>
        </div>
      </aside>

      <main ref={panelRef} className="rt-auth-panel">
        <Link to="/" className="rt-auth-back">
          <ArrowLeft size={18} aria-hidden="true" /> Back to home
        </Link>
        <div className="rt-auth-content">
          <div className="rt-auth-intro" key={`intro-${mode}`}>
            <h1>{signingUp ? 'Create your account' : 'Welcome back'}</h1>
            <p>{signingUp
              ? 'Start your first investigation in under five minutes.'
              : 'Sign in to pick up your investigations where you left off.'}</p>
          </div>

          {error && (
            <div className="rt-auth-error" role="alert" id="auth-error-alert">
              <AlertCircle size={17} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form key={mode} onSubmit={handleSubmit} className="rt-auth-form" noValidate>
            {signingUp && (
              <div className="rt-auth-field">
                <label htmlFor="signup-name">Full name</label>
                <input className="rl-input" id="signup-name" type="text" required autoComplete="name"
                  placeholder="Your name" value={fullName} onChange={(event) => setFullName(event.target.value)} />
              </div>
            )}
            <div className="rt-auth-field">
              <label htmlFor={`${mode}-email`}>Email</label>
              <input className="rl-input" id={`${mode}-email`} type="email" required autoComplete="email"
                placeholder="you@example.com" value={email}
                onChange={(event) => (signingUp ? setSignUpEmail : setSignInEmail)(event.target.value)} />
            </div>
            <div className="rt-auth-field">
              <label htmlFor={`${mode}-password`}>Password</label>
              <div className="rt-auth-password">
                <input className="rl-input" id={`${mode}-password`} type={showPassword ? 'text' : 'password'}
                  required autoComplete={signingUp ? 'new-password' : 'current-password'}
                  aria-describedby={showSignupDetails ? 'password-requirements' : undefined}
                  placeholder={signingUp ? 'At least 8 characters' : '••••••••••'} value={password}
                  onChange={(event) => (signingUp ? setSignUpPassword : setSignInPassword)(event.target.value)} />
                <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => (signingUp ? setShowSignUpPw : setShowSignInPw)(!showPassword)}>
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
              {showSignupDetails && (
                <p id="password-requirements" className="rt-auth-hint">Use at least 8 characters, including a letter and a number.</p>
              )}
            </div>
            {showSignupDetails && (
              <div className="rt-auth-field">
                <label htmlFor="signup-confirm">Confirm password</label>
                <input className="rl-input" id="signup-confirm" type={showPassword ? 'text' : 'password'}
                  required autoComplete="new-password" placeholder="Re-enter password" value={confirmPassword}
                  aria-invalid={Boolean(confirmPassword && password !== confirmPassword)}
                  onChange={(event) => setConfirmPassword(event.target.value)} />
              </div>
            )}
            {signingUp && (
              <fieldset className="rt-source-options">
                <legend>Primary wearable or source (optional)</legend>
                <div>
                  {DATA_SOURCES.map(source => (
                    <button key={source} type="button" aria-pressed={dataSource === source}
                      onClick={() => setDataSource(dataSource === source ? '' : source)}>
                      {source}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            {signingUp && (
              <label className="rt-auth-consent">
                <input type="checkbox" required checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
                <span>I understand RootTrace finds personal patterns. It doesn't diagnose medical conditions.</span>
              </label>
            )}
            <button type="submit" className="rl-btn-primary rt-auth-action"
              disabled={busy || (!signingUp && (!email.trim() || !password))}>
              {submitting && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              {submitting ? (signingUp ? 'Creating account…' : 'Signing in…') : (signingUp ? 'Create account' : 'Sign in')}
            </button>
          </form>

          <div className="rt-auth-or" aria-hidden="true">or</div>
          <button
            type="button"
            className="rl-btn-ghost rt-auth-action"
            onClick={handleGoogle}
            disabled={busy || googleLoading}
            aria-label={googleLoading ? undefined : 'Continue with Google (opens in a new tab)'}
          >
            {googleLoading ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
            )}
            {googleLoading ? 'Connecting to Google…' : 'Continue with Google'}
          </button>
          <button type="button" className="rl-btn-ghost rt-auth-action rt-auth-demo" onClick={handleDemo} disabled={busy}>
            {demoLoading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            {demoLoading ? 'Starting demo workspace…' : 'Explore Judge Demo'}
          </button>
          <p className="rt-auth-switch">
            {signingUp ? 'Already have an account?' : 'New to RootTrace?'}{' '}
            <button type="button" onClick={() => switchMode(signingUp ? 'signin' : 'signup')} disabled={busy}>
              {signingUp ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        </div>
      </main>
    </div>
  );
};
