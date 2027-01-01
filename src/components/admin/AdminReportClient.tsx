'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Lock, Printer, RefreshCw, ShieldCheck, Unlock, XCircle } from '@/components/shared/icons';
import { usePolling } from '@/components/shared/hooks';
import { useAdminPeriod } from '@/components/admin/admin-period';
import { Alert, Modal, Spinner } from '@/components/shared/ui';
import { api, errorMessage } from '@/lib/api-client';
import { formatNumber, formatRupiah } from '@/lib/money';
import { fmtWibDate, fmtWibDateTime, fmtWibTime, wibToEpoch } from '@/lib/time';

type HostRow = {
  hostId: string;
  hostName: string;
  initials: string;
  role: string;
  sessionsDone: number;
  perSessionSessions: number;
  fulltimeSessions: number;
  mainMs: number;
  backupMs: number;
  totalMs: number;
  viewers: number;
  closing: number;
  gmv: number;
  gmvPerHour: number | null;
  grossGmv: number;
  cancellations: number;
  tmsGmv: number;
  targetGmv: number | null;
  achievementPct: number | null;
};
type StudioRow = {
  studioId: string;
  studioName: string;
  sessions: number;
  sessionsDone: number;
  durMs: number;
  viewers: number;
  closing: number;
  gmv: number;
  gmvPerHour: number | null;
  peakHour: number | null;
  bestHostId: string | null;
  bestHostName: string | null;
};
type DailyRow = {
  date: string;
  activeHosts: number;
  sessions: number;
  durationMs: number;
  viewers: number;
  closing: number;
  gmv: number;
  hosts: Array<{ hostId: string; hostName: string; mainMs: number; backupMs: number; totalMs: number; sessions: number; viewers: number; closing: number; gmv: number }>;
};
type ReportView = {
  month: string;
  studioId: string | null;
  hostId: string | null;
  generatedAt: number;
  indicators: { totalGmv: number; totalClosing: number; durationMs: number; gmvPerHour: number | null };
  final: { status: 'draft' | 'final'; finalizedAt: number | null; finalizedBy: string | null; reopenedAt: number | null; reopenReason: string | null };
  completeness: { unlinkedOrders: number; unlinkedGmv: number; unverifiedSessions: number; openSessions: number; runningSessions: number; awaitingViewers: number };
  finalBlockers: string[];
  canFinalize: boolean;
  hosts: HostRow[];
  studios: StudioRow[];
  daily: DailyRow[];
  studioDaily: Array<{ date: string; studioId: string; studioName: string; gmv: number; closing: number }>;
  heatmap: Array<{ studioId: string; studioName: string; weekday: number; hour: number; gmv: number; closing: number }>;
  products: Array<{ productId: string; productName: string; shopName: string; closing: number; unitsSold: number; refund: number; gmv: number }>;
  shops: Array<{ shopName: string; products: number; closing: number; refund: number; gmv: number }>;
  hostProducts: Array<{ hostId: string; hostName: string; productId: string; productName: string; shopName: string; closing: number; unitsSold: number; refund: number; gmv: number }>;
};
type HostDetail = {
  month: string;
  host: { id: string; name: string; initials: string; role: string };
  target: { targetGmv: number | null; achievedGmv: number; achievementPct: number | null };
  metrics: {
    mainMs: number;
    backupMs: number;
    totalMs: number;
    viewers: number;
    closing: number;
    gmvValid: number;
    gmvGross: number;
    cancellations: number;
    gmvPerHour: number | null;
    closingPerHour: number | null;
    perSessionSessions: number;
    fulltimeSessions: number;
  };
  daily: Array<{ date: string; gmv: number; closing: number }>;
  sessions: Array<{ id: number; studioName: string; type: 'per_session' | 'fulltime' | 'backup'; businessDate: string; startMs: number; endMs: number | null; status: string; viewers: number | null; effectiveMs: number; backupMs: number; ownGmv: number; ownClosing: number }>;
  orders: Array<{ orderId: string; skuId: string; productName: string; shopName: string; orderTimeMs: number; gmv: number; statusRaw: string; sessionId: number | null }>;
};
type SettingsLite = { studios: Array<{ id: string; name: string }>; users: Array<{ id: string; name: string; role: string }> };

const TABS = [
  { id: 'ringkasan', label: 'Ringkasan' },
  { id: 'host', label: 'Performa Host' },
  { id: 'studio', label: 'Performa Studio' },
  { id: 'produk', label: 'Produk & Toko' },
  { id: 'produk-host', label: 'Produk per Host' },
  { id: 'harian', label: 'Rekap Harian' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const pad = (n: number) => String(n).padStart(2, '0');

function dur(ms: number): string {
  const totalMin = Math.floor(Math.max(0, ms) / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return `${h}j ${pad(m)}m`;
}

function durLong(ms: number): string {
  const totalMin = Math.floor(Math.max(0, ms) / 60000);
  return `${Math.floor(totalMin / 60)}j ${pad(totalMin % 60)}m`;
}

function dateLabel(dateYmd: string): string {
  return fmtWibDate(wibToEpoch(dateYmd, 0), { weekday: true, year: true });
}

function rateRp(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return formatRupiah(Math.round(value));
}

export function AdminReportClient() {
  const { month, setMonth, monthLabel } = useAdminPeriod();
  const [studioId, setStudioId] = useState('all');
  const [hostId, setHostId] = useState('all');
  const [tab, setTab] = useState<TabId>('ringkasan');
  const [productView, setProductView] = useState<'product' | 'shop'>('product');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drawerHostId, setDrawerHostId] = useState<string | null>(null);
  const [dailyDate, setDailyDate] = useState<string | null>(null);
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('tab');
    if (TABS.some((x) => x.id === t)) setTab(t as TabId);
  }, []);

  useEffect(() => {
    setNotice(null);
    setError(null);
    setFinalizeOpen(false);
    setReopenOpen(false);
    setDailyDate(null);
  }, [month, studioId, hostId]);

  function changeTab(next: TabId) {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  }

  const settings = usePolling<SettingsLite>('/api/settings', 0);
  const url = useMemo(
    () => `/api/reports?month=${encodeURIComponent(month)}&studioId=${encodeURIComponent(studioId)}&hostId=${encodeURIComponent(hostId)}`,
    [month, studioId, hostId],
  );
  const { data: view, error: fetchError, loading, reload, refreshing } = usePolling<ReportView>(url, 0);

  async function verifyAll() {
    setError(null);
    setNotice(null);
    setBusy('verify');
    try {
      const res = await api<{ verifiedCount: number; skipped: Array<{ id: number; reason: string }> }>('/api/reports/verify', {
        method: 'POST',
        body: JSON.stringify({ month }),
      });
      setNotice(
        res.verifiedCount > 0
          ? `${res.verifiedCount} sesi diverifikasi.${res.skipped.length > 0 ? ` ${res.skipped.length} dilewati.` : ''}`
          : res.skipped.length > 0
            ? `0 sesi baru. ${res.skipped.length} dilewati.`
            : 'Semua sesi sudah terverifikasi.',
      );
      await reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function doFinalize() {
    setModalError(null);
    setBusy('finalize');
    try {
      await api('/api/reports/finalize', { method: 'POST', body: JSON.stringify({ action: 'finalize', month }) });
      setFinalizeOpen(false);
      setNotice(`Bulan ${month} disahkan.`);
      await reload();
    } catch (err) {
      setModalError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function doReopen(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    if (!reopenReason.trim()) {
      setModalError('Alasan wajib diisi.');
      return;
    }
    setBusy('reopen');
    try {
      await api('/api/reports/finalize', { method: 'POST', body: JSON.stringify({ action: 'reopen', month, reason: reopenReason.trim() }) });
      setReopenOpen(false);
      setReopenReason('');
      setNotice(`Bulan ${month} dibuka kembali.`);
      await reload();
    } catch (err) {
      setModalError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const isFinal = view?.final.status === 'final';
  const finalizedByName = view?.final.finalizedBy ? settings.data?.users.find((u) => u.id === view.final.finalizedBy)?.name ?? view.final.finalizedBy : null;
  const exportHref = `/api/reports/export?month=${encodeURIComponent(month)}&studioId=${encodeURIComponent(studioId)}&hostId=${encodeURIComponent(hostId)}`;
  const dailyModalRow = dailyDate && view ? view.daily.find((d) => d.date === dailyDate) ?? null : null;
  const activeDays = view ? view.daily.filter((d) => d.sessions > 0 || d.durationMs > 0 || d.gmv > 0 || d.closing > 0) : [];
  const tabPrint = TABS.find((t) => t.id === tab)?.label ?? 'Ringkasan';
  const printTitle = tab === 'ringkasan' ? 'Ringkasan Laporan' : `Laporan ${tabPrint}`;
  const studioPrint = studioId === 'all' ? 'Semua Studio' : settings.data?.studios.find((s) => s.id === studioId)?.name ?? studioId;
  const hostPrint = hostId === 'all' ? 'Semua Host' : settings.data?.users.find((u) => u.id === hostId)?.name ?? hostId;

  return (
    <div>
      <div className="print-only print-report-header">
        <div className="print-report-top">
          <div>
            <div className="print-report-brand">HOSTLIVE</div>
            <div className="print-report-company">Operasional Studio Live</div>
          </div>
          <div className="print-report-right">{monthLabel}</div>
        </div>
        <h1 className="print-report-title">{printTitle}</h1>
        <p className="print-report-meta">Periode {monthLabel} · Studio: {studioPrint} · Host: {hostPrint} · Status: {isFinal ? 'Final' : 'Draf'}</p>
      </div>
      <div className="app-page-header print-hidden">
        <div>
          <h1 className="app-page-title">Laporan</h1>
          <p className="mb-0 small text-muted">Pantau hasil penjualan dan evaluasi performa live streaming.</p>
        </div>
        <div className="d-flex flex-wrap align-items-center gap-2 print-hidden">
          {isFinal ? <span className="badge bg-success-subtle text-success"><Lock className="me-1" /> Final</span> : <span className="badge bg-secondary-subtle text-secondary">Draf</span>}
          <a href={exportHref} className="btn btn-light" download><FileSpreadsheet /> Export Excel</a>
          <button type="button" className="btn btn-light" onClick={() => window.print()}><Printer /> Cetak PDF</button>
          {isFinal ? (
            <button type="button" className="btn btn-light" onClick={() => { setReopenReason(''); setModalError(null); setReopenOpen(true); }}><Unlock /> Buka Kembali</button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => { setModalError(null); setFinalizeOpen(true); }}><Lock /> Finalisasi Bulan</button>
          )}
        </div>
      </div>

      <div className="card mb-4 print-hidden">
        <div className="card-body row g-3 align-items-end">
          <div className="col-sm-6 col-lg-3">
            <label htmlFor="rep-month" className="form-label">Periode tanggal</label>
            <input id="rep-month" type="month" className="form-control num" value={month} onChange={(e) => { if (e.target.value) setMonth(e.target.value); }} />
          </div>
          <div className="col-sm-6 col-lg-3">
            <label htmlFor="rep-studio" className="form-label">Studio</label>
            <select id="rep-studio" className="form-select" value={studioId} onChange={(e) => setStudioId(e.target.value)}>
              <option value="all">Semua studio</option>
              {(settings.data?.studios ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="col-sm-6 col-lg-3">
            <label htmlFor="rep-host" className="form-label">Host</label>
            <select id="rep-host" className="form-select" value={hostId} onChange={(e) => setHostId(e.target.value)}>
              <option value="all">Semua host</option>
              {(settings.data?.users ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}{u.role === 'admin' ? ' (admin)' : ''}</option>)}
            </select>
          </div>
          <div className="col-sm-6 col-lg-3 d-flex flex-wrap gap-2 justify-content-sm-end">
            {studioId !== 'all' || hostId !== 'all' ? (
              <button type="button" className="btn btn-light" onClick={() => { setStudioId('all'); setHostId('all'); }}>Reset filter</button>
            ) : null}
            <button type="button" className="btn btn-light" onClick={() => void reload()} disabled={refreshing}>
              <RefreshCw /> {refreshing ? 'Memuat…' : 'Muat ulang'}
            </button>
          </div>
        </div>
      </div>

      {notice ? <div className="mb-3"><Alert tone="ok">{notice}</Alert></div> : null}
      {error || fetchError ? <div className="mb-3"><Alert tone="error">{error ?? fetchError}</Alert></div> : null}

      {loading && !view ? (
        <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat laporan…</div>
      ) : view ? (
        <>
          <div className="card mb-3 print-hidden">
            <div className="card-body d-flex flex-wrap align-items-center gap-3 small">
              <span className="fw-semibold text-body">Kelengkapan data · {monthLabel}</span>
              <CheckItem ok={view.completeness.unlinkedOrders === 0} label="Pesanan belum terhubung" count={view.completeness.unlinkedOrders} />
              <CheckItem ok={view.completeness.unverifiedSessions === 0} label="Sesi belum diverifikasi" count={view.completeness.unverifiedSessions} />
              <CheckItem ok={view.completeness.openSessions === 0} label="Sesi belum selesai" count={view.completeness.openSessions} />
              {view.completeness.unverifiedSessions > 0 && !isFinal ? (
                <button type="button" className="btn btn-light btn-sm ms-auto" onClick={verifyAll} disabled={busy !== null}>
                  {busy === 'verify' ? <Spinner /> : <ShieldCheck />} Verifikasi yang valid
                </button>
              ) : null}
              {isFinal ? <span className="ms-auto small text-muted">Final {view.final.finalizedAt ? fmtWibDateTime(view.final.finalizedAt) : ''} oleh {finalizedByName ?? 'admin'}</span> : null}
            </div>
          </div>

          <ul className="nav nav-tabs mb-4 print-hidden" role="tablist" aria-label="Bagian laporan">
            {TABS.map((t) => (
              <li key={t.id} className="nav-item" role="presentation">
                <button type="button" role="tab" aria-selected={tab === t.id} onClick={() => changeTab(t.id)} className={`nav-link ${tab === t.id ? 'active' : ''}`}>{t.label}</button>
              </li>
            ))}
          </ul>

          <div role="tabpanel">
            {tab === 'ringkasan' ? <RingkasanTab view={view} monthLabel={monthLabel} onOpenHost={setDrawerHostId} />
              : tab === 'host' ? <PerformaHostTab view={view} onOpenHost={setDrawerHostId} />
              : tab === 'studio' ? <PerformaStudioTab view={view} />
              : tab === 'produk' ? <ProdukTokoTab view={view} mode={productView} onMode={setProductView} />
              : tab === 'produk-host' ? <ProdukPerHostTab view={view} />
              : <RekapHarianTab days={activeDays} onPick={setDailyDate} />}
          </div>
        </>
      ) : null}

      <HostDetailDrawer hostId={drawerHostId} month={month} studioId={studioId} onClose={() => setDrawerHostId(null)} />

      <Modal
        open={dailyDate !== null && dailyModalRow !== null}
        onClose={() => setDailyDate(null)}
        title={dailyDate ? `Rekap ${dateLabel(dailyDate)}` : 'Rekap harian'}
        description={dailyModalRow ? `${dailyModalRow.activeHosts} host aktif · ${dailyModalRow.sessions} sesi · ${durLong(dailyModalRow.durationMs)}` : undefined}
        size="lg"
      >
        {dailyModalRow ? (
          dailyModalRow.hosts.length === 0 ? (
            <p className="text-center small text-muted py-4 mb-0">Tidak ada aktivitas host pada tanggal ini.</p>
          ) : (
            <div className="table-responsive-wrap">
              <table className="table table-sm table-hover align-middle mb-0" style={{ minWidth: 680 }}>
                <thead><tr className="small text-muted"><th>Host</th><th className="text-end">Sesi</th><th className="text-end">Utama</th><th className="text-end">Backup</th><th className="text-end">Viewers</th><th className="text-end">Closing</th><th className="text-end">GMV</th></tr></thead>
                <tbody>
                  {dailyModalRow.hosts.map((h) => (
                    <tr key={h.hostId}>
                      <td className="fw-medium">{h.hostName}</td>
                      <td className="num text-end">{h.sessions}</td>
                      <td className="num text-end">{dur(h.mainMs)}</td>
                      <td className="num text-end">{dur(h.backupMs)}</td>
                      <td className="num text-end">{formatNumber(h.viewers)}</td>
                      <td className="num text-end">{formatNumber(h.closing)}</td>
                      <td className="num text-end fw-medium text-nowrap">{formatRupiah(h.gmv)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </Modal>

      <Modal
        open={finalizeOpen}
        onClose={() => (busy ? undefined : setFinalizeOpen(false))}
        title={`Finalisasi laporan ${month}`}
        description="Setelah disahkan, perubahan pada bulan ini diblokir sampai dibuka kembali."
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-light" onClick={() => setFinalizeOpen(false)} disabled={busy !== null}>Batal</button>
            <button type="button" className="btn btn-primary" onClick={doFinalize} disabled={busy !== null || !view?.canFinalize}>
              {busy === 'finalize' ? <Spinner /> : <CheckCircle2 />} Sahkan Laporan
            </button>
          </>
        }
      >
        {modalError ? <div className="mb-3"><Alert tone="error">{modalError}</Alert></div> : null}
        {view?.canFinalize ? (
          <p className="small text-muted mb-0">Semua syarat terpenuhi. Snapshot akan disimpan.</p>
        ) : (
          <ul className="small mb-0 ps-3">{(view?.finalBlockers ?? []).map((b) => <li key={b}>{b}</li>)}</ul>
        )}
      </Modal>

      <Modal
        open={reopenOpen}
        onClose={() => (busy ? undefined : setReopenOpen(false))}
        title={`Buka kembali ${month}`}
        description="Bulan kembali menjadi draf."
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-light" onClick={() => setReopenOpen(false)} disabled={busy !== null}>Batal</button>
            <button type="submit" form="reopen-form" className="btn btn-danger" disabled={busy !== null}><XCircle /> Buka Kembali</button>
          </>
        }
      >
        <form id="reopen-form" onSubmit={doReopen}>
          {modalError ? <div className="mb-3"><Alert tone="error">{modalError}</Alert></div> : null}
          <label htmlFor="reopen-reason" className="form-label">Alasan membuka kembali</label>
          <textarea id="reopen-reason" rows={3} className="form-control" value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
        </form>
      </Modal>
    </div>
  );
}

function CheckItem({ ok, label, count }: { ok: boolean; label: string; count: number }) {
  return (
    <span className={`d-inline-flex align-items-center gap-1 ${ok ? 'text-success' : 'text-warning'}`}>
      {ok ? <CheckCircle2 /> : <AlertTriangle />}
      <span>{label}: <span className="num fw-semibold">{count}</span></span>
    </span>
  );
}

function TargetBadge({ target, pct }: { target: number | null; pct: number | null }) {
  if (target === null) return <span className="text-muted">—</span>;
  if (pct === null) return <span className="badge bg-secondary-subtle text-secondary">0%</span>;
  const cls = pct >= 100 ? 'bg-success-subtle text-success' : pct >= 80 ? 'bg-warning-subtle text-warning' : 'bg-danger-subtle text-danger';
  return <span className={`badge ${cls}`} title={`Target ${formatRupiah(target)}`}>{pct}%</span>;
}

function RingkasanTab({ view, monthLabel, onOpenHost }: { view: ReportView; monthLabel: string; onOpenHost: (id: string) => void }) {
  const studioNames = view.studios.map((s) => s.studioName);
  return (
    <div className="d-grid gap-4">
      <div className="row g-3">
        <div className="col-sm-6 col-xl-3"><IndicatorCard label="Total GMV" value={formatRupiah(view.indicators.totalGmv)} /></div>
        <div className="col-sm-6 col-xl-3"><IndicatorCard label="Total Closing" value={formatNumber(view.indicators.totalClosing)} /></div>
        <div className="col-sm-6 col-xl-3"><IndicatorCard label="Durasi Live" value={durLong(view.indicators.durationMs)} /></div>
        <div className="col-sm-6 col-xl-3"><IndicatorCard label="GMV / Jam" value={rateRp(view.indicators.gmvPerHour)} /></div>
      </div>

      <div className="row g-3">
        <section className="col-xl-6">
          <div className="card h-100 print-avoid-break">
            <div className="card-header"><h2 className="h6 fw-bold mb-1">Grafik GMV harian</h2><p className="small text-muted mb-0">{monthLabel}</p></div>
            <div className="card-body"><DailyGmvChart daily={view.daily} /></div>
          </div>
        </section>
        <section className="col-xl-6">
          <div className="card h-100 print-avoid-break">
            <div className="card-header"><h2 className="h6 fw-bold mb-1">Perbandingan studio</h2><p className="small text-muted mb-0">GMV harian per studio</p></div>
            <div className="card-body"><StudioCompareChart daily={view.daily} studioDaily={view.studioDaily} studios={studioNames} /></div>
          </div>
        </section>
      </div>

      <section className="card overflow-hidden">
        <div className="card-header"><h2 className="h6 fw-bold mb-0">Ringkasan performa host</h2></div>
        {view.hosts.length === 0 ? (
          <p className="px-4 py-5 mb-0 text-center small text-muted">Belum ada data host.</p>
        ) : (
          <div className="table-responsive-wrap">
            <table className="table table-hover align-middle mb-0" style={{ minWidth: 680 }}>
              <thead><tr className="small text-muted"><th>Host</th><th className="text-end">Sesi</th><th className="text-end">Durasi</th><th className="text-end">Closing</th><th className="text-end">GMV</th><th className="text-end">Target</th></tr></thead>
              <tbody>
                {view.hosts.map((h) => (
                  <tr key={h.hostId}>
                    <td><HostButton host={h} onClick={onOpenHost} /></td>
                    <td className="num text-end">{formatNumber(h.sessionsDone)}</td>
                    <td className="num text-end">{dur(h.totalMs)}</td>
                    <td className="num text-end">{formatNumber(h.closing)}</td>
                    <td className="num text-end fw-medium text-nowrap">{formatRupiah(h.gmv)}</td>
                    <td className="text-end"><TargetBadge target={h.targetGmv} pct={h.achievementPct} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function IndicatorCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="card h-100 print-avoid-break">
      <div className="card-body">
        <p className="small fw-medium text-muted mb-1">{label}</p>
        <p className="num fw-bold mb-0" style={{ fontSize: 24 }}>{value}</p>
      </div>
    </div>
  );
}

function HostButton({ host, onClick }: { host: { hostId: string; hostName: string; initials: string; role: string }; onClick: (id: string) => void }) {
  return (
    <button type="button" onClick={() => onClick(host.hostId)} className="btn btn-link p-0 text-decoration-none d-inline-flex align-items-center gap-2 text-start">
      <span className="avatar avatar-sm"><span className="avatar-title rounded-circle bg-primary-subtle text-primary fw-bold">{host.initials}</span></span>
      <span>
        <span className="d-block fw-semibold text-body">{host.hostName}</span>
        <span className="d-block small text-muted">{host.role === 'admin' ? 'Admin' : 'Host'}</span>
      </span>
    </button>
  );
}

function PerformaHostTab({ view, onOpenHost }: { view: ReportView; onOpenHost: (id: string) => void }) {
  return (
    <section className="card overflow-hidden">
      <div className="card-header">
        <h2 className="h6 fw-bold mb-1">Performa host</h2>
        <p className="small text-muted mb-0 print-hidden">Klik nama host untuk membuka detail.</p>
      </div>
      {view.hosts.length === 0 ? (
        <p className="px-4 py-5 mb-0 text-center small text-muted">Belum ada data host.</p>
      ) : (
        <div className="table-responsive-wrap">
          <table className="table table-hover align-middle mb-0" style={{ minWidth: 920 }}>
            <thead><tr className="small text-muted"><th>Host</th><th className="text-end">Utama</th><th className="text-end">Backup</th><th className="text-end">Total Durasi</th><th className="text-end">Viewers</th><th className="text-end">Closing</th><th className="text-end">GMV</th><th className="text-end">GMV / Jam</th></tr></thead>
            <tbody>
              {view.hosts.map((h) => (
                <tr key={h.hostId}>
                  <td><HostButton host={h} onClick={onOpenHost} /></td>
                  <td className="num text-end">{dur(h.mainMs)}</td>
                  <td className="num text-end">{dur(h.backupMs)}</td>
                  <td className="num text-end fw-medium">{dur(h.totalMs)}</td>
                  <td className="num text-end">{formatNumber(h.viewers)}</td>
                  <td className="num text-end">{formatNumber(h.closing)}</td>
                  <td className="num text-end fw-medium text-nowrap">{formatRupiah(h.gmv)}</td>
                  <td className="num text-end text-nowrap">{rateRp(h.gmvPerHour)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PerformaStudioTab({ view }: { view: ReportView }) {
  const [heatStudio, setHeatStudio] = useState<string>('all');
  const studios = view.studios;
  const hourRange = Array.from({ length: 24 }, (_, i) => i);
  const weekdays = [1, 2, 3, 4, 5, 6, 0];
  const dayLabels: Record<number, string> = { 1: 'Sen', 2: 'Sel', 3: 'Rab', 4: 'Kam', 5: 'Jum', 6: 'Sab', 0: 'Min' };
  const heatStudios = heatStudio === 'all' ? studios : studios.filter((s) => s.studioId === heatStudio);
  const peakLabel = (h: number | null) => (h === null ? '—' : `${pad(h)}.00–${pad((h + 1) % 24)}.00`);

  return (
    <div className="d-grid gap-4">
      <section className="card overflow-hidden">
        <div className="card-header"><h2 className="h6 fw-bold mb-0">Performa studio</h2></div>
        <div className="table-responsive-wrap">
          <table className="table align-middle mb-0" style={{ minWidth: 560 }}>
            <thead><tr className="small text-muted"><th>Indikator</th>{studios.map((s) => <th key={s.studioId} className="text-end">{s.studioName}</th>)}</tr></thead>
            <tbody>
              <tr><td className="fw-medium">Total durasi</td>{studios.map((s) => <td key={s.studioId} className="num text-end">{durLong(s.durMs)}</td>)}</tr>
              <tr><td className="fw-medium">Total closing</td>{studios.map((s) => <td key={s.studioId} className="num text-end">{formatNumber(s.closing)}</td>)}</tr>
              <tr><td className="fw-medium">Total GMV</td>{studios.map((s) => <td key={s.studioId} className="num text-end fw-medium text-nowrap">{formatRupiah(s.gmv)}</td>)}</tr>
              <tr><td className="fw-medium">GMV per jam</td>{studios.map((s) => <td key={s.studioId} className="num text-end text-nowrap">{rateRp(s.gmvPerHour)}</td>)}</tr>
              <tr><td className="fw-medium">Jam paling produktif</td>{studios.map((s) => <td key={s.studioId} className="num text-end">{peakLabel(s.peakHour)}</td>)}</tr>
              <tr><td className="fw-medium">Host terbaik berdasarkan GMV</td>{studios.map((s) => <td key={s.studioId} className="text-end">{s.bestHostName ?? '—'}</td>)}</tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="card-header d-flex flex-wrap align-items-center justify-content-between gap-2">
          <div><h2 className="h6 fw-bold mb-1">Heatmap jam produktif</h2><p className="small text-muted mb-0">GMV per hari dan jam (WIB)</p></div>
          {studios.length > 1 ? (
            <div className="btn-group btn-group-sm print-hidden" role="group" aria-label="Pilih studio heatmap">
              <button type="button" className={`btn ${heatStudio === 'all' ? 'btn-primary' : 'btn-light'}`} onClick={() => setHeatStudio('all')}>Semua</button>
              {studios.map((s) => <button key={s.studioId} type="button" className={`btn ${heatStudio === s.studioId ? 'btn-primary' : 'btn-light'}`} onClick={() => setHeatStudio(s.studioId)}>{s.studioName}</button>)}
            </div>
          ) : null}
        </div>
        <div className="card-body d-grid gap-4">
          {heatStudios.length === 0 ? (
            <p className="text-center small text-muted mb-0">Belum ada data.</p>
          ) : heatStudios.map((st) => {
            const cells = new Map<string, { gmv: number; closing: number }>();
            let max = 0;
            for (const c of view.heatmap) {
              if (c.studioId !== st.studioId) continue;
              cells.set(`${c.weekday}|${c.hour}`, { gmv: c.gmv, closing: c.closing });
              if (c.gmv > max) max = c.gmv;
            }
            return (
              <div key={st.studioId}>
                <p className="small fw-semibold mb-2">{st.studioName}</p>
                <div className="table-responsive-wrap">
                  <div
                    role="img"
                    aria-label={`Heatmap GMV ${st.studioName} per hari dan jam`}
                    className="d-grid gap-1"
                    style={{ gridTemplateColumns: '34px repeat(24, minmax(16px, 1fr))', minWidth: 500 }}
                  >
                    <span />
                    {hourRange.map((h) => <span key={h} className="num text-center text-muted" style={{ fontSize: 10 }}>{h % 2 === 0 ? pad(h) : ''}</span>)}
                    {weekdays.map((wd) => (
                      <div key={wd} className="contents">
                        <span className="d-flex align-items-center fw-medium text-muted" style={{ fontSize: 11 }}>{dayLabels[wd]}</span>
                        {hourRange.map((h) => {
                          const cell = cells.get(`${wd}|${h}`);
                          const ratio = cell && max > 0 ? cell.gmv / max : 0;
                          return (
                            <span
                              key={h}
                              title={cell ? `${dayLabels[wd]} ${pad(h)}.00 · ${formatRupiah(cell.gmv)} · ${cell.closing} closing` : `${dayLabels[wd]} ${pad(h)}.00 · 0`}
                              className="rounded"
                              style={{ height: 18, backgroundColor: cell ? `rgba(var(--lk-primary-rgb), ${0.12 + ratio * 0.88})` : 'var(--lk-gray-200)' }}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
          <div className="d-flex align-items-center gap-2 small text-muted">
            <span>Rendah</span>
            <span className="rounded" style={{ width: 96, height: 8, background: 'linear-gradient(to right, rgba(var(--lk-primary-rgb),0.12), rgb(var(--lk-primary-rgb)))' }} />
            <span>Tinggi</span>
          </div>
        </div>
      </section>
    </div>
  );
}

function ProdukTokoTab({ view, mode, onMode }: { view: ReportView; mode: 'product' | 'shop'; onMode: (m: 'product' | 'shop') => void }) {
  return (
    <section className="card overflow-hidden">
      <div className="card-header d-flex flex-wrap align-items-center justify-content-between gap-2">
        <h2 className="h6 fw-bold mb-0">{mode === 'product' ? 'Berdasarkan produk' : 'Berdasarkan toko'}</h2>
        <div className="btn-group btn-group-sm print-hidden" role="group" aria-label="Pilihan tampilan produk dan toko">
          <button type="button" className={`btn ${mode === 'product' ? 'btn-primary' : 'btn-light'}`} onClick={() => onMode('product')}>Berdasarkan Produk</button>
          <button type="button" className={`btn ${mode === 'shop' ? 'btn-primary' : 'btn-light'}`} onClick={() => onMode('shop')}>Berdasarkan Toko</button>
        </div>
      </div>
      {mode === 'product' ? (
        view.products.length === 0 ? <p className="px-4 py-5 mb-0 text-center small text-muted">Belum ada data produk.</p> : (
          <div className="table-responsive-wrap">
            <table className="table table-hover align-middle mb-0" style={{ minWidth: 720 }}>
              <thead><tr className="small text-muted"><th>Nama Produk</th><th>Toko</th><th className="text-end">Terjual</th><th className="text-end">Refund</th><th className="text-end">Closing</th><th className="text-end">GMV</th></tr></thead>
              <tbody>
                {view.products.map((p) => (
                  <tr key={`${p.productId}-${p.shopName}`}>
                    <td style={{ maxWidth: 360 }}><span className="d-inline-block" title={p.productName}>{p.productName}</span></td>
                    <td className="small text-muted">{p.shopName}</td>
                    <td className="num text-end">{formatNumber(p.unitsSold)}</td>
                    <td className="num text-end">{formatNumber(p.refund)}</td>
                    <td className="num text-end">{formatNumber(p.closing)}</td>
                    <td className="num text-end fw-medium text-nowrap">{formatRupiah(p.gmv)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : view.shops.length === 0 ? <p className="px-4 py-5 mb-0 text-center small text-muted">Belum ada data toko.</p> : (
        <div className="table-responsive-wrap">
          <table className="table table-hover align-middle mb-0" style={{ minWidth: 560 }}>
            <thead><tr className="small text-muted"><th>Nama Toko</th><th className="text-end">Produk</th><th className="text-end">Closing</th><th className="text-end">Refund</th><th className="text-end">GMV</th></tr></thead>
            <tbody>
              {view.shops.map((s) => (
                <tr key={s.shopName}>
                  <td className="fw-medium">{s.shopName}</td>
                  <td className="num text-end">{formatNumber(s.products)}</td>
                  <td className="num text-end">{formatNumber(s.closing)}</td>
                  <td className="num text-end">{formatNumber(s.refund)}</td>
                  <td className="num text-end fw-medium text-nowrap">{formatRupiah(s.gmv)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ProdukPerHostTab({ view }: { view: ReportView }) {
  const [pickedHost, setPickedHost] = useState<string | null>(null);
  const [showAllFor, setShowAllFor] = useState<string | null>(null);

  const groups = new Map<string, { hostId: string; hostName: string; initials: string; rows: ReportView['hostProducts']; closing: number; unitsSold: number; refund: number; gmv: number }>();
  for (const row of view.hostProducts) {
    const host = view.hosts.find((h) => h.hostId === row.hostId);
    const g = groups.get(row.hostId) ?? { hostId: row.hostId, hostName: row.hostName, initials: host?.initials ?? row.hostName.slice(0, 2).toUpperCase(), rows: [], closing: 0, unitsSold: 0, refund: 0, gmv: 0 };
    g.rows.push(row);
    g.closing += row.closing;
    g.unitsSold += row.unitsSold;
    g.refund += row.refund;
    g.gmv += row.gmv;
    groups.set(row.hostId, g);
  }
  const list = [...groups.values()].sort((a, b) => b.gmv - a.gmv || a.hostName.localeCompare(b.hostName));
  if (list.length === 0) {
    return <section className="card"><div className="card-body py-5 text-center small text-muted">Belum ada produk terjual per host pada periode ini.</div></section>;
  }

  const selected = list.find((g) => g.hostId === pickedHost) ?? list[0];
  const LIMIT = 10;
  const showAll = showAllFor === selected.hostId;
  const visibleRows = showAll ? selected.rows : selected.rows.slice(0, LIMIT);

  return (
    <section className="card overflow-hidden">
      <div className="card-header">
        <h2 className="h6 fw-bold mb-1">Produk per Host</h2>
        <p className="small text-muted mb-0 print-hidden">Pilih host untuk melihat produk yang terjual.</p>
      </div>
      <div className="d-flex flex-wrap gap-2 border-bottom bg-body-tertiary px-3 py-2 print-hidden" role="group" aria-label="Pilih host">
        {list.map((g) => (
          <button key={g.hostId} type="button" aria-pressed={g.hostId === selected.hostId} onClick={() => setPickedHost(g.hostId)} className={`btn btn-sm ${g.hostId === selected.hostId ? 'btn-primary' : 'btn-light'}`}>
            {g.hostName} <span className="badge bg-body-tertiary text-muted ms-1">{g.rows.length}</span>
          </button>
        ))}
      </div>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 border-bottom px-3 py-3">
        <div className="d-flex align-items-center gap-2">
          <span className="avatar avatar-sm"><span className="avatar-title rounded-circle bg-primary-subtle text-primary fw-bold">{selected.initials}</span></span>
          <div><h3 className="h6 fw-bold mb-1">{selected.hostName}</h3><p className="small text-muted mb-0">{selected.rows.length} produk</p></div>
        </div>
        <div className="d-flex flex-wrap gap-3 small">
          <span className="text-muted">Closing <span className="num fw-semibold text-body">{formatNumber(selected.closing)}</span></span>
          <span className="text-muted">Terjual <span className="num fw-semibold text-body">{formatNumber(selected.unitsSold)}</span></span>
          <span className="text-muted">Refund <span className="num fw-semibold text-body">{formatNumber(selected.refund)}</span></span>
          <span className="text-muted">GMV <span className="num fw-bold text-body">{formatRupiah(selected.gmv)}</span></span>
        </div>
      </div>
      <div className="table-responsive-wrap">
        <table className="table table-hover align-middle mb-0" style={{ minWidth: 720 }}>
          <thead><tr className="small text-muted"><th>Produk</th><th>Toko</th><th className="text-end">Terjual</th><th className="text-end">Refund</th><th className="text-end">Closing</th><th className="text-end">GMV</th></tr></thead>
          <tbody>
            {visibleRows.map((p) => (
              <tr key={`${p.productId}-${p.shopName}`}>
                <td style={{ maxWidth: 380 }}><span className="d-inline-block" title={p.productName}>{p.productName}</span></td>
                <td className="small text-muted">{p.shopName}</td>
                <td className="num text-end">{formatNumber(p.unitsSold)}</td>
                <td className="num text-end">{formatNumber(p.refund)}</td>
                <td className="num text-end">{formatNumber(p.closing)}</td>
                <td className="num text-end fw-medium text-nowrap">{formatRupiah(p.gmv)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selected.rows.length > LIMIT ? (
        <div className="d-flex justify-content-center border-top px-3 py-3 print-hidden">
          <button type="button" className="btn btn-light btn-sm" onClick={() => setShowAllFor(showAll ? null : selected.hostId)}>
            {showAll ? `Tampilkan ${LIMIT} teratas` : `Tampilkan semua (${selected.rows.length} produk)`}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function RekapHarianTab({ days, onPick }: { days: DailyRow[]; onPick: (date: string) => void }) {
  return (
    <section className="card overflow-hidden">
      <div className="card-header">
        <h2 className="h6 fw-bold mb-1">Rekap harian</h2>
        <p className="small text-muted mb-0 print-hidden">Klik tanggal untuk melihat rincian seluruh host.</p>
      </div>
      {days.length === 0 ? (
        <p className="px-4 py-5 mb-0 text-center small text-muted">Belum ada aktivitas pada periode ini.</p>
      ) : (
        <div className="table-responsive-wrap">
          <table className="table table-hover align-middle mb-0" style={{ minWidth: 760 }}>
            <thead><tr className="small text-muted"><th>Tanggal</th><th className="text-end">Host Aktif</th><th className="text-end">Sesi</th><th className="text-end">Durasi</th><th className="text-end">Viewers</th><th className="text-end">Closing</th><th className="text-end">GMV</th></tr></thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date}>
                  <td><button type="button" className="btn btn-link p-0 fw-medium" onClick={() => onPick(d.date)}>{dateLabel(d.date)}</button></td>
                  <td className="num text-end">{formatNumber(d.activeHosts)}</td>
                  <td className="num text-end">{formatNumber(d.sessions)}</td>
                  <td className="num text-end">{durLong(d.durationMs)}</td>
                  <td className="num text-end">{formatNumber(d.viewers)}</td>
                  <td className="num text-end">{formatNumber(d.closing)}</td>
                  <td className="num text-end fw-medium text-nowrap">{formatRupiah(d.gmv)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function DailyGmvChart({ daily }: { daily: DailyRow[] }) {
  const max = Math.max(1, ...daily.map((d) => d.gmv));
  const W = 600;
  const H = 180;
  const left = 44;
  const bottom = 24;
  const chartW = W - left - 8;
  const chartH = H - bottom - 10;
  const n = Math.max(1, daily.length);
  const step = chartW / n;
  const barW = Math.max(2, Math.min(18, step * 0.62));
  const hasData = daily.some((d) => d.gmv > 0);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-100" style={{ height: 180 }} role="img" aria-label="Grafik GMV harian">
        {[0, 0.5, 1].map((t) => {
          const y = 10 + chartH * (1 - t);
          return (
            <g key={t}>
              <line x1={left} x2={W - 6} y1={y} y2={y} stroke="var(--lk-border-color)" strokeWidth="1" />
              <text x={left - 5} y={y + 3} textAnchor="end" fontSize="9" fill="var(--lk-body-color)">{t === 0 ? '0' : formatRupiah(Math.round(max * t)).replace('Rp', '')}</text>
            </g>
          );
        })}
        {daily.map((d, i) => {
          const h = (d.gmv / max) * chartH;
          const x = left + i * step + (step - barW) / 2;
          const y = 10 + chartH - h;
          return (
            <g key={d.date}>
              <rect x={x} y={y} width={barW} height={Math.max(0, h)} fill={d.gmv > 0 ? 'var(--lk-primary)' : 'transparent'} rx="1">
                <title>{`${dateLabel(d.date)} · GMV ${formatRupiah(d.gmv)} · ${d.closing} closing`}</title>
              </rect>
              {(i === 0 || i === n - 1 || (n > 8 && i === Math.floor(n / 2))) && (
                <text x={x + barW / 2} y={H - 6} textAnchor="middle" fontSize="9" fill="var(--lk-body-color)">{d.date.slice(8, 10)}</text>
              )}
            </g>
          );
        })}
      </svg>
      {!hasData ? <p className="text-center small text-muted mb-0">Belum ada GMV pada periode ini.</p> : null}
    </div>
  );
}

function StudioCompareChart({ daily, studioDaily, studios }: { daily: DailyRow[]; studioDaily: ReportView['studioDaily']; studios: string[] }) {
  const colors = ['var(--lk-primary)', 'var(--lk-success)', 'var(--lk-warning)', 'var(--lk-danger)'];
  const W = 600;
  const H = 180;
  const left = 44;
  const bottom = 24;
  const chartW = W - left - 8;
  const chartH = H - bottom - 10;
  const n = Math.max(1, daily.length);
  const max = Math.max(1, ...studioDaily.map((s) => s.gmv));
  const xOf = (i: number) => left + (n === 1 ? chartW / 2 : (i / (n - 1)) * chartW);
  const yOf = (v: number) => 10 + chartH - (v / max) * chartH;
  const series = studios.map((name, idx) => {
    const points = daily.map((d, i) => {
      const row = studioDaily.find((s) => s.date === d.date && s.studioName === name);
      return { x: xOf(i), y: yOf(row?.gmv ?? 0), gmv: row?.gmv ?? 0, date: d.date };
    });
    return { name, color: colors[idx % colors.length], points };
  });
  const hasData = studioDaily.some((s) => s.gmv > 0);
  return (
    <div>
      <div className="d-flex flex-wrap gap-3 small text-muted mb-2">
        {series.map((s) => <span key={s.name} className="d-inline-flex align-items-center gap-2"><span className="d-inline-block rounded" style={{ width: 10, height: 10, backgroundColor: s.color }} />{s.name}</span>)}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-100" style={{ height: 180 }} role="img" aria-label="Grafik perbandingan GMV studio">
        {[0, 0.5, 1].map((t) => {
          const y = 10 + chartH * (1 - t);
          return (
            <g key={t}>
              <line x1={left} x2={W - 6} y1={y} y2={y} stroke="var(--lk-border-color)" strokeWidth="1" />
              <text x={left - 5} y={y + 3} textAnchor="end" fontSize="9" fill="var(--lk-body-color)">{t === 0 ? '0' : formatRupiah(Math.round(max * t)).replace('Rp', '')}</text>
            </g>
          );
        })}
        {series.map((s) => (
          <g key={s.name}>
            <polyline fill="none" stroke={s.color} strokeWidth="1.8" points={s.points.map((p) => `${p.x},${p.y}`).join(' ')} />
            {s.points.map((p) => (
              <circle key={p.date} cx={p.x} cy={p.y} r="2.2" fill={s.color}>
                <title>{`${s.name} · ${dateLabel(p.date)} · ${formatRupiah(p.gmv)}`}</title>
              </circle>
            ))}
          </g>
        ))}
        {daily.map((d, i) => (i === 0 || i === n - 1 || (n > 8 && i === Math.floor(n / 2))) ? (
          <text key={d.date} x={xOf(i)} y={H - 6} textAnchor="middle" fontSize="9" fill="var(--lk-body-color)">{d.date.slice(8, 10)}</text>
        ) : null)}
      </svg>
      {!hasData ? <p className="text-center small text-muted mb-0">Belum ada GMV pada periode ini.</p> : null}
    </div>
  );
}

function HostDetailDrawer({ hostId, month, studioId, onClose }: { hostId: string | null; month: string; studioId: string; onClose: () => void }) {
  const [data, setData] = useState<HostDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!hostId) {
      setData(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    api<HostDetail>(`/api/reports/host?month=${encodeURIComponent(month)}&hostId=${encodeURIComponent(hostId)}&studioId=${encodeURIComponent(studioId)}`)
      .then((d) => { if (!cancelled) setData(d); })
      .catch((err) => { if (!cancelled) setError(errorMessage(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [hostId, month, studioId]);

  const m = data?.metrics;
  const pct = Math.min(100, Math.max(0, data?.target.achievementPct ?? 0));
  return (
    <Modal open={hostId !== null} onClose={onClose} title={data ? `Performa ${data.host.name}` : 'Detail host'} description={data ? `Target dan riwayat · ${data.month}` : undefined} side>
      {loading ? (
        <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat detail host…</div>
      ) : error ? (
        <Alert tone="error">{error}</Alert>
      ) : data && m ? (
        <div className="d-grid gap-3">
          <section className="card"><div className="card-body">
            <div className="d-flex align-items-center justify-content-between gap-2">
              <p className="small fw-semibold text-muted mb-0">Pencapaian target bulanan</p>
              {data.target.targetGmv === null ? null : <TargetBadge target={data.target.targetGmv} pct={data.target.achievementPct} />}
            </div>
            {data.target.targetGmv === null ? (
              <p className="small text-muted mt-2 mb-0">Target belum ditetapkan.</p>
            ) : (
              <>
                <p className="num fw-bold mt-2 mb-2" style={{ fontSize: 22 }}>{formatRupiah(data.target.achievedGmv)} <span className="fs-6 fw-normal text-muted">/ {formatRupiah(data.target.targetGmv)}</span></p>
                <div className="progress" role="img" aria-label={`Capaian target ${pct} persen`} style={{ height: 8 }}>
                  <div className="progress-bar bg-primary" role="progressbar" style={{ width: `${pct}%` }} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} />
                </div>
              </>
            )}
          </div></section>

          <section className="card"><div className="card-body">
            <h3 className="h6 fw-bold mb-3">Ringkasan</h3>
            <dl className="row g-3 small mb-0">
              <div className="col-6"><dt className="small fw-normal text-muted">Sesi reguler</dt><dd className="num fw-medium mb-0">{formatNumber(m.perSessionSessions)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">Sesi Fulltime</dt><dd className="num fw-medium mb-0">{formatNumber(m.fulltimeSessions)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">Total viewers</dt><dd className="num fw-medium mb-0">{formatNumber(m.viewers)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">Durasi utama</dt><dd className="num fw-medium mb-0">{dur(m.mainMs)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">Durasi backup</dt><dd className="num fw-medium mb-0">{dur(m.backupMs)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">Total durasi</dt><dd className="num fw-medium mb-0">{dur(m.totalMs)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">Closing</dt><dd className="num fw-medium mb-0">{formatNumber(m.closing)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">GMV valid</dt><dd className="num fw-medium mb-0">{formatRupiah(m.gmvValid)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">GMV bruto</dt><dd className="num fw-medium mb-0">{formatRupiah(m.gmvGross)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">Pembatalan (TMS)</dt><dd className="num fw-medium mb-0">{formatNumber(m.cancellations)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">Rata-rata GMV / jam</dt><dd className="num fw-medium mb-0">{rateRp(m.gmvPerHour)}</dd></div>
              <div className="col-6"><dt className="small fw-normal text-muted">Rata-rata closing / jam</dt><dd className="num fw-medium mb-0">{m.closingPerHour === null ? '—' : String(m.closingPerHour)}</dd></div>
            </dl>
          </div></section>

          <section className="card"><div className="card-body">
            <h3 className="h6 fw-bold mb-2">Grafik GMV harian</h3>
            <HostDailyChart daily={data.daily} />
          </div></section>

          <section className="card overflow-hidden">
            <h3 className="h6 fw-bold border-bottom px-3 py-3 mb-0">Riwayat sesi</h3>
            {data.sessions.length === 0 ? (
              <p className="px-3 py-4 mb-0 text-center small text-muted">Belum ada sesi.</p>
            ) : (
              <div className="table-responsive-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
                <table className="table table-sm table-hover align-middle mb-0" style={{ minWidth: 560 }}>
                  <thead className="sticky-top bg-body"><tr className="small text-muted"><th>Tanggal</th><th>Studio</th><th>Tipe</th><th>Jam</th><th className="text-end">Durasi</th><th className="text-end">Closing</th><th className="text-end">GMV</th></tr></thead>
                  <tbody>
                    {data.sessions.map((s) => (
                      <tr key={`${s.type}-${s.id}`}>
                        <td className="num small text-muted text-nowrap">{s.businessDate.slice(8, 10)}/{s.businessDate.slice(5, 7)}</td>
                        <td className="small">{s.studioName}</td>
                        <td className="small">{s.type === 'backup' ? 'Backup' : s.type === 'fulltime' ? 'Fulltime' : 'Per Sesi'}</td>
                        <td className="num small text-muted text-nowrap">{fmtWibTime(s.startMs)}–{s.endMs ? fmtWibTime(s.endMs) : '…'}</td>
                        <td className="num small text-end text-nowrap">{dur(s.type === 'backup' ? s.backupMs : s.effectiveMs)}</td>
                        <td className="num small text-end">{s.ownClosing}</td>
                        <td className="num small text-end text-nowrap">{formatRupiah(s.ownGmv)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card overflow-hidden">
            <h3 className="h6 fw-bold border-bottom px-3 py-3 mb-0">Riwayat pesanan</h3>
            {data.orders.length === 0 ? (
              <p className="px-3 py-4 mb-0 text-center small text-muted">Belum ada pesanan.</p>
            ) : (
              <div className="table-responsive-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
                <table className="table table-sm table-hover align-middle mb-0" style={{ minWidth: 520 }}>
                  <thead className="sticky-top bg-body"><tr className="small text-muted"><th>Waktu</th><th>Toko</th><th>Produk</th><th className="text-end">GMV</th></tr></thead>
                  <tbody>
                    {data.orders.map((o) => (
                      <tr key={`${o.orderId}-${o.skuId}`}>
                        <td className="num small text-muted text-nowrap">{fmtWibDateTime(o.orderTimeMs).replace(/\s\d{4}\s/, ' ')}</td>
                        <td className="small text-muted" style={{ maxWidth: 140 }}><span className="d-inline-block text-truncate w-100" title={o.shopName}>{o.shopName || '—'}</span></td>
                        <td className="small" style={{ maxWidth: 180 }}><span className="d-inline-block text-truncate w-100" title={o.productName}>{o.productName || '—'}</span></td>
                        <td className="num small text-end text-nowrap">{formatRupiah(o.gmv)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : null}
    </Modal>
  );
}

function HostDailyChart({ daily }: { daily: Array<{ date: string; gmv: number; closing: number }> }) {
  const max = Math.max(1, ...daily.map((d) => d.gmv));
  const active = daily.filter((d) => d.gmv > 0);
  if (active.length === 0) return <p className="text-center small text-muted py-3 mb-0">Belum ada GMV.</p>;
  return (
    <div className="d-flex align-items-end gap-1" style={{ height: 90 }} role="img" aria-label="Grafik GMV harian host">
      {daily.map((d) => (
        <div key={d.date} className="d-flex align-items-end flex-grow-1" style={{ height: '100%', minWidth: 3 }} title={`${dateLabel(d.date)} · ${formatRupiah(d.gmv)}`}>
          <div className="w-100 rounded-top bg-primary" style={{ height: `${Math.max(d.gmv > 0 ? 4 : 0, (d.gmv / max) * 100)}%` }} />
        </div>
      ))}
    </div>
  );
}
