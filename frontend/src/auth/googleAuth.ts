export interface GoogleAuthStatus {
  configured: boolean;
}

export type GoogleAuthMode = 'signin' | 'signup' | 'link';

async function parseErrorDetail(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (typeof data?.detail === 'string' && data.detail.trim()) {
      return data.detail;
    }
    if (Array.isArray(data?.detail) && data.detail[0]?.msg) {
      return String(data.detail[0].msg);
    }
  } catch {
    // Non-JSON error body
  }
  return fallback;
}

export async function getGoogleAuthStatus(): Promise<GoogleAuthStatus> {
  try {
    const res = await fetch('/api/auth/google/status', {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { configured: false };
    }
    const data = await res.json();
    return { configured: Boolean(data?.configured) };
  } catch {
    return { configured: false };
  }
}

export async function startGoogleAuth(
  mode: GoogleAuthMode,
  dataSource?: string,
): Promise<string> {
  const params = new URLSearchParams({ mode });
  if (dataSource && dataSource.trim()) {
    params.set('data_source', dataSource.trim());
  }

  const res = await fetch(`/api/auth/google/start?${params.toString()}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    const fallback =
      res.status === 503
        ? 'Google Sign-In is not configured yet. Add GOOGLE_AUTH_CLIENT_ID and GOOGLE_AUTH_CLIENT_SECRET to .env.'
        : 'Could not start Google sign-in. Please try again.';
    const message = await parseErrorDetail(res, fallback);
    throw new Error(message);
  }

  const data = await res.json();
  if (typeof data?.auth_url !== 'string' || !data.auth_url) {
    throw new Error('Google sign-in returned an invalid redirect URL.');
  }
  return data.auth_url;
}

export function getGoogleAuthErrorMessage(code: string | null): string | null {
  if (!code) return null;
  switch (code) {
    case 'cancelled':
      return 'Google sign-in was cancelled.';
    case 'expired':
      return 'Google sign-in session expired. Please try again.';
    case 'unverified':
      return 'Your Google account must have a verified email address to sign in.';
    case 'link_required':
      return 'Sign in with email and password, then link Google from your Profile.';
    case 'email_mismatch':
      return 'Choose the Google account that uses the same email address as your RootTrace account.';
    case 'not_configured':
      return 'Google Sign-In is not configured yet. Add GOOGLE_AUTH_CLIENT_ID and GOOGLE_AUTH_CLIENT_SECRET to .env.';
    case 'exchange_failed':
    case 'userinfo_failed':
      return 'Google sign-in could not be completed. Please try again.';
    default:
      return 'Unable to sign in with Google. Please try again.';
  }
}
