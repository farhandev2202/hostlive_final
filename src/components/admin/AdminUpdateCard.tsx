'use client';

import { useState } from 'react';
import { usePolling } from '@/components/shared/hooks';
import { Alert, Spinner } from '@/components/shared/ui';
import { ArrowUpRight, RefreshCw, Sparkles } from '@/components/shared/icons';
import { api, errorMessage } from '@/lib/api-client';
import type { AppUpdateInfo } from '@/lib/app-update';

const checkedTime = (ms: number) => new Date(ms).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });

export function AdminUpdateCard() {
  const { data: info, error: fetchError, loading, setData } = usePolling<AppUpdateInfo>('/api/app-update', 0);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  async function check() {
    setChecking(true);
    setCheckError(null);
    try {
      setData(await api<AppUpdateInfo>('/api/app-update?refresh=1'));
    } catch (err) {
      setCheckError(errorMessage(err));
    } finally {
      setChecking(false);
    }
  }

  const currentVersion = info?.currentVersion ?? '1.0.0';

  return (
    <section id="pembaruan" className="card">
      <div className="card-body">
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-3">
          <div>
            <h2 className="h6 fw-bold d-flex align-items-center gap-2 mb-1"><Sparkles /> Pembaruan aplikasi</h2>
            <p className="small text-muted mb-0">Versi terpasang: <strong className="text-body num">v{currentVersion}</strong> · rilis dari GitHub.</p>
          </div>
          <button type="button" className="btn btn-light btn-sm" onClick={() => void check()} disabled={checking || loading}>
            {checking ? <Spinner /> : <RefreshCw />} {checking ? 'Memeriksa…' : 'Cek pembaruan'}
          </button>
        </div>

        <div className="mt-3">
          {loading && !info ? (
            <p className="small text-muted d-flex align-items-center gap-2 mb-0"><Spinner /> Memeriksa rilis GitHub…</p>
          ) : null}
          {fetchError ? <Alert tone="error">{fetchError}</Alert> : null}
          {checkError ? <div className="mb-2"><Alert tone="error">{checkError}</Alert></div> : null}
          {info ? (
            info.error ? (
              <Alert tone="warn">
                {info.error}{' '}
                <a href={info.releaseUrl} target="_blank" rel="noopener noreferrer">Buka halaman rilis GitHub</a>
              </Alert>
            ) : info.updateAvailable ? (
              <Alert tone="info">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                  <span>Pembaruan <strong>v{info.latestVersion}</strong> tersedia (terpasang v{info.currentVersion}).</span>
                  <a href={info.releaseUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-primary">
                    Lihat rilis di GitHub <ArrowUpRight />
                  </a>
                </div>
                {info.releaseName ? <p className="small mb-0 mt-1">{info.releaseName}</p> : null}
              </Alert>
            ) : (
              <Alert tone="ok">
                {info.latestVersion ? `Anda memakai versi terbaru (v${info.latestVersion}).` : `Belum ada rilis di GitHub. Versi terpasang v${info.currentVersion}.`}
              </Alert>
            )
          ) : null}
          {info ? (
            <p className="small text-muted mb-0 mt-2">
              Terakhir dicek pukul <span className="num">{checkedTime(info.checkedAt)}</span> WIB ·{' '}
              <a href={info.releaseUrl} target="_blank" rel="noopener noreferrer">Halaman rilis GitHub</a>
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
