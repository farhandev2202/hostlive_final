'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ThemeToggle } from '@/components/shared/ThemeToggle';
import { api, errorMessage } from '@/lib/api-client';
import { APP_VERSION } from '@/lib/app-version';
import { Alert, Spinner } from '@/components/shared/ui';

export function LoginForm() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const data = await api<{ user: { role: string } }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      router.replace(data.user.role === 'admin' ? '/admin/dashboard' : '/host');
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <div className="login-theme-slot">
        <ThemeToggle />
      </div>

      <div className="login-shell">
        <aside className="login-brand" aria-label="Hostlive">
          <img
            className="login-brand-watermark"
            src="/design-assets/assets/logo/hostlive-logo.svg"
            alt=""
            aria-hidden="true"
            width={270}
            height={270}
          />
          <div className="login-brand-head">
            <img
              className="login-brand-logo"
              src="/design-assets/assets/logo/hostlive-logo.svg"
              alt=""
              width={52}
              height={52}
            />
            <div>
              <p className="login-brand-name">Hostlive</p>
              <p className="login-brand-sub">Operasional studio live</p>
            </div>
          </div>
          <div className="login-brand-tags" aria-hidden="true">
            <span><i className="bx bx-radio" /> Per Sesi</span>
            <span><i className="bx bx-time-five" /> Fulltime</span>
            <span><i className="bx bx-shield-quarter" /> Backup</span>
          </div>
          <p className="login-brand-foot"><i className="bx bx-time-five" aria-hidden="true" /> Waktu WIB (Asia/Jakarta)</p>
        </aside>

        <section className="login-panel" aria-labelledby="login-title">
          <div className="login-panel-inner">
            <div className="mb-4">
              <h1 id="login-title" className="login-title">Masuk</h1>
              <p className="text-muted mb-0 small">Gunakan akun host atau admin yang sudah terdaftar.</p>
            </div>

            <form onSubmit={submit} method="post" noValidate>
              {error ? <div className="mb-3"><Alert tone="error">{error}</Alert></div> : null}
              <div className="mb-3">
                <label htmlFor="username" className="form-label fw-semibold">
                  Username
                </label>
                <div className="login-field">
                  <i className="bx bx-user login-field-icon" aria-hidden="true" />
                  <input
                    id="username"
                    name="username"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="form-control"
                    placeholder="mis. frisya"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    aria-invalid={error ? true : undefined}
                    required
                  />
                </div>
              </div>
              <div className="mb-4">
                <label htmlFor="password" className="form-label fw-semibold">
                  Kata sandi
                </label>
                <div className="login-field">
                  <i className="bx bx-lock-alt login-field-icon" aria-hidden="true" />
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    className="form-control"
                    style={{ paddingRight: '2.75rem' }}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    aria-invalid={error ? true : undefined}
                    required
                  />
                  <button
                    type="button"
                    className="btn btn-link p-0 position-absolute top-50 end-0 translate-middle-y me-3 text-muted"
                    style={{ zIndex: 2 }}
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                    aria-controls="password"
                    aria-pressed={showPassword}
                    title={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  >
                    <i className={`bx ${showPassword ? 'bx-hide' : 'bx-show'}`} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <button type="submit" disabled={busy} className="btn btn-primary btn-lg w-100 login-submit">
                {busy ? (
                  <><Spinner /> Memeriksa…</>
                ) : (
                  <><i className="bx bx-log-in" aria-hidden="true" /> Masuk</>
                )}
              </button>
            </form>
          </div>
        </section>
      </div>

      <div className="login-footer">
        <p><i className="bx bx-time-five" aria-hidden="true" /> Waktu WIB (Asia/Jakarta).</p>
        <p>© 2026 Hostlive · FarhanDev · v{APP_VERSION}</p>
      </div>
    </main>
  );
}
