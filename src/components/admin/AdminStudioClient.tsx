'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  Clock3,
  ListFilter,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  UserRound,
} from '@/components/shared/icons';
import { api, errorMessage } from '@/lib/api-client';
import { usePolling, useServerNow } from '@/components/shared/hooks';
import { useAdminPeriod } from '@/components/admin/admin-period';
import { Alert, Spinner } from '@/components/shared/ui';
import { AddMissedSessionModal, type MissedPrefill } from '@/components/admin/AddMissedSessionModal';
import { SessionDetailDrawer, type AdminSettings } from '@/components/admin/SessionDetailDrawer';
import { StudioSlotBoard } from '@/components/admin/StudioSlotBoard';
import { formatRupiah } from '@/lib/money';
import { fmtDuration, fmtWibDateTime, fmtWibTime, wibParts } from '@/lib/time';

type MonitoringStudio = {
  id: string;
  name: string;
  openMinute: number;
  closeMinute: number;
  perSessionMinutes: number;
  state: 'available' | 'live' | 'backed_up' | 'closed';
  activeMain: {
    id: number;
    hostId: string;
    hostName: string;
    type: 'per_session' | 'fulltime';
    slotStartMinute: number | null;
    actualStartMs: number;
    targetEndMs: number | null;
    activeBackup: { id: number; hostId: string; hostName: string; actualStartMs: number } | null;
  } | null;
  today: { sessionsDone: number; gmv: number; orders: number; tmsOrders: number; tmsGmv: number; unlinkedCount: number; unlinkedGmv: number };
  coverEligible: boolean;
  coverReason: string | null;
};

type MonitoringData = { serverNow: number; studios: MonitoringStudio[] };

type SessionListRow = {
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
  effectiveMs: number;
  backupMs: number;
  grossMs: number;
  activePerformerName: string;
  orderCount: number;
  orderGmv: number;
  backups: Array<{ id: number; hostName: string; status: string; overlapMs: number }>;
};

type ReviewsData = {
  serverNow: number;
  unlinkedGroups: Array<{
    id: string;
    cause: string;
    severity: 'decision' | 'temporary';
    studioId: string | null;
    studioName: string;
    fromMs: number;
    toMs: number;
    count: number;
    gmv: number;
    message: string;
    suggestedSessionId: number | null;
    suggestedSessionHostName: string | null;
    suggestedSessionStartMs: number | null;
  }>;
  awaitingViewers: Array<{ id: number; studioName: string; hostName: string; actualStartMs: number; actualEndMs: number | null }>;
  overdue: Array<{ session: { id: number; studioName: string; hostName: string; type: string; actualStartMs: number }; dueMs: number | null; overdueMs: number }>;
  manualConflicts: Array<{ orderId: string; skuId: string; gmv: number; orderTimeMs: number; sessionId: number; hostName: string; studioId: string }>;
  decisionCount: number;
  pendingCount: number;
};

const TABS = [
  { id: 'monitoring', label: 'Monitoring' },
  { id: 'history', label: 'Riwayat Sesi' },
  { id: 'review', label: 'Perlu Ditinjau' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const STATE_LABEL: Record<string, string> = { available: 'Tersedia', live: 'Sedang live', backed_up: 'Sedang dibackup', closed: 'Tutup' };
const STATE_BADGE: Record<string, string> = {
  available: 'badge bg-success-subtle text-success',
  live: 'badge bg-primary-subtle text-primary',
  backed_up: 'badge bg-warning-subtle text-warning',
  closed: 'badge bg-secondary-subtle text-secondary',
};
const STATUS_BADGE: Record<string, string> = {
  done: 'badge bg-success-subtle text-success',
  running: 'badge bg-primary-subtle text-primary',
  awaiting_viewers: 'badge bg-warning-subtle text-warning',
};
const STATUS_LABEL: Record<string, string> = { done: 'Selesai', running: 'Berjalan', awaiting_viewers: 'Menunggu viewers' };

function elapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

export function AdminStudioClient() {
  const { month, monthLabel, setMonth } = useAdminPeriod();
  const [tab, setTab] = useState<TabId>('monitoring');
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [meId, setMeId] = useState<string | null>(null);
  const [dateFilter, setDateFilter] = useState('');
  const [studioFilter, setStudioFilter] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  useEffect(() => { setHistoryPage(1); }, [month, dateFilter, studioFilter]);
  const [boardDateChoice, setBoardDateChoice] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [missedOpen, setMissedOpen] = useState(false);
  const [missedPrefill, setMissedPrefill] = useState<MissedPrefill | null>(null);
  const [missedFromBoard, setMissedFromBoard] = useState(false);

  useEffect(() => {
    setDateFilter('');
  }, [month]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('tab');
    if (t === 'monitoring' || t === 'history' || t === 'review') setTab(t);
    const s = Number(params.get('session'));
    if (Number.isInteger(s) && s > 0) setSessionId(s);
    void api<AdminSettings>('/api/settings').then(setSettings).catch(() => undefined);
    void api<{ user: { id: string } | null }>('/api/auth/me').then((d) => setMeId(d.user?.id ?? null)).catch(() => undefined);
  }, []);

  function changeTab(next: TabId) {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === 'monitoring') url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  }

  function openSession(id: number) {
    setSessionId(id);
    const url = new URL(window.location.href);
    url.searchParams.set('session', String(id));
    window.history.replaceState(null, '', url);
  }

  const closeSession = useCallback(() => {
    setSessionId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('session');
    window.history.replaceState(null, '', url);
  }, []);

  const monitoring = usePolling<MonitoringData>('/api/admin/studios', tab === 'monitoring' ? 5000 : 0);
  const reviews = usePolling<ReviewsData>('/api/admin/reviews', tab === 'review' ? 5000 : 0);
  const historyUrl = useMemo(() => {
    const q = new URLSearchParams();
    q.set('month', month);
    q.set('page', String(historyPage));
    if (dateFilter) q.set('date', dateFilter);
    if (studioFilter) q.set('studioId', studioFilter);
    return `/api/admin/sessions?${q.toString()}`;
  }, [month, dateFilter, studioFilter, historyPage]);
  const history = usePolling<{ serverNow: number; sessions: SessionListRow[]; total: number; page: number; pages: number }>(historyUrl, 0);
  const now = useServerNow(monitoring.data?.serverNow);
  const todayDate = wibParts(now).dateStr;
  const boardDate = boardDateChoice || todayDate;
  const boardSessions = usePolling<{ serverNow: number; date: string; sessions: SessionListRow[] }>(
    `/api/admin/sessions?date=${boardDate}`,
    tab === 'monitoring' ? 5000 : 0,
  );
  const boardRows = boardSessions.data?.date === boardDate ? boardSessions.data.sessions : [];
  const liveRows = boardDate === todayDate
    ? (monitoring.data?.studios ?? []).flatMap((studio) => {
        const active = studio.activeMain;
        if (!active || boardRows.some((row) => row.id === active.id)) return [];
        return [{
          id: active.id,
          studioId: studio.id,
          hostName: active.hostName,
          type: active.type,
          slotStartMinute: active.slotStartMinute,
          actualStartMs: active.actualStartMs,
          actualEndMs: null,
          status: 'running' as const,
          backups: active.activeBackup ? [{ hostName: active.activeBackup.hostName }] : [],
        }];
      })
    : [];

  const refreshAll = useCallback(() => {
    void monitoring.reload();
    void reviews.reload();
    void history.reload();
    void boardSessions.reload();
  }, [monitoring, reviews, history, boardSessions]);

  function openBoardHistory() {
    setMonth(boardDate.slice(0, 7));
    setDateFilter(boardDate);
    changeTab('history');
  }

  async function backupStart(parentSessionId: number) {
    setActionError(null);
    setNotice(null);
    setBusy(`start-${parentSessionId}`);
    try {
      await api('/api/backup', { method: 'POST', body: JSON.stringify({ action: 'start', sessionId: parentSessionId }) });
      setNotice('Backup dimulai.');
      await monitoring.reload();
      void reviews.reload();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function backupStop(backupId: number) {
    setActionError(null);
    setNotice(null);
    setBusy(`stop-${backupId}`);
    try {
      await api('/api/backup', { method: 'POST', body: JSON.stringify({ action: 'stop', backupId }) });
      setNotice('Backup selesai.');
      await monitoring.reload();
      void reviews.reload();
      void history.reload();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function openMissed(prefill: MissedPrefill | null) {
    setMissedPrefill(prefill);
    setMissedOpen(true);
  }

  const decisionGroups = (reviews.data?.unlinkedGroups ?? []).filter((g) => g.severity === 'decision');
  const temporaryGroups = (reviews.data?.unlinkedGroups ?? []).filter((g) => g.severity === 'temporary');

  return (
    <div>
      <div className="app-page-header">
        <div>
          <h1 className="app-page-title">Live Studio</h1>
          <p className="mb-0 small text-muted">Monitoring real-time · Riwayat: <span className="fw-semibold text-body">{monthLabel}</span></p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" onClick={() => openMissed(null)}>
            <CalendarPlus /> Tambah Sesi Terlewat
          </button>
          <button type="button" className="btn btn-light" onClick={refreshAll}>
            <RefreshCw /> Muat ulang
          </button>
        </div>
      </div>

      <ul className="nav nav-tabs mb-4" role="tablist" aria-label="Bagian Live Studio">
        {TABS.map((t) => (
          <li key={t.id} className="nav-item" role="presentation">
            <button type="button" role="tab" aria-selected={tab === t.id} onClick={() => changeTab(t.id)} className={`nav-link ${tab === t.id ? 'active' : ''}`}>
              {t.label}
              {t.id === 'review' && reviews.data?.decisionCount ? <span className="badge bg-danger-subtle text-danger ms-2">{reviews.data.decisionCount}</span> : null}
            </button>
          </li>
        ))}
      </ul>

      {notice ? <div className="mb-3"><Alert tone="ok">{notice}</Alert></div> : null}
      {actionError ? <div className="mb-3"><Alert tone="error">{actionError}</Alert></div> : null}

      {tab === 'monitoring' ? (
        monitoring.loading && !monitoring.data ? (
          <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat status studio…</div>
        ) : monitoring.error && !monitoring.data ? (
          <Alert tone="error">{monitoring.error}</Alert>
        ) : monitoring.data ? (
          <div className="d-grid gap-3">
            <p className="small text-muted d-flex align-items-center gap-2 mb-0">
              <span className="badge bg-primary-subtle text-primary">Live</span> Diperbarui tiap 5 detik
            </p>
            <div className="row g-3">
              {monitoring.data.studios.map((s) => (
                <section key={s.id} className="col-xl-6" aria-label={`Studio ${s.name}`}>
                  <div className="card h-100">
                    <div className="card-body pb-0">
                      <div className="d-flex align-items-start justify-content-between gap-3">
                        <div>
                          <h2 className="h5 fw-bold mb-1">{s.name}</h2>
                          <p className="num small text-muted mb-0">
                            {String(Math.floor(s.openMinute / 60)).padStart(2, '0')}.{String(s.openMinute % 60).padStart(2, '0')}–{String(Math.floor(s.closeMinute / 60)).padStart(2, '0')}.{String(s.closeMinute % 60).padStart(2, '0')} WIB
                          </p>
                        </div>
                        <span className={STATE_BADGE[s.state]}>{STATE_LABEL[s.state]}</span>
                      </div>
                    </div>

                    {s.activeMain ? (
                      <div className="border-top border-bottom bg-body-tertiary px-3 py-3 mt-3">
                        <div className="d-flex align-items-start justify-content-between gap-3">
                          <div>
                            <p className="fw-bold d-flex align-items-center gap-1 mb-1"><UserRound /> {s.activeMain.hostName}</p>
                            <p className="small text-muted mb-0">
                              {s.activeMain.type === 'per_session' ? 'Per Sesi' : 'Fulltime'} · mulai <span className="num">{fmtWibTime(s.activeMain.actualStartMs, true)}</span>
                              {s.activeMain.targetEndMs ? <> · target <span className="num">{fmtWibTime(s.activeMain.targetEndMs)}</span></> : null}
                            </p>
                          </div>
                          <div className="text-end">
                            <p className="num fw-semibold mb-0" style={{ fontSize: 22 }}>{elapsed(now - s.activeMain.actualStartMs)}</p>
                            <p className="small text-muted mb-0">durasi berjalan</p>
                          </div>
                        </div>
                        {s.activeMain.activeBackup ? (
                          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 rounded border border-warning bg-warning-subtle px-3 py-2 mt-3 small text-warning">
                            <span className="d-flex align-items-center gap-1 fw-semibold">
                              <ShieldAlert /> Backup aktif: <strong>{s.activeMain.activeBackup.hostName}</strong> sejak <span className="num">{fmtWibTime(s.activeMain.activeBackup.actualStartMs, true)}</span>
                            </span>
                            {meId && s.activeMain.activeBackup.hostId === meId ? (
                              <button type="button" onClick={() => backupStop(s.activeMain!.activeBackup!.id)} disabled={busy !== null} className="btn btn-light btn-sm">
                                {busy === `stop-${s.activeMain.activeBackup.id}` ? <Spinner /> : <Square />}
                                Hentikan Backup
                              </button>
                            ) : (
                              <span className="small">Akhiri lewat detail sesi.</span>
                            )}
                          </div>
                        ) : null}
                        <div className="d-flex flex-wrap align-items-center gap-2 mt-3">
                          {s.coverEligible ? (
                            <button type="button" onClick={() => backupStart(s.activeMain!.id)} disabled={busy !== null} className="btn btn-primary">
                              {busy === `start-${s.activeMain.id}` ? <Spinner /> : <Play />}
                              Mulai Backup
                            </button>
                          ) : null}
                          <button type="button" onClick={() => openSession(s.activeMain!.id)} className="btn btn-light">
                            Buka Detail <ArrowRight />
                          </button>
                          {!s.coverEligible && !s.activeMain.activeBackup && s.coverReason ? <span className="small text-muted">{s.coverReason}</span> : null}
                        </div>
                      </div>
                    ) : (
                      <div className="border-top border-bottom bg-body-tertiary px-3 py-4 mt-3 small text-muted">
                        {s.state === 'closed' ? 'Di luar jam operasional.' : 'Studio bebas.'}
                      </div>
                    )}

                    <div className="row g-0">
                      <div className="col-3 p-3 border-end">
                        <p className="small text-muted mb-1">GMV aktual hari ini</p>
                        <p className="num fw-semibold mb-1">{formatRupiah(s.today.gmv)}</p>
                        {s.today.tmsOrders > 0 ? <p className="num small text-warning mb-0">TMS {formatRupiah(s.today.tmsGmv)}</p> : null}
                      </div>
                      <div className="col-3 p-3 border-end"><p className="small text-muted mb-1">Pesanan</p><p className="num fw-semibold mb-0">{s.today.orders}</p></div>
                      <div className="col-3 p-3 border-end"><p className="small text-muted mb-1">Sesi selesai</p><p className="num fw-semibold mb-0">{s.today.sessionsDone}</p></div>
                      <div className="col-3 p-3"><p className="small text-muted mb-1">Belum terhubung</p><p className="num fw-semibold mb-0">{s.today.unlinkedCount}</p></div>
                    </div>
                  </div>
                </section>
              ))}
            </div>
            <StudioSlotBoard
              studios={monitoring.data.studios}
              sessions={[...boardRows, ...liveRows]}
              date={boardDate}
              todayDate={todayDate}
              now={now}
              loading={boardSessions.loading || boardSessions.data?.date !== boardDate}
              error={boardSessions.error}
              onDateChange={(date) => setBoardDateChoice(date === todayDate ? '' : date)}
              onOpenSession={openSession}
              onOpenHistory={openBoardHistory}
              onAddMissingSlot={(studioId, startMs, endMs) => { setMissedFromBoard(true); openMissed({ studioId, startMs, endMs }); }}
            />
          </div>
        ) : null
      ) : null}

      {tab === 'history' ? (
        <div className="d-grid gap-3">
          <div className="card">
            <div className="card-body">
              <div className="d-flex flex-wrap align-items-baseline justify-content-between gap-2 mb-3">
                <div>
                  <h2 className="h6 fw-bold mb-1">Saring riwayat sesi</h2>
                  <p className="small text-muted mb-0">Pilih tanggal atau studio. Hasil diperbarui otomatis.</p>
                </div>
                {(dateFilter || studioFilter) ? (
                  <button type="button" className="btn btn-link btn-sm p-0" onClick={() => { setDateFilter(''); setStudioFilter(''); }}>Hapus filter</button>
                ) : null}
              </div>
              <div className="row g-3">
                <div className="col-sm-6 col-lg-4">
                  <label htmlFor="hist-date" className="form-label">Tanggal bisnis</label>
                  <input
                    id="hist-date"
                    type="date"
                    className="form-control num"
                    value={dateFilter}
                    min={`${month}-01`}
                    max={`${month}-${new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()}`}
                    onChange={(e) => setDateFilter(e.target.value)}
                  />
                </div>
                <div className="col-sm-6 col-lg-4">
                  <label htmlFor="hist-studio" className="form-label">Studio</label>
                  <select id="hist-studio" className="form-select" value={studioFilter} onChange={(e) => setStudioFilter(e.target.value)}>
                    <option value="">Semua studio</option>
                    {(settings?.studios ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {history.loading && !history.data ? (
            <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat riwayat sesi…</div>
          ) : history.error ? (
            <Alert tone="error">{history.error}</Alert>
          ) : history.data && history.data.sessions.length === 0 ? (
            <div className="card"><div className="card-body py-5 text-center small text-muted">Tidak ada sesi pada periode {monthLabel}.</div></div>
          ) : history.data ? (
            <div className="card overflow-hidden">
              <div className="card-header d-flex flex-wrap align-items-center justify-content-between gap-2">
                <span className="small fw-semibold">{history.data.total} sesi · halaman {history.data.page} dari {history.data.pages}</span>
                <div className="d-flex gap-2">
                  <button type="button" className="btn btn-light btn-sm" disabled={historyPage <= 1 || history.loading} onClick={() => setHistoryPage((p) => p - 1)}>Sebelumnya</button>
                  <button type="button" className="btn btn-light btn-sm" disabled={historyPage >= history.data.pages || history.loading} onClick={() => setHistoryPage((p) => p + 1)}>Berikutnya</button>
                </div>
              </div>
              <div className="table-responsive-wrap">
                <table className="table table-hover align-middle mb-0">
                  <thead>
                    <tr className="small text-muted">
                      <th>Mulai – selesai</th>
                      <th>Studio</th>
                      <th>Pelaksana</th>
                      <th>Tipe</th>
                      <th className="text-end">Efektif</th>
                      <th className="text-end">Backup</th>
                      <th className="text-end">Viewers</th>
                      <th className="text-end">Pesanan</th>
                      <th className="text-end">GMV</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {history.data.sessions.map((s) => (
                      <tr key={s.id}>
                        <td className="text-nowrap">
                          <span className="num small">{fmtWibDateTime(s.actualStartMs)}</span>
                          <span className="d-block small text-muted">s.d. <span className="num">{s.actualEndMs ? fmtWibTime(s.actualEndMs, true) : 'berjalan'}</span></span>
                        </td>
                        <td className="fw-medium">{s.studioName}</td>
                        <td>
                          {s.hostName}
                          {s.backups.length > 0 ? <span className="d-block small text-muted">backup: {s.backups.map((b) => b.hostName).join(', ')}</span> : null}
                        </td>
                        <td className="text-nowrap">{s.type === 'per_session' ? 'Per Sesi' : 'Fulltime'}</td>
                        <td className="num text-end text-nowrap">{fmtDuration(s.effectiveMs)}</td>
                        <td className="num text-end text-nowrap">{s.backupMs > 0 ? fmtDuration(s.backupMs) : '—'}</td>
                        <td className="num text-end">{s.viewers ?? '—'}</td>
                        <td className="num text-end">{s.orderCount}</td>
                        <td className="num text-end text-nowrap">{formatRupiah(s.orderGmv)}</td>
                        <td>
                          <div className="d-flex flex-wrap gap-1">
                            <span className={STATUS_BADGE[s.status]}>{STATUS_LABEL[s.status]}</span>
                            {s.status === 'done' ? <span className={`badge ${s.verified ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`}>{s.verified ? 'Terverifikasi' : 'Belum verifikasi'}</span> : null}
                          </div>
                        </td>
                        <td className="text-end">
                          <button type="button" onClick={() => openSession(s.id)} className="btn btn-light btn-sm">Detail</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'review' ? (
        reviews.loading && !reviews.data ? (
          <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat antrean tinjauan…</div>
        ) : reviews.error && !reviews.data ? (
          <Alert tone="error">{reviews.error}</Alert>
        ) : reviews.data ? (
          <div className="d-grid gap-4">
            <div className="row g-3">
              <div className="col-sm-4">
                <div className="card"><div className="card-body"><p className="small fw-semibold text-muted mb-2">Keputusan admin</p><p className="num fw-bold mb-0" style={{ fontSize: 24 }}>{reviews.data.decisionCount}</p></div></div>
              </div>
              <div className="col-sm-4">
                <div className="card"><div className="card-body"><p className="small fw-semibold text-muted mb-2">Menunggu host selesai</p><p className="num fw-bold mb-0" style={{ fontSize: 24 }}>{reviews.data.pendingCount}</p></div></div>
              </div>
              <div className="col-sm-4">
                <div className="card"><div className="card-body d-flex align-items-center justify-content-between gap-2">
                  <div><p className="small fw-semibold text-muted mb-1">Diperbarui</p><p className="num fw-semibold mb-0">{fmtWibTime(reviews.data.serverNow, true)} WIB</p></div>
                  <button type="button" className="btn btn-light btn-sm" onClick={() => void reviews.reload()} disabled={reviews.refreshing}>
                    <RefreshCw /> Muat ulang
                  </button>
                </div></div>
              </div>
            </div>

            <section className="card overflow-hidden">
              <div className="card-header d-flex align-items-center gap-2">
                <AlertTriangle className="text-danger" />
                <h2 className="h6 fw-bold mb-0">Perlu keputusan admin</h2>
              </div>
              {decisionGroups.length === 0 && reviews.data.manualConflicts.length === 0 ? (
                <p className="px-4 py-5 mb-0 text-center small text-muted">Tidak ada konflik.</p>
              ) : (
                <div className="list-group list-group-flush">
                  {decisionGroups.map((g) => (
                    <div key={g.id} className="list-group-item d-flex flex-wrap align-items-start justify-content-between gap-3 py-3">
                      <div style={{ minWidth: 0, maxWidth: 760 }}>
                        <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                          <span className="badge bg-danger-subtle text-danger">{g.cause === 'AMBIGUOUS' ? 'Ambigu' : 'Belum terhubung'}</span>
                          <span className="small text-muted">{g.count} pesanan · {formatRupiah(g.gmv)}</span>
                        </div>
                        <p className="small mb-0">{g.message}</p>
                      </div>
                      <div className="d-flex flex-wrap gap-2">
                        {g.suggestedSessionId ? (
                          <button type="button" onClick={() => openSession(g.suggestedSessionId!)} className="btn btn-primary btn-sm">Buka Detail Sesi <ArrowRight /></button>
                        ) : null}
                        <button type="button" onClick={() => openMissed({ studioId: g.studioId ?? undefined, startMs: g.fromMs, endMs: g.toMs })} className="btn btn-light btn-sm">
                          <CalendarPlus /> Tambah Sesi Terlewat
                        </button>
                      </div>
                    </div>
                  ))}
                  {reviews.data.manualConflicts.map((m) => (
                    <div key={`${m.orderId}-${m.skuId}`} className="list-group-item d-flex flex-wrap align-items-start justify-content-between gap-3 py-3">
                      <div>
                        <span className="badge bg-warning-subtle text-warning mb-1">Konflik manual</span>
                        <p className="small mb-0">
                          Pesanan {formatRupiah(m.gmv)} pada <span className="num">{fmtWibTime(m.orderTimeMs, true)}</span> ditetapkan manual ke sesi #{m.sessionId} ({m.hostName}), tetapi waktunya berada di luar rentang atau studio sesi.
                        </p>
                      </div>
                      <button type="button" onClick={() => openSession(m.sessionId)} className="btn btn-light btn-sm">Buka Detail Sesi</button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {reviews.data.overdue.length > 0 ? (
              <section className="card overflow-hidden">
                <div className="card-header d-flex align-items-center gap-2">
                  <Clock3 className="text-warning" />
                  <h2 className="h6 fw-bold mb-0">Sesi melewati target atau jam tutup</h2>
                </div>
                <div className="list-group list-group-flush">
                  {reviews.data.overdue.map((o) => (
                    <div key={o.session.id} className="list-group-item d-flex flex-wrap align-items-center justify-content-between gap-3 py-3">
                      <p className="small mb-0">
                        <span className="fw-semibold">{o.session.hostName}</span> · {o.session.studioName} · mulai <span className="num">{fmtWibTime(o.session.actualStartMs, true)}</span> · lewat{' '}
                        <span className="num fw-semibold text-warning">{fmtDuration(o.overdueMs)}</span> dari {o.session.type === 'per_session' ? 'target' : 'jam tutup'}. Sesi tetap bisa dihentikan.
                      </p>
                      <button type="button" onClick={() => openSession(o.session.id)} className="btn btn-light btn-sm">Buka Detail</button>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {reviews.data.awaitingViewers.length > 0 ? (
              <section className="card overflow-hidden">
                <div className="card-header d-flex align-items-center gap-2">
                  <CheckCircle2 className="text-warning" />
                  <h2 className="h6 fw-bold mb-0">Menunggu viewers</h2>
                </div>
                <div className="list-group list-group-flush">
                  {reviews.data.awaitingViewers.map((a) => (
                    <div key={a.id} className="list-group-item d-flex flex-wrap align-items-center justify-content-between gap-3 py-3">
                      <p className="small mb-0">
                        <span className="fw-semibold">{a.hostName}</span> · {a.studioName} · selesai <span className="num">{a.actualEndMs ? fmtWibTime(a.actualEndMs, true) : '—'}</span>. Host belum mengisi viewers.
                      </p>
                      <button type="button" onClick={() => openSession(a.id)} className="btn btn-light btn-sm">Buka Detail</button>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {temporaryGroups.length > 0 ? (
              <section className="card overflow-hidden">
                <div className="card-header">
                  <h2 className="h6 fw-bold mb-1">Sementara — menunggu sesi selesai</h2>
                  <p className="small text-muted mb-0">Terhubung otomatis setelah host mengisi viewers.</p>
                </div>
                <div className="list-group list-group-flush">
                  {temporaryGroups.map((g) => (
                    <div key={g.id} className="list-group-item d-flex flex-wrap align-items-center justify-content-between gap-3 py-3">
                      <p className="small mb-0">{g.message}</p>
                      {g.suggestedSessionId ? <button type="button" onClick={() => openSession(g.suggestedSessionId!)} className="btn btn-light btn-sm">Buka Detail</button> : null}
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {reviews.data.decisionCount === 0 && reviews.data.pendingCount === 0 ? (
              <div className="card"><div className="card-body py-5 text-center">
                <CheckCircle2 className="text-success mb-2" style={{ fontSize: 32 }} />
                <p className="small text-muted mb-0">Antrean tinjauan bersih.</p>
              </div></div>
            ) : null}
          </div>
        ) : null
      ) : null}

      <div className="d-flex align-items-center gap-2 small text-muted mt-3">
        <ListFilter />
        <span>Pesanan belum terhubung tidak dibagi otomatis. <Link href="/admin/pesanan" className="fw-semibold">Buka daftar pesanan</Link></span>
      </div>

      <SessionDetailDrawer sessionId={sessionId} onClose={closeSession} onChanged={refreshAll} onDeleted={(message) => setNotice(message)} settings={settings} />
      <AddMissedSessionModal
        open={missedOpen}
        onClose={() => setMissedOpen(false)}
        settings={settings}
        prefill={missedPrefill}
        onCreated={(id) => {
          setMissedOpen(false);
          setNotice('Sesi terlewat tersimpan.');
          refreshAll();
          openSession(id);
          if (!missedFromBoard) changeTab('history');
          setMissedFromBoard(false);
        }}
      />
    </div>
  );
}
