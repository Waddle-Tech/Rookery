import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { prepareRequestOptions, serializeAssertionCredential } from '../webauthn';
import type { AuthProviders, BrandConfig, User } from '../types';
import { ArrowRight, KeyRound, LogIn } from 'lucide-react';

interface Props {
  brand: BrandConfig;
  onLogin: (user: User) => void;
}

export const LoginView: React.FC<Props> = ({ brand, onLogin }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pkBusy, setPkBusy] = useState(false);
  const [providers, setProviders] = useState<AuthProviders>({
    passkey_enabled: true,
    oidc_enabled: false,
    oidc_display_name: 'SSO',
  });

  useEffect(() => {
    api<AuthProviders>('/api/v1/auth/providers')
      .then((res) => setProviders(res))
      .catch(() => undefined);
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get('auth_error');
    if (authErr) {
      setError(authErr);
      params.delete('auth_error');
      const qs = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
    }
  }, []);

  const signInWithPasskey = async () => {
    if (!window.PublicKeyCredential) {
      setError('Passkeys are not supported in this browser');
      return;
    }
    setError('');
    setPkBusy(true);
    try {
      const { challenge_id, options } = await api<{ challenge_id: string; options: Record<string, any> }>(
        '/api/v1/auth/passkeys/login/options',
        {
          method: 'POST',
          body: JSON.stringify({ username: username.trim() || undefined }),
        }
      );
      const cred = (await navigator.credentials.get({
        publicKey: prepareRequestOptions(options),
      })) as PublicKeyCredential | null;
      if (!cred) {
        setError('Passkey sign in was cancelled');
        return;
      }
      const res = await api<{ user: User }>('/api/v1/auth/passkeys/login/verify', {
        method: 'POST',
        body: JSON.stringify({
          challenge_id,
          credential: serializeAssertionCredential(cred),
        }),
      });
      onLogin(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Passkey sign in failed');
    } finally {
      setPkBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api<{ user: User }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      onLogin(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center p-6" style={{ backgroundColor: 'var(--wt-bg)' }}>
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-8">
          <img
            src={brand.logo_url || '/icons/icon-192x192.png'}
            alt={brand.app_name}
            className="w-16 h-16 rounded-xl mb-4 border border-white/[0.08] object-contain"
          />
          <h1 className="text-2xl font-semibold tracking-tight text-[#EDEDED]">
            {brand.app_name}
          </h1>
          <p className="text-[13px] text-[#71717A] mt-2 text-center">
            {brand.app_tagline}
          </p>
        </div>

        <form
          onSubmit={submit}
          className="border border-white/[0.08] rounded-2xl p-6 space-y-4"
          style={{ backgroundColor: 'var(--wt-card)' }}
        >
          <div>
            <label className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
              Username
            </label>
            <input
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              className="w-full h-10 bg-black border border-white/[0.08] rounded-lg px-3 text-sm text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00] transition-colors duration-150"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
              Password
            </label>
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              className="w-full h-10 bg-black border border-white/[0.08] rounded-lg px-3 text-sm text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00] transition-colors duration-150"
            />
          </div>

          {error && (
            <div className="text-xs text-[#E5484D] bg-[#E5484D]/10 border border-[#E5484D]/25 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full h-10 hover:opacity-90 disabled:opacity-60 text-black font-medium rounded-lg text-sm flex items-center justify-center gap-2 transition-opacity duration-150 active:scale-[0.98] cursor-pointer"
            style={{ backgroundColor: 'var(--wt-accent)' }}
          >
            {busy ? 'Signing in' : 'Sign in'}
            <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
          </button>

          {(providers.passkey_enabled || providers.oidc_enabled) && (
            <div className="pt-3 border-t border-white/[0.08] space-y-2">
              {providers.passkey_enabled && (
                <button
                  type="button"
                  onClick={signInWithPasskey}
                  disabled={pkBusy}
                  className="w-full h-10 bg-[#18181C] hover:bg-white/[0.08] disabled:opacity-60 border border-white/[0.08] text-[#EDEDED] font-medium rounded-lg text-sm flex items-center justify-center gap-2 transition-colors duration-150 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4 text-[#A1A1A6]" strokeWidth={1.5} />
                  {pkBusy ? 'Waiting for passkey' : 'Sign in with Passkey'}
                </button>
              )}
              {providers.oidc_enabled && (
                <a
                  href="/api/v1/auth/oidc/login"
                  className="w-full h-10 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] font-medium rounded-lg text-sm flex items-center justify-center gap-2 transition-colors duration-150"
                >
                  <LogIn className="w-4 h-4 text-[#A1A1A6]" strokeWidth={1.5} />
                  Sign in with {providers.oidc_display_name}
                </a>
              )}
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
