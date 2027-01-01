'use client';

import { useEffect, useState } from 'react';
import { usePolling } from '@/components/shared/hooks';
import { Alert, Spinner } from '@/components/shared/ui';
import { ArrowUpRight, RefreshCw, Sparkles } from '@/components/shared/icons';
import { api, errorMessage } from '@/lib/api-client';
import type { AppUpdateInfo, AppUpdateJob } from '@/lib/app-update';

type UpdateResponse = AppUpdateInfo & { job?: AppUpdateJob | null };

const checkedTime = (ms: number) => new Date(ms).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
const RECENT_FAILURE_MS = 30 * 60 * 1000;

export function AdminUpdateCard() {
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [targetVersion, setTargetVersion] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const { data: info, error: fetchError, loading, setData } = usePolling<UpdateResponse>('/api/app-update', applying ? 2000 : 0);

  const job = info?.job ?? null;
  const running = applying || job?.status === 'running';

  useEffect(() => {
    if (job?.status === 'running' && !applying) {
      setApplying(true);
      setTargetVersion(job.toVersion);
    }
  }, [job, applying]);

  useEffect(() => {
    if (!applying || !info) return;
    if (info.job?.status === 'failed') {
      setApplying(false);
      setApplyError(info.job.message || 'Pembaruan gagal.');
      return;
    }
    if (info.job?.status === 'success' || (targetVersion !== null && info.currentVersion === targetVersion)) {
      window.location.reload();
    }
  }, [applying, info, targetVersion]);

  async function check() {
    setChecking(true);
    setCheckError(null);
    try {
      setData(await api<UpdateResponse>('/api/app-update?refresh=1'));
    } catch (err) {
      setCheckError(errorMessage(err));
    } finally {
      setChecking(false);
    }
  }

  async function applyUpdate() {
    setApplyError(null);
    setStarting(true);
    try {
      const res = await api<{ started: boolean; job: AppUpdateJob }>('/api/app-update', { method: 'POST' });
      setTargetVersion(res.job?.toVersion ?? info?.latestVersion ?? null);
      setApplying(true);
    } catch (err) {
      setApplyError(errorMessage(err));
    } finally {
      setStarting(false);
    }
  }

  const currentVersion = info?.currentVersion ?? '...';
  const recentFailure = job?.status === 'failed' && job.finishedAt && Date.now() - job.finishedAt < RECENT_FAILURE_MS ? job : null;
  const shownError = applyError ?? recentFailure?.message ?? null;
  const failureLog = applyError ? null : recentFailure?.logPath ?? null;

  return (
    <section id="pembaruan" className="card">
      <div className="card-body">
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-3">
          <div>
            <h2 className="h6 fw-bold d-flex align-items-center gap-2 mb-1"><Sparkles /> Pembaruan aplikasi</h2>
            <p className="small text-muted mb-0">Versi terpasang: <strong className="text-body num">v{currentVersion}</strong> · rilis dari GitHub.</p>
          </div>
          <button type="button" className="btn btn-light btn-sm" onClick={() => void check()} disabled={checking || loading || running}>
            {checking ? <Spinner /> : <RefreshCw />} {checking ? 'Memeriksa…' : 'Cek pembaruan'}
          </button>
        </div>

        <div className="mt-3">
          {loading && !info ? (
            <p className="small text-muted d-flex align-items-center gap-2 mb-0"><Spinner /> Memeriksa rilis GitHub…</p>
          ) : null}
          {fetchError ? <Alert tone="error">{fetchError}</Alert> : null}
          {checkError ? <div className="mb-2"><Alert tone="error">{checkError}</Alert></div> : null}
          {shownError ? (
            <div className="mb-2">
              <Alert tone="error">
                <strong>Pembaruan gagal.</strong> {shownError}
                {failureLog ? <span className="d-block small text-muted mt-1">Log: {failureLog}</span> : null}
              </Alert>
            </div>
          ) : null}
          {info ? (
            running ? (
              <Alert tone="info">
                <div className="d-flex flex-wrap align-items-center gap-2">
                  <Spinner />
                  <span>
                    Sedang memperbarui{targetVersion ? <> ke <strong>v{targetVersion}</strong></> : null}...
                    {job?.status === 'running' ? ` ${job.message}` : ' Menyiapkan pembaruan...'}
                  </span>
                </div>
                <p className="small mb-0 mt-1">Server akan dijalankan ulang otomatis. Halaman dimuat ulang setelah selesai; jangan tutup jendela server.</p>
              </Alert>
            ) : info.error ? (
              <Alert tone="warn">
                {info.error}{' '}
                <a href={info.releaseUrl} target="_blank" rel="noopener noreferrer">Buka halaman rilis GitHub</a>
              </Alert>
            ) : info.updateAvailable ? (
              <Alert tone="info">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                  <span>Pembaruan <strong>v{info.latestVersion}</strong> tersedia (terpasang v{info.currentVersion}).</span>
                  <div className="d-flex flex-wrap gap-2">
                    <a href={info.releaseUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-light">
                      Lihat rilis di GitHub <ArrowUpRight />
                    </a>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => void applyUpdate()} disabled={checking || starting}>
                      {starting ? <Spinner /> : <RefreshCw />} {starting ? 'Memulai…' : `Perbarui ke v${info.latestVersion}`}
                    </button>
                  </div>
                </div>
                {info.releaseName ? <p className="small mb-0 mt-1">{info.releaseName}</p> : null}
                <p className="small mb-0 mt-1">Pembaruan lokal Windows (mode build): git pull, npm install, build, lalu restart server.</p>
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
