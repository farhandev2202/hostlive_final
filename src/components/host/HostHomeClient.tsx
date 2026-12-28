'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Clock3, Play, ShieldAlert, Square, UserRound } from '@/components/shared/icons';
import { api, ApiError, errorMessage } from '@/lib/api-client';
import { usePolling, useServerNow, newIdempotencyKey } from '@/components/shared/hooks';
import { Alert, Modal, Spinner } from '@/components/shared/ui';
import { fmtWibTime, minutesToHhmm, wibParts } from '@/lib/time';
import type { HostHome, HostStudioView, LiveType } from '@/modules/live/live-service';

function fmtElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = String(Math.floor(total / 3600)).padStart(2, '0');
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

const STATE_LABEL: Record<HostStudioView['state'], string> = {
  available: 'Tersedia',
  live: 'Sedang live',
  backed_up: 'Sedang dibackup',
  closed: 'Tutup',
};

const STATE_BADGE: Record<HostStudioView['state'], string> = {
  available: 'badge bg-success-subtle text-success',
  live: 'badge bg-primary-subtle text-primary',
  backed_up: 'badge bg-warning-subtle text-warning',
  closed: 'badge bg-secondary-subtle text-secondary',
};

export function HostHomeClient() {
  const { data, error, loading, reload } = usePolling<HostHome>('/api/host/home', 5000);
  const [studioId, setStudioId] = useState<string | null>(null);
  const [type, setType] = useState<LiveType | null>(null);
  const [typeInvalidated, setTypeInvalidated] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [viewersInput, setViewersInput] = useState('');
  const [viewersError, setViewersError] = useState<string | null>(null);
  const [continueOpen, setContinueOpen] = useState(false);
  const [continueInput, setContinueInput] = useState('');
  const [continueError, setContinueError] = useState<string | null>(null);
  const startKey = useRef<string | null>(null);
  const continueKey = useRef<{ sessionId: number; key: string } | null>(null);

  const now = useServerNow(data?.serverNow);

  useEffect(() => {
    if (!data) return;
    const list = data.studios;
    if (list.length === 1) {
      setStudioId((cur) => (cur === list[0].id ? cur : list[0].id));
    } else if (studioId && !list.some((s) => s.id === studioId)) {
      setStudioId(null);
    }
  }, [data, studioId]);

  const studio = useMemo(() => data?.studios.find((s) => s.id === studioId) ?? null, [data, studioId]);
  const perSessionOk = Boolean(studio && studio.allowPerSession && studio.decision.canStartPerSession);
  const fulltimeOk = Boolean(studio && studio.allowFulltime && studio.decision.canStartFulltime);

  useEffect(() => {
    if (!studio) return;
    if (type && !(type === 'per_session' ? perSessionOk : fulltimeOk)) {
      setTypeInvalidated(true);
      setType(null);
    } else if (!type && !typeInvalidated && perSessionOk !== fulltimeOk) {
      setType(perSessionOk ? 'per_session' : 'fulltime');
    }
  }, [studio, perSessionOk, fulltimeOk, type, typeInvalidated]);

  function pickStudio(s: HostStudioView) {
    setStudioId(s.id);
    setActionError(null);
    setTypeInvalidated(false);
    const per = s.allowPerSession && s.decision.canStartPerSession;
    const full = s.allowFulltime && s.decision.canStartFulltime;
    if (per && full) setType(null);
    else if (per) setType('per_session');
    else if (full) setType('fulltime');
    else setType(null);
  }

  async function start() {
    if (!studio || !type || !(type === 'per_session' ? perSessionOk : fulltimeOk)) return;
    setActionError(null);
    setBusy('start');
    if (!startKey.current) startKey.current = newIdempotencyKey();
    try {
      await api('/api/live/start', {
        method: 'POST',
        headers: { 'Idempotency-Key': startKey.current },
        body: JSON.stringify({ studioId: studio.id, type, idempotencyKey: startKey.current }),
      });
      startKey.current = null;
      await reload();
    } catch (err) {
      if (err instanceof ApiError && err.status !== 0) startKey.current = null;
      setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function stopMain(sessionId: number) {
    setActionError(null);
    setBusy('stop');
    try {
      await api('/api/live/stop', { method: 'POST', body: JSON.stringify({ sessionId }) });
      await reload();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function stopBackup(backupId: number) {
    setActionError(null);
    setBusy('backup');
    try {
      await api('/api/backup', { method: 'POST', body: JSON.stringify({ action: 'stop', backupId }) });
      await reload();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function startBackup(sessionId: number) {
    setActionError(null);
    setBusy('backup');
    try {
      await api('/api/backup', { method: 'POST', body: JSON.stringify({ action: 'start', sessionId }) });
      await reload();
    } catch (err) {
      setActionError(errorMessage(err));
      await reload();
    } finally {
      setBusy(null);
    }
  }

  async function submitViewers(e: React.FormEvent) {
    e.preventDefault();
    if (!data?.activeSession) return;
    const raw = viewersInput.trim();
    if (raw === '' || !/^\d+$/.test(raw)) {
      setViewersError('Isi jumlah viewers dengan bilangan bulat 0 atau lebih. Kolom kosong tidak dianggap nol.');
      return;
    }
    setViewersError(null);
    setBusy('viewers');
    try {
      await api('/api/live/viewers', { method: 'POST', body: JSON.stringify({ sessionId: data.activeSession.id, viewers: Number(raw) }) });
      await reload();
    } catch (err) {
      setViewersError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function openContinue() {
    setContinueInput('');
    setContinueError(null);
    setContinueOpen(true);
  }

  async function submitContinue(e: React.FormEvent) {
    e.preventDefault();
    if (!data?.activeSession) return;
    const raw = continueInput.trim();
    if (raw === '' || !/^\d+$/.test(raw)) {
      setContinueError('Isi viewers sesi yang akan ditutup dengan bilangan bulat 0 atau lebih.');
      return;
    }
    setContinueError(null);
    setBusy('continue');
    const sessionId = data.activeSession.id;
    if (!continueKey.current || continueKey.current.sessionId !== sessionId) {
      continueKey.current = { sessionId, key: newIdempotencyKey() };
    }
    const key = continueKey.current.key;
    try {
      await api('/api/live/continue', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ sessionId, viewers: Number(raw), idempotencyKey: key }),
      });
      continueKey.current = null;
      setContinueOpen(false);
      await reload();
    } catch (err) {
      if (err instanceof ApiError && err.status !== 0) continueKey.current = null;
      setContinueError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted">
        <Spinner /> Memuat studio…
      </div>
    );
  }

  if (error && !data) {
    return (
      <Alert tone="error">
        {error}{' '}
        <button type="button" onClick={() => void reload()} className="btn btn-link p-0 align-baseline">
          Coba lagi
        </button>
      </Alert>
    );
  }
  if (!data) return null;

  const active = data.activeSession;
  const wp = wibParts(now);
  const todayLabel = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Jakarta' }).format(new Date(now));

  return (
    <div className="mx-auto" style={{ maxWidth: 1050 }}>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 py-2">
        <div>
          <p className="mb-1 small text-muted">{todayLabel}</p>
          <h1 className="app-page-title">{active ? 'Sesi live kamu' : 'Mau live di studio mana?'}</h1>
        </div>
        <span className="badge bg-light text-dark num border px-3 py-2 fs-6" aria-label={`Jam sekarang ${wp.hour} lewat ${wp.minute}`}>
          {fmtWibTime(now)} WIB
        </span>
      </div>

      {actionError ? <div className="mb-3"><Alert tone="error">{actionError}</Alert></div> : null}

      {active && active.status === 'running' ? (
        <section aria-label="Sesi live aktif" className="card overflow-hidden">
          <div className="card-body p-3 p-sm-4">
            <div className="d-flex align-items-center justify-content-between gap-3">
              <span className={`badge ${active.type === 'backup' ? 'bg-warning-subtle text-warning' : 'bg-danger-subtle text-danger'} px-3 py-2`}>
                <span className="me-1">{active.type === 'backup' ? 'Sedang backup' : active.type === 'fulltime' ? 'Live fulltime' : 'Sedang live'}</span>
              </span>
              <span className="small text-muted">
                Mulai <span className="num fw-semibold text-body">{fmtWibTime(active.actualStartMs, true)}</span>
              </span>
            </div>

            <p className="mt-4 mb-1 small fw-semibold text-muted text-uppercase">{active.studioName}</p>
            <div className="d-flex flex-wrap align-items-end justify-content-between gap-3">
              <h2 className="fw-bold mb-0" style={{ fontSize: 28 }}>
                {active.type === 'backup' ? 'Backup sementara' : active.type === 'fulltime' ? 'Fulltime' : 'Per Sesi'}
              </h2>
              <p className="num fw-bold mb-0 px-3 py-2 rounded bg-body-tertiary" style={{ fontSize: 34 }} aria-hidden="true">
                {fmtElapsed(now - active.actualStartMs)}
              </p>
            </div>
            <p className="visually-hidden">Durasi berjalan sejak pukul {fmtWibTime(active.actualStartMs, true)}.</p>

            {active.type === 'backup' && active.parent ? (
              <div className="mt-4 p-3 rounded bg-body-tertiary">
                Backup untuk <span className="fw-semibold">{active.parent.hostName}</span>
              </div>
            ) : (
              <div className="mt-4 d-flex flex-wrap gap-2">
                {active.type === 'per_session' && active.targetEndMs ? (
                  now > active.targetEndMs ? (
                    <span className="badge bg-warning-subtle text-warning px-3 py-2">
                      Melewati target {fmtWibTime(active.targetEndMs)} · lewat {Math.floor((now - active.targetEndMs) / 60000)} mnt
                    </span>
                  ) : (
                    <span className="badge bg-primary-subtle text-primary px-3 py-2">
                      Target selesai {fmtWibTime(active.targetEndMs)} · sisa {Math.ceil((active.targetEndMs - now) / 60000)} mnt
                    </span>
                  )
                ) : (
                  <span className="badge bg-light text-dark px-3 py-2">Sampai Anda menekan Selesai</span>
                )}
              </div>
            )}

            {active.activeBackup ? (
              <div className="alert alert-warning d-flex align-items-start gap-2 mt-4 mb-0">
                <ShieldAlert style={{ fontSize: 18 }} />
                <span>
                  Backup aktif: <strong>{active.activeBackup.hostName}</strong> sejak {fmtWibTime(active.activeBackup.actualStartMs)}. Hentikan backup sebelum menutup sesi.
                </span>
              </div>
            ) : null}

            <div className="d-flex flex-wrap gap-2 border-top mt-4 pt-3">
              {active.type === 'backup' ? (
                <button type="button" onClick={() => stopBackup(active.id)} disabled={busy !== null} className="btn btn-danger btn-lg">
                  {busy === 'backup' ? <Spinner /> : <Square />}
                  Selesai Backup
                </button>
              ) : (
                <>
                  <button type="button" onClick={() => stopMain(active.id)} disabled={busy !== null} className="btn btn-danger btn-lg">
                    {busy === 'stop' ? <Spinner /> : <Square />}
                    Selesai Live
                  </button>
                  {active.type === 'per_session' && active.continueInfo?.available ? (
                    <button type="button" onClick={openContinue} disabled={busy !== null} className="btn btn-primary btn-lg">
                      <ArrowRight />
                      Lanjut Sesi Berikutnya
                    </button>
                  ) : null}
                </>
              )}
            </div>
            {active.type === 'per_session' && active.continueInfo ? (
              <p className="mt-3 mb-0 small text-muted d-flex align-items-start gap-2">
                <Clock3 style={{ fontSize: 16 }} />
                {active.continueInfo.message}
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {active && active.status === 'awaiting_viewers' ? (
        <section aria-label="Isi viewers sesi" className="card mx-auto" style={{ maxWidth: 640 }}>
          <div className="card-body p-3 p-sm-4">
            <span className="badge bg-warning-subtle text-warning">
              <CheckCircle2 className="me-1" /> Menunggu viewers
            </span>
            <h2 className="mt-3 fw-bold">
              {active.studioName} · {active.type === 'per_session' ? 'Per Sesi' : 'Fulltime'}
            </h2>
            <p className="small text-muted mb-0">
              <span className="num">{fmtWibTime(active.actualStartMs, true)}</span> – <span className="num">{active.actualEndMs ? fmtWibTime(active.actualEndMs, true) : '—'}</span>
              {active.actualEndMs ? ` · ${Math.max(1, Math.round((active.actualEndMs - active.actualStartMs) / 60000))} menit` : ''}
            </p>
            <form onSubmit={submitViewers} className="mt-4" noValidate>
              {viewersError ? <div className="mb-3"><Alert tone="error">{viewersError}</Alert></div> : null}
              <div className="mb-3">
                <label htmlFor="viewers-after-stop" className="form-label fw-semibold">Jumlah viewers</label>
                <input
                  id="viewers-after-stop"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  className="form-control form-control-lg num"
                  placeholder="mis. 120"
                  value={viewersInput}
                  onChange={(e) => setViewersInput(e.target.value)}
                  aria-describedby="viewers-help"
                  aria-invalid={viewersError ? true : undefined}
                />
                <p id="viewers-help" className="form-text mb-0">Isi 0 jika tidak ada viewers.</p>
              </div>
              <button type="submit" disabled={busy !== null} className="btn btn-primary btn-lg w-100">
                {busy === 'viewers' ? <Spinner /> : <CheckCircle2 />}
                Simpan Viewers
              </button>
            </form>
          </div>
        </section>
      ) : null}

      {!active ? (
        <div className="row g-3 g-lg-4 align-items-start">
          <section aria-label="Pilih studio" className="col-lg-6">
            <div className="card">
              <div className="card-header d-flex align-items-center justify-content-between">
                <h2 className="h6 fw-bold mb-0">1. Pilih studio</h2>
                <span className="small text-muted">{data.studios.length} studio diizinkan</span>
              </div>
              {data.studios.length === 0 ? (
                <div className="card-body text-center text-muted">Belum ada studio yang diizinkan untuk akun ini.</div>
              ) : (
                <div className="list-group list-group-flush">
                  {data.studios.map((s) => {
                    const selected = s.id === studioId;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => pickStudio(s)}
                        aria-pressed={selected}
                        className="list-group-item list-group-item-action text-start p-3"
                        style={selected ? { borderColor: 'var(--lk-primary)', boxShadow: 'inset 0 0 0 1px var(--lk-primary)', background: 'rgba(var(--lk-primary-rgb), .06)' } : undefined}
                      >
                        <div className="d-flex align-items-center justify-content-between gap-2">
                          <div>
                            <p className="mb-0 fw-bold">{s.name}</p>
                            <p className="mb-0 small text-muted num">{minutesToHhmm(s.openMinute)}–{minutesToHhmm(s.closeMinute)} WIB</p>
                          </div>
                          <span className={`badge ${STATE_BADGE[s.state]}`}>{STATE_LABEL[s.state]}</span>
                        </div>
                        {s.activeMain ? (
                          <p className="mt-2 mb-0 small text-muted d-flex align-items-center gap-1">
                            <UserRound style={{ fontSize: 14 }} />
                            {s.activeMain.backupHostName
                              ? `${s.activeMain.hostName} · backup oleh ${s.activeMain.backupHostName}`
                              : `${s.activeMain.hostName} sedang live sejak ${fmtWibTime(s.activeMain.startedAtMs)}`}
                          </p>
                        ) : null}
                        {selected && s.state === 'available' ? <p className="mt-2 mb-0 small text-primary">{s.decision.message}</p> : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <div className="col-lg-6">
            <div className="card">
              <div className="card-body p-3 p-sm-4">
                {studio?.activeMain ? (
                  <section aria-label="Backup sesi" className="mb-4">
                    <h2 className="h6 fw-bold mb-2">Backup sesi live</h2>
                    <p className="small text-muted">{studio.activeMain.hostName} sedang live di {studio.name} sejak {fmtWibTime(studio.activeMain.startedAtMs)}.</p>
                    {studio.coverEligible ? (
                      <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => startBackup(studio.activeMain!.id)}>
                        {busy === 'backup' ? <Spinner /> : <Play />} Mulai backup {studio.activeMain.hostName}
                      </button>
                    ) : <p className="small text-muted mb-0">{studio.coverReason}</p>}
                  </section>
                ) : null}

                {studio ? (
                  <section aria-label="Pilih tipe live">
                    <h2 className="h6 fw-bold mb-3">2. Pilih tipe live</h2>
                    <div role="radiogroup" aria-label="Tipe live" className="d-grid gap-2">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={type === 'per_session'}
                        disabled={!perSessionOk}
                        onClick={() => { setTypeInvalidated(false); setType('per_session'); }}
                        className="btn text-start p-3"
                        style={{
                          border: `1px solid ${type === 'per_session' && perSessionOk ? 'var(--lk-primary)' : 'var(--lk-border-color)'}`,
                          background: type === 'per_session' && perSessionOk ? 'rgba(var(--lk-primary-rgb), .08)' : 'var(--lk-secondary-bg)',
                        }}
                      >
                        <span className="d-flex align-items-center justify-content-between gap-2">
                          <span className="fw-bold">Per Sesi</span>
                          <span className={`badge ${perSessionOk ? 'bg-primary-subtle text-primary' : 'bg-secondary-subtle text-secondary'}`}>{perSessionOk ? 'Tersedia' : 'Tidak tersedia'}</span>
                        </span>
                        <span className="d-block small text-muted mt-1">
                          {perSessionOk && studio.decision.slot
                            ? `Slot ${minutesToHhmm(studio.decision.slot.startMinute)}–${minutesToHhmm(studio.decision.slot.targetEndMinute)} · target selesai ${minutesToHhmm(studio.decision.slot.targetEndMinute)}.`
                            : studio.decision.nextSlot
                              ? `Di luar jendela slot. Slot berikutnya ${minutesToHhmm(studio.decision.nextSlot.startMinute)}, bisa dimulai mulai ${minutesToHhmm(studio.decision.nextSlot.waitUntilMinute)}.`
                              : studio.decision.message}
                        </span>
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={type === 'fulltime'}
                        disabled={!fulltimeOk}
                        onClick={() => { setTypeInvalidated(false); setType('fulltime'); }}
                        className="btn text-start p-3"
                        style={{
                          border: `1px solid ${type === 'fulltime' && fulltimeOk ? 'var(--lk-primary)' : 'var(--lk-border-color)'}`,
                          background: type === 'fulltime' && fulltimeOk ? 'rgba(var(--lk-primary-rgb), .08)' : 'var(--lk-secondary-bg)',
                        }}
                      >
                        <span className="d-flex align-items-center justify-content-between gap-2">
                          <span className="fw-bold">Fulltime</span>
                          <span className={`badge ${fulltimeOk ? 'bg-primary-subtle text-primary' : 'bg-secondary-subtle text-secondary'}`}>{fulltimeOk ? 'Tersedia' : 'Tidak tersedia'}</span>
                        </span>
                        <span className="d-block small text-muted mt-1">
                          {fulltimeOk
                            ? `Sampai Anda menekan Selesai · studio tutup ${minutesToHhmm(studio.closeMinute)} WIB. Satu sesi utuh, viewers diisi sekali.`
                            : studio.decision.message}
                        </span>
                      </button>
                    </div>
                  </section>
                ) : (
                  <div>
                    <h2 className="h6 fw-bold mb-2">2. Pilih tipe live</h2>
                    <p className="small text-muted mb-0">Pilih studio untuk melihat tipe live.</p>
                  </div>
                )}

                <div className="border-top mt-4 pt-3">
                  {studio && studio.state !== 'available' ? (
                    <div className="mb-3">
                      <Alert tone="info">
                        {studio.state === 'closed'
                          ? studio.decision.message
                          : studio.activeMain
                            ? `${studio.name} dipakai ${studio.activeMain.hostName}${studio.activeMain.backupHostName ? ` (backup ${studio.activeMain.backupHostName})` : ''}.`
                            : 'Studio belum tersedia.'}
                      </Alert>
                    </div>
                  ) : null}
                  {studio && studio.state === 'available' && !perSessionOk && !fulltimeOk ? <div className="mb-3"><Alert tone="warn">{studio.decision.message}</Alert></div> : null}
                  {studio && type && (type === 'per_session' ? perSessionOk : fulltimeOk) ? (
                    <div className="rounded bg-body-tertiary p-3 mb-3">
                      <p className="mb-1 fw-semibold">Siap mulai</p>
                      <p className="mb-0 small text-muted">
                        {studio.name} · {type === 'per_session' ? 'Per Sesi' : 'Fulltime'}
                        {type === 'per_session' && studio.decision.slot ? ` · slot ${minutesToHhmm(studio.decision.slot.startMinute)}–${minutesToHhmm(studio.decision.slot.targetEndMinute)} WIB` : ''}
                      </p>
                    </div>
                  ) : studio && (perSessionOk || fulltimeOk) ? (
                    <p className="small text-muted">{typeInvalidated ? 'Pilihan sebelumnya tidak tersedia lagi. Pilih tipe live kembali.' : 'Pilih tipe live sebelum mulai.'}</p>
                  ) : null}
                  <button
                    type="button"
                    onClick={start}
                    disabled={!studio || !type || studio.state !== 'available' || !(type === 'per_session' ? perSessionOk : fulltimeOk) || busy !== null}
                    className="btn btn-primary btn-lg w-100"
                  >
                    {busy === 'start' ? <Spinner /> : <Play />}
                    {busy === 'start' ? 'Memulai live…' : 'Mulai Live'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <Modal
        open={continueOpen}
        onClose={() => setContinueOpen(false)}
        title="Lanjut Sesi Berikutnya"
        description={active?.continueInfo?.message}
        footer={
          <>
            <button type="button" className="btn btn-light" onClick={() => setContinueOpen(false)}>Batal</button>
            <button type="submit" form="continue-form" className="btn btn-primary" disabled={busy !== null}>
              {busy === 'continue' ? <Spinner /> : <ArrowRight />}
              Tutup &amp; Lanjut
            </button>
          </>
        }
      >
        <form id="continue-form" onSubmit={submitContinue} noValidate>
          {continueError ? <div className="mb-3"><Alert tone="error">{continueError}</Alert></div> : null}
          <p className="small text-muted">Isi viewers sesi lama sebelum lanjut.</p>
          <div>
            <label htmlFor="continue-viewers" className="form-label fw-semibold">Viewers sesi lama</label>
            <input
              id="continue-viewers"
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              className="form-control form-control-lg num"
              value={continueInput}
              onChange={(e) => setContinueInput(e.target.value)}
              aria-describedby="continue-help"
            />
            <p id="continue-help" className="form-text mb-0">Bilangan bulat 0 atau lebih.</p>
          </div>
        </form>
      </Modal>
    </div>
  );
}
