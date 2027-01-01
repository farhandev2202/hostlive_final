'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, Eye, History, ShieldCheck, Trash2, UserRound } from '@/components/shared/icons';
import { api, errorMessage } from '@/lib/api-client';
import { Alert, Modal, Spinner } from '@/components/shared/ui';
import { formatRupiah } from '@/lib/money';
import { fmtDuration, fmtWibDateTime, fmtWibTime, fromWibInputValue, toWibInputValue, minutesToHhmm } from '@/lib/time';

export type AdminSettings = {
  users: Array<{ id: string; name: string; role: string; active: boolean; studios: string[] }>;
  studios: Array<{ id: string; name: string; active: boolean; openMinute: number; closeMinute: number; hosts: string[] }>;
};

type BackupRow = {
  id: number;
  hostId: string;
  hostName: string;
  hostInitials: string;
  status: 'running' | 'awaiting_viewers' | 'done';
  actualStartMs: number;
  actualEndMs: number | null;
  overlapMs: number;
};

type Detail = {
  serverNow: number;
  session: {
    id: number;
    studioId: string;
    studioName: string;
    hostId: string;
    hostName: string;
    type: 'per_session' | 'fulltime';
    businessDate: string;
    slotStartMinute: number | null;
    targetEndMs: number | null;
    actualStartMs: number;
    actualEndMs: number | null;
    status: 'running' | 'awaiting_viewers' | 'done';
    viewers: number | null;
    verified: boolean;
    version: number;
  };
  backups: BackupRow[];
  duration: { grossMs: number; effectiveMainMs: number; backupCoveredMs: number };
  corrections: Array<{ id: number; action: string; reason: string; adminName: string | null; createdAt: number }>;
  orders: {
    byHost: Array<{ hostId: string | null; hostName: string; count: number; gmv: number }>;
    totalCount: number;
    totalGmv: number;
    tmsCount: number;
    tmsGmv: number;
    unlinkedInRange: { count: number; gmv: number };
  };
  liveOrders: Array<{
    orderId: string;
    skuId: string;
    productName: string;
    gmv: number;
    orderTimeMs: number;
    statusClass: string;
    actualHostId: string | null;
    attributionMethod: string | null;
  }>;
  canCorrect: boolean;
  monthFinal: boolean;
};

type Preview = {
  valid: boolean;
  errors: Array<{ code: string; message: string }>;
  before: { durationMs: number; orders: number; gmv: number };
  after: {
    durationMs: number;
    orders: number;
    gmv: number;
    byHost: Array<{ hostId: string; hostName: string; orders: number; gmv: number }>;
  };
  diff: { orders: number; gmv: number; durationMs: number };
  unlinkedAfter: number;
  affectedSessions: Array<{ sessionId: number; hostName: string }>;
  manualConflictsAfter: Array<{ orderId: string; skuId: string; gmv: number; orderTimeMs: number }>;
  candidate: { status: string; hostName: string; studioName: string };
};

const ACTION_LABEL: Record<string, string> = {
  edit: 'Koreksi waktu/data',
  create_missed: 'Tambah sesi terlewat',
  backup_end: 'Akhir backup admin',
  assign_order: 'Penetapan pesanan manual',
};

const STATUS_LABEL: Record<string, string> = { running: 'Berjalan', awaiting_viewers: 'Menunggu viewers', done: 'Selesai' };
const STATUS_BADGE: Record<string, string> = {
  running: 'badge bg-primary-subtle text-primary',
  awaiting_viewers: 'badge bg-warning-subtle text-warning',
  done: 'badge bg-success-subtle text-success',
};

export function SessionDetailDrawer({
  sessionId,
  onClose,
  onChanged,
  onDeleted,
  settings,
}: {
  sessionId: number | null;
  onClose: () => void;
  onChanged: () => void;
  onDeleted?: (message: string) => void;
  settings: AdminSettings | null;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [studioId, setStudioId] = useState('');
  const [hostId, setHostId] = useState('');
  const [type, setType] = useState<'per_session' | 'fulltime'>('per_session');
  const [startValue, setStartValue] = useState('');
  const [endValue, setEndValue] = useState('');
  const [viewersValue, setViewersValue] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [backupEndValue, setBackupEndValue] = useState('');
  const [backupReason, setBackupReason] = useState('');
  const [backupError, setBackupError] = useState<string | null>(null);

  const load = useCallback(async (id: number, keepForms = false) => {
    setLoading(true);
    setError(null);
    try {
      const d = await api<Detail>(`/api/admin/sessions/${id}`);
      setDetail(d);
      if (!keepForms) {
        setStudioId(d.session.studioId);
        setHostId(d.session.hostId);
        setType(d.session.type);
        setStartValue(toWibInputValue(d.session.actualStartMs));
        setEndValue(d.session.actualEndMs ? toWibInputValue(d.session.actualEndMs) : '');
        setViewersValue(d.session.viewers === null ? '' : String(d.session.viewers));
        setReason('');
        setPreview(null);
        setFormError(null);
        setBackupEndValue('');
        setBackupReason('');
        setBackupError(null);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (sessionId === null) {
      setDetail(null);
      setNotice(null);
      setPreview(null);
      setDeleteOpen(false);
      setDeleteError(null);
      return;
    }
    setNotice(null);
    setDeleteOpen(false);
    setDeleteError(null);
    void load(sessionId);
  }, [sessionId, load]);

  const eligibleHosts = useMemo(() => {
    if (!settings) return [];
    return settings.users.filter((u) => u.active && (u.studios.includes(studioId) || u.id === detail?.session.hostId));
  }, [settings, studioId, detail]);

  function patchFromForm() {
    const startMs = fromWibInputValue(startValue);
    const endMs = endValue.trim() === '' ? null : fromWibInputValue(endValue);
    if (Number.isNaN(startMs)) throw new Error('Waktu mulai tidak valid.');
    if (endMs !== null && Number.isNaN(endMs)) throw new Error('Waktu selesai tidak valid.');
    const vRaw = viewersValue.trim();
    if (vRaw !== '' && !/^\d+$/.test(vRaw)) throw new Error('Viewers harus bilangan bulat 0 atau lebih, atau kosong.');
    return {
      studioId,
      hostId,
      type,
      actualStartMs: Math.round(startMs),
      actualEndMs: endMs === null ? null : Math.round(endMs),
      viewers: vRaw === '' ? null : Number(vRaw),
    };
  }

  async function runPreview() {
    if (!detail) return;
    setFormError(null);
    setNotice(null);
    try {
      const patch = patchFromForm();
      setBusy('preview');
      const p = await api<Preview>(`/api/admin/sessions/${detail.session.id}/correction`, {
        method: 'POST',
        body: JSON.stringify({ patch, reason, expectedVersion: detail.session.version, preview: true }),
      });
      setPreview(p);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function confirmCorrection() {
    if (!detail || !preview?.valid) return;
    if (!reason.trim()) {
      setFormError('Alasan koreksi wajib diisi sebelum menyimpan.');
      return;
    }
    setFormError(null);
    setBusy('apply');
    try {
      const patch = patchFromForm();
      await api(`/api/admin/sessions/${detail.session.id}/correction`, {
        method: 'POST',
        body: JSON.stringify({ patch, reason, expectedVersion: detail.session.version, preview: false }),
      });
      setNotice('Koreksi tersimpan.');
      setReason('');
      setPreview(null);
      await load(detail.session.id);
      onChanged();
    } catch (err) {
      setFormError(errorMessage(err));
      if ((err as { code?: string })?.code === 'STALE_VERSION') await load(detail.session.id);
    } finally {
      setBusy(null);
    }
  }

  async function toggleVerify(verified: boolean) {
    if (!detail) return;
    setBusy('verify');
    setError(null);
    try {
      await api(`/api/admin/sessions/${detail.session.id}/verify`, { method: 'POST', body: JSON.stringify({ verified }) });
      setNotice(verified ? 'Sesi terverifikasi.' : 'Verifikasi dibatalkan.');
      await load(detail.session.id, true);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function confirmDelete() {
    if (!detail) return;
    const id = detail.session.id;
    setBusy('delete');
    setDeleteError(null);
    try {
      await api(`/api/admin/sessions/${id}`, { method: 'DELETE' });
      setDeleteOpen(false);
      onDeleted?.(`Sesi #${id} dihapus.`);
      onChanged();
      onClose();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function adminEndBackup(backupId: number) {
    setBackupError(null);
    if (!backupReason.trim()) {
      setBackupError('Alasan wajib diisi untuk mengakhiri backup.');
      return;
    }
    let endMs: number | null = null;
    if (backupEndValue.trim() !== '') {
      const parsed = fromWibInputValue(backupEndValue);
      if (Number.isNaN(parsed)) {
        setBackupError('Waktu selesai backup tidak valid.');
        return;
      }
      endMs = Math.round(parsed);
    }
    setBusy('backup');
    try {
      await api('/api/backup', { method: 'POST', body: JSON.stringify({ action: 'admin_end', backupId, endMs, reason: backupReason }) });
      setNotice('Backup diakhiri.');
      setBackupReason('');
      setBackupEndValue('');
      await load(sessionId!, true);
      onChanged();
    } catch (err) {
      setBackupError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const session = detail?.session;

  return (
    <>
    <Modal
      open={sessionId !== null}
      onClose={onClose}
      title={session ? `${session.studioName} · ${session.hostName}` : 'Detail sesi'}
      description={session ? `Sesi #${session.id} · ${session.type === 'per_session' ? 'Per Sesi' : 'Fulltime'} · ${fmtWibDateTime(session.actualStartMs)}` : undefined}
      side
      footer={
        session ? (
          <div className="d-flex w-100 flex-wrap align-items-center justify-content-between gap-2">
            <span className="small text-muted">Versi sesi {session.version}{detail?.monthFinal ? ' · bulan final' : ''}</span>
            <div className="d-flex gap-2">
              <button
                type="button"
                onClick={() => { setDeleteOpen(true); setDeleteError(null); }}
                disabled={busy !== null || detail?.monthFinal}
                className="btn btn-outline-danger btn-sm"
                title={detail?.monthFinal ? 'Bulan final: buka kembali di Laporan sebelum menghapus.' : undefined}
              >
                <Trash2 /> Hapus sesi
              </button>
              <button type="button" onClick={onClose} className="btn btn-light">Tutup</button>
            </div>
          </div>
        ) : null
      }
    >
      {loading && !detail ? (
        <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat detail sesi…</div>
      ) : error && !detail ? (
        <Alert tone="error">{error}</Alert>
      ) : detail && session ? (
        <div className="d-grid gap-3">
          {error ? <Alert tone="error">{error}</Alert> : null}
          {notice ? <Alert tone="ok">{notice}</Alert> : null}

          <section className="card">
            <div className="card-body">
              <div className="d-flex flex-wrap align-items-center gap-2">
                <span className={STATUS_BADGE[session.status]}>{STATUS_LABEL[session.status]}</span>
                {session.verified ? <span className="badge bg-success-subtle text-success"><ShieldCheck className="me-1" /> Terverifikasi</span> : <span className="badge bg-secondary-subtle text-secondary">Belum terverifikasi</span>}
                {detail.monthFinal ? <span className="badge bg-danger-subtle text-danger"><AlertTriangle className="me-1" /> Bulan final</span> : null}
              </div>
              <dl className="row g-3 mt-3 mb-0 small">
                <div className="col-6">
                  <dt className="small fw-normal text-muted">Mulai aktual</dt>
                  <dd className="num fw-semibold mb-0">{fmtWibTime(session.actualStartMs, true)} WIB</dd>
                </div>
                <div className="col-6">
                  <dt className="small fw-normal text-muted">Selesai aktual</dt>
                  <dd className="num fw-semibold mb-0">{session.actualEndMs ? `${fmtWibTime(session.actualEndMs, true)} WIB` : 'Masih berjalan'}</dd>
                </div>
                <div className="col-6">
                  <dt className="small fw-normal text-muted">Pelaksana utama</dt>
                  <dd className="fw-semibold mb-0 d-flex align-items-center gap-1"><UserRound /> {session.hostName}</dd>
                </div>
                <div className="col-6">
                  <dt className="small fw-normal text-muted">Tipe dan slot</dt>
                  <dd className="fw-semibold mb-0">{session.type === 'per_session' ? `Per Sesi ${session.slotStartMinute !== null ? `· slot ${minutesToHhmm(session.slotStartMinute)}` : ''}` : 'Fulltime'}</dd>
                </div>
                <div className="col-6">
                  <dt className="small fw-normal text-muted">Viewers</dt>
                  <dd className="num fw-semibold mb-0">{session.viewers === null ? 'Belum diisi' : session.viewers}</dd>
                </div>
                <div className="col-6">
                  <dt className="small fw-normal text-muted">Target selesai</dt>
                  <dd className="num fw-semibold mb-0">{session.targetEndMs ? `${fmtWibTime(session.targetEndMs)} WIB` : 'Tanpa target'}</dd>
                </div>
              </dl>
              {session.status === 'done' ? (
                <div className="mt-3 pt-3 border-top">
                  <button type="button" onClick={() => toggleVerify(!session.verified)} disabled={busy !== null || detail.monthFinal} className={`btn btn-sm ${session.verified ? 'btn-light' : 'btn-primary'}`}>
                    {busy === 'verify' ? <Spinner /> : <CheckCircle2 />}
                    {session.verified ? 'Batalkan verifikasi' : 'Verifikasi sesi'}
                  </button>
                  {detail.monthFinal ? <p className="small text-muted mt-2 mb-0">Bulan final · buka kembali di Laporan.</p> : null}
                </div>
              ) : (
                <p className="small text-muted mt-3 mb-0 border-top pt-3">Hanya untuk sesi selesai.</p>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-body">
              <h3 className="h6 fw-bold mb-3">Durasi</h3>
              <div className="row g-2 text-center">
                <div className="col-4"><div className="rounded bg-body-tertiary p-3"><p className="small text-muted mb-1">Bruto</p><p className="num fw-bold mb-0">{fmtDuration(detail.duration.grossMs)}</p></div></div>
                <div className="col-4"><div className="rounded bg-success-subtle p-3"><p className="small text-success mb-1">Efektif utama</p><p className="num fw-bold text-success mb-0">{fmtDuration(detail.duration.effectiveMainMs)}</p></div></div>
                <div className="col-4"><div className="rounded bg-warning-subtle p-3"><p className="small text-warning mb-1">Ditutup backup</p><p className="num fw-bold text-warning mb-0">{fmtDuration(detail.duration.backupCoveredMs)}</p></div></div>
              </div>
            </div>
          </section>

          {detail.backups.length > 0 ? (
            <section className="card">
              <div className="card-body">
                <h3 className="h6 fw-bold mb-3">Backup</h3>
                <div className="d-grid gap-2">
                  {detail.backups.map((b) => (
                    <div key={b.id} className="rounded border p-3 bg-body-tertiary">
                      <div className="d-flex align-items-center justify-content-between gap-2">
                        <p className="fw-semibold mb-0">{b.hostName}</p>
                        <span className={`badge ${b.status === 'done' ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-warning'}`}>{b.status === 'done' ? 'Selesai' : 'Berjalan'}</span>
                      </div>
                      <p className="num small text-muted mt-1 mb-0">
                        {fmtWibTime(b.actualStartMs, true)} – {b.actualEndMs ? fmtWibTime(b.actualEndMs, true) : 'berjalan'} · {fmtDuration(b.overlapMs)}
                      </p>
                      {b.status === 'running' ? (
                        <div className="mt-3 pt-3 border-top">
                          {backupError ? <div className="mb-2"><Alert tone="error">{backupError}</Alert></div> : null}
                          <div className="mb-2">
                            <label htmlFor={`backup-end-${b.id}`} className="form-label small">Waktu selesai terkonfirmasi (opsional)</label>
                            <input id={`backup-end-${b.id}`} type="datetime-local" step={1} className="form-control form-control-sm num" value={backupEndValue} onChange={(e) => setBackupEndValue(e.target.value)} />
                            <p className="form-text mb-0">Kosongkan = waktu sekarang.</p>
                          </div>
                          <div className="mb-2">
                            <label htmlFor={`backup-reason-${b.id}`} className="form-label small">Alasan</label>
                            <input id={`backup-reason-${b.id}`} className="form-control form-control-sm" placeholder="mis. backup lupa dihentikan" value={backupReason} onChange={(e) => setBackupReason(e.target.value)} />
                          </div>
                          <button type="button" className="btn btn-light btn-sm" disabled={busy !== null} onClick={() => adminEndBackup(b.id)}>
                            {busy === 'backup' ? <Spinner /> : <Clock3 />}
                            Akhiri Backup
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          ) : null}

          <section className="card">
            <div className="card-body">
              <h3 className="h6 fw-bold mb-2">Pesanan LIVE</h3>
              <div className="d-flex flex-wrap gap-3 small text-muted">
                <span>Aktual <span className="num fw-semibold text-body">{detail.orders.totalCount}</span> pesanan · <span className="num fw-semibold text-body">{formatRupiah(detail.orders.totalGmv)}</span></span>
                <span>Belum terhubung dalam rentang: <span className="num fw-semibold text-body">{detail.orders.unlinkedInRange.count} · {formatRupiah(detail.orders.unlinkedInRange.gmv)}</span></span>
              </div>
              {detail.orders.tmsCount > 0 ? (
                <p className="num small rounded bg-warning-subtle text-warning px-2 py-1 mt-2 mb-0">
                  TMS (evaluasi): {detail.orders.tmsCount} order · {formatRupiah(detail.orders.tmsGmv)} — tidak masuk GMV aktual
                </p>
              ) : null}
              {detail.orders.byHost.length > 0 ? (
                <div className="d-grid gap-1 mt-3">
                  {detail.orders.byHost.map((h) => (
                    <div key={h.hostId ?? 'none'} className="d-flex align-items-center justify-content-between gap-2 rounded bg-body-tertiary px-3 py-2 small">
                      <span className="d-flex align-items-center gap-1 fw-medium"><UserRound /> {h.hostName}</span>
                      <span className="num">{formatRupiah(h.gmv)} <span className="text-muted">· {h.count} order</span></span>
                    </div>
                  ))}
                </div>
              ) : null}
              {detail.liveOrders.length > 0 ? (
                <div className="table-responsive-wrap mt-3 rounded border" style={{ maxHeight: 260, overflowY: 'auto' }}>
                  <table className="table table-sm table-hover mb-0 align-middle">
                    <thead className="sticky-top bg-body">
                      <tr className="small text-muted">
                        <th>Waktu</th>
                        <th>Produk</th>
                        <th>Pelaksana</th>
                        <th className="text-end">GMV</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.liveOrders.map((o) => (
                        <tr key={`${o.orderId}-${o.skuId}`}>
                          <td className="num text-muted text-nowrap">{fmtWibTime(o.orderTimeMs, true)}</td>
                          <td style={{ maxWidth: 180 }}><span className="d-inline-block text-truncate w-100" title={o.productName}>{o.productName || '—'}</span></td>
                          <td>
                            {o.statusClass === 'tms' ? <span className="badge bg-warning-subtle text-warning">TMS</span> : o.actualHostId ? 'Terhubung' : 'Belum terhubung'}
                            {o.attributionMethod === 'manual' ? <span className="badge bg-warning-subtle text-warning ms-1">manual</span> : null}
                          </td>
                          <td className="num text-end text-nowrap">{formatRupiah(o.gmv)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="small text-muted mt-3 mb-0">Belum ada pesanan LIVE pada rentang sesi ini.</p>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-body">
              <h3 className="h6 fw-bold d-flex align-items-center gap-2 mb-2"><Eye /> Koreksi realisasi</h3>
              {!detail.canCorrect ? (
                <p className="small text-muted mb-0">Bulan final · buka kembali di Laporan.</p>
              ) : (
                <>
                  <p className="small text-muted mt-1">Isi waktu selesai = sekarang untuk tutup paksa.</p>
                  <div className="row g-3 mt-1">
                    <div className="col-sm-6">
                      <label htmlFor="corr-studio" className="form-label">Studio</label>
                      <select id="corr-studio" className="form-select" value={studioId} onChange={(e) => { setStudioId(e.target.value); setPreview(null); }}>
                        {(settings?.studios ?? []).filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </div>
                    <div className="col-sm-6">
                      <label htmlFor="corr-host" className="form-label">Pelaksana</label>
                      <select id="corr-host" className="form-select" value={hostId} onChange={(e) => { setHostId(e.target.value); setPreview(null); }}>
                        {eligibleHosts.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </select>
                    </div>
                    <div className="col-sm-6">
                      <label htmlFor="corr-type" className="form-label">Tipe</label>
                      <select id="corr-type" className="form-select" value={type} onChange={(e) => { setType(e.target.value as 'per_session' | 'fulltime'); setPreview(null); }}>
                        <option value="per_session">Per Sesi</option>
                        <option value="fulltime">Fulltime</option>
                      </select>
                    </div>
                    <div className="col-sm-6">
                      <label htmlFor="corr-viewers" className="form-label">Viewers</label>
                      <input id="corr-viewers" type="number" min={0} step={1} className="form-control num" placeholder="kosong = belum diisi" value={viewersValue} onChange={(e) => { setViewersValue(e.target.value); setPreview(null); }} />
                    </div>
                    <div className="col-sm-6">
                      <label htmlFor="corr-start" className="form-label">Mulai aktual (WIB)</label>
                      <input id="corr-start" type="datetime-local" step={1} className="form-control num" value={startValue} onChange={(e) => { setStartValue(e.target.value); setPreview(null); }} />
                    </div>
                    <div className="col-sm-6">
                      <label htmlFor="corr-end" className="form-label">Selesai aktual (WIB)</label>
                      <input id="corr-end" type="datetime-local" step={1} className="form-control num" value={endValue} onChange={(e) => { setEndValue(e.target.value); setPreview(null); }} />
                    </div>
                    <div className="col-12">
                      <label htmlFor="corr-reason" className="form-label">Alasan koreksi</label>
                      <textarea id="corr-reason" rows={2} className="form-control" placeholder="mis. host baru menekan mulai pukul 08.07 padahal sudah live 08.00" value={reason} onChange={(e) => { setReason(e.target.value); setPreview(null); }} />
                    </div>
                  </div>

                  {formError ? <div className="mt-3"><Alert tone="error">{formError}</Alert></div> : null}

                  {preview ? (
                    <div className="mt-3 p-3 rounded border bg-body-tertiary">
                      {!preview.valid ? (
                        <div className="alert alert-danger mb-0 py-2">
                          <p className="fw-semibold mb-1">Perubahan belum bisa disimpan:</p>
                          <ul className="mb-0 ps-3 small">
                            {preview.errors.map((e, i) => <li key={`${e.code}-${i}`}>{e.message}</li>)}
                          </ul>
                        </div>
                      ) : (
                        <>
                          <p className="small fw-bold text-success text-uppercase mb-2">Pratinjau valid</p>
                          <div className="row g-2 text-center mb-2">
                            <div className="col-4"><p className="small text-muted mb-0">Durasi</p><p className="num small fw-semibold mb-0">{fmtDuration(preview.before.durationMs)} → {fmtDuration(preview.after.durationMs)}</p></div>
                            <div className="col-4"><p className="small text-muted mb-0">Pesanan</p><p className="num small fw-semibold mb-0">{preview.before.orders} → {preview.after.orders}</p></div>
                            <div className="col-4"><p className="small text-muted mb-0">GMV</p><p className="num small fw-semibold mb-0">{formatRupiah(preview.before.gmv)} → {formatRupiah(preview.after.gmv)}</p></div>
                          </div>
                          <p className="small mb-2">
                            Selisih: <span className="num fw-semibold">{preview.diff.orders >= 0 ? '+' : ''}{preview.diff.orders} pesanan</span> ·{' '}
                            <span className="num fw-semibold">{formatRupiah(preview.diff.gmv)}</span> · durasi{' '}
                            <span className="num fw-semibold">{preview.diff.durationMs >= 0 ? '+' : '-'}{fmtDuration(Math.abs(preview.diff.durationMs))}</span>
                          </p>
                          {preview.after.byHost.length > 0 ? (
                            <div className="mb-2">
                              <p className="small fw-semibold text-muted mb-1">GMV setelah koreksi per pelaksana</p>
                              <div className="d-grid gap-1">
                                {preview.after.byHost.map((h) => (
                                  <div key={h.hostId} className="d-flex align-items-center justify-content-between small">
                                    <span>{h.hostName}</span>
                                    <span className="num">{formatRupiah(h.gmv)} <span className="text-muted">· {h.orders} order</span></span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}
                          <p className="small text-muted mb-0">
                            Belum terhubung setelah koreksi: <span className="num fw-semibold text-body">{preview.unlinkedAfter}</span>. Status akhir: {STATUS_LABEL[preview.candidate.status] ?? preview.candidate.status}.
                            {preview.affectedSessions.length > 0 ? ` Verifikasi ulang diperlukan untuk ${preview.affectedSessions.length} sesi lain: ${preview.affectedSessions.map((s) => `#${s.sessionId} ${s.hostName}`).join(', ')}.` : ''}
                          </p>
                          {preview.manualConflictsAfter.length > 0 ? (
                            <div className="mt-2"><Alert tone="warn">{preview.manualConflictsAfter.length} penetapan manual berada di luar rentang baru dan akan masuk antrean tinjauan.</Alert></div>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}

                  <div className="d-flex flex-wrap gap-2 mt-3">
                    <button type="button" className="btn btn-light" onClick={runPreview} disabled={busy !== null}>
                      {busy === 'preview' ? <Spinner /> : null}
                      Pratinjau Perubahan
                    </button>
                    <button type="button" className="btn btn-primary" onClick={confirmCorrection} disabled={busy !== null || !preview?.valid || !reason.trim()}>
                      {busy === 'apply' ? <Spinner /> : <CheckCircle2 />}
                      Konfirmasi Koreksi
                    </button>
                  </div>
                  {preview?.valid && !reason.trim() ? <p className="small text-warning mt-2 mb-0">Isi alasan koreksi untuk mengaktifkan tombol konfirmasi.</p> : null}
                </>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-body">
              <h3 className="h6 fw-bold d-flex align-items-center gap-2 mb-3"><History /> Histori koreksi</h3>
              {detail.corrections.length === 0 ? (
                <p className="small text-muted mb-0">Belum ada koreksi untuk sesi ini.</p>
              ) : (
                <div className="d-grid gap-2">
                  {detail.corrections.map((c) => (
                    <div key={c.id} className="rounded border bg-body-tertiary px-3 py-2 small">
                      <div className="d-flex flex-wrap align-items-center justify-content-between gap-1">
                        <span className="fw-semibold">{ACTION_LABEL[c.action] ?? c.action}</span>
                        <span className="num small text-muted">{fmtWibDateTime(c.createdAt)}</span>
                      </div>
                      <p className="text-muted mb-0 mt-1">{c.adminName ?? 'Admin'} · {c.reason}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      ) : null}
    </Modal>
    <Modal
      open={deleteOpen && detail !== null}
      onClose={() => { if (busy !== 'delete') { setDeleteOpen(false); setDeleteError(null); } }}
      title="Hapus sesi ini?"
      description={session ? `${session.studioName} · ${session.hostName} · ${fmtWibDateTime(session.actualStartMs, true)}` : undefined}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-light" onClick={() => { setDeleteOpen(false); setDeleteError(null); }} disabled={busy === 'delete'}>Batal</button>
          <button type="button" className="btn btn-danger" onClick={() => void confirmDelete()} disabled={busy !== null}>
            {busy === 'delete' ? <Spinner /> : <Trash2 />} Ya, Hapus Sesi
          </button>
        </>
      }
    >
      {deleteError ? <div className="mb-3"><Alert tone="error">{deleteError}</Alert></div> : null}
      <p className="small mb-0">
        Sesi akan dihapus permanen.
        {detail && detail.backups.length > 0 ? ` ${detail.backups.length} sesi backup di dalamnya ikut dihapus.` : ''}
        {' '}Order yang terhubung ke sesi ini akan dilepas dan masuk antrean tinjauan. Tindakan ini tercatat di log audit.
      </p>
    </Modal>
    </>
  );
}
