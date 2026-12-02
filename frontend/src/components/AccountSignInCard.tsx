import { useEffect, useState, type FormEvent } from 'react';
import { api, type AccountSignInMethods } from '../api';
import { getGoogleAuthErrorMessage, startGoogleAuth } from '../auth/googleAuth';

const actionClass = 'w-fit rounded-lg border border-border-strong bg-s2 px-3.5 py-2 text-[12px] font-semibold text-t1 disabled:opacity-50';
const inputClass = 'w-full rounded-lg border border-border-strong bg-s2 px-3 py-2 text-[13px] text-t1';

export function AccountSignInCard({ email, googleResult }: { email: string; googleResult: string | null }) {
  const [methods, setMethods] = useState<AccountSignInMethods | null>(null);
  const [error, setError] = useState(() => googleResult === 'linked' ? null : getGoogleAuthErrorMessage(googleResult));
  const [message, setMessage] = useState(googleResult === 'linked' ? 'Google is linked. You can use it to sign in.' : null);
  const [editing, setEditing] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState<'google' | 'password' | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api.getAccountSignInMethods(controller.signal).then(setMethods).catch(() => {
      if (!controller.signal.aborted) setError('Could not load sign-in methods. Reopen Profile to try again.');
    });
    return () => controller.abort();
  }, [email]);

  async function linkGoogle() {
    setError(null);
    setMessage(null);
    setBusy('google');
    try {
      window.location.assign(await startGoogleAuth('link'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start Google linking.');
    } finally {
      setBusy(null);
    }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (password !== confirmation) {
      setError('The passwords must match.');
      return;
    }
    setBusy('password');
    try {
      await api.setAccountPassword(password);
      setMethods((previous) => previous && { ...previous, has_password: true });
      setPassword('');
      setConfirmation('');
      setEditing(false);
      setMessage('Password saved. You can now sign in with email and password.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your password.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="account-sign-in-heading" className="space-y-4 rounded-2xl border border-border-strong bg-s1 p-6">
      <div>
        <h2 id="account-sign-in-heading" className="text-[15px] font-semibold text-t1">Sign-in methods</h2>
        <p className="break-all text-[12px] text-t3">{email}</p>
      </div>
      {error && <p role="alert" className="text-[12px] text-amber-600">{error}</p>}
      {message && <p role="status" className="text-[12px] text-ok">{message}</p>}
      {methods && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-t1">
            <span>Google</span>
            {methods.google_linked
              ? <span className="text-[12px] text-t2">Linked</span>
              : <button type="button" className={actionClass} disabled={busy !== null} onClick={linkGoogle}>
                  {busy === 'google' ? 'Opening Google…' : 'Link Google'}
                </button>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-t1">
            <span>Email and password</span>
            {methods.can_set_password && !editing
              ? <button type="button" className={actionClass} disabled={busy !== null} onClick={() => setEditing(true)}>
                  {methods.has_password ? 'Change password' : 'Add password'}
                </button>
              : <span className="text-[12px] text-t2">{methods.has_password ? 'Password set' : 'No password set'}</span>}
          </div>
          {methods.can_set_password && editing && (
            <form onSubmit={savePassword} className="max-w-md space-y-3">
              <label className="block space-y-1 text-[12px] text-t1">
                <span>New password</span>
                <input type="password" required minLength={8} autoComplete="new-password" className={inputClass}
                  aria-describedby="account-password-policy" value={password} onChange={(event) => setPassword(event.target.value)} />
              </label>
              <p id="account-password-policy" className="text-[12px] text-t3">Use at least 8 characters, including a letter and a number.</p>
              <label className="block space-y-1 text-[12px] text-t1">
                <span>Confirm password</span>
                <input type="password" required minLength={8} autoComplete="new-password" className={inputClass}
                  value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className={actionClass} disabled={busy !== null}>
                  {busy === 'password' ? 'Saving…' : 'Save password'}
                </button>
                <button type="button" className={actionClass} disabled={busy !== null} onClick={() => {
                  setPassword('');
                  setConfirmation('');
                  setError(null);
                  setEditing(false);
                }}>Cancel</button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}
