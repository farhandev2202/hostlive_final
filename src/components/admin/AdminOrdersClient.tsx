'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  Link2,
  Search,
  Upload,
} from '@/components/shared/icons';
import { api, errorMessage } from '@/lib/api-client';
import { usePolling } from '@/components/shared/hooks';
import { useAdminPeriod } from '@/components/admin/admin-period';
import { Alert, Modal, Spinner } from '@/components/shared/ui';
import { formatRupiah } from '@/lib/money';
import { fmtWibDateTime, fmtWibTime, wibParts } from '@/lib/time';

type SettingsData = {
  users: Array<{ id: string; name: string; role: string; active: boolean; studios: string[] }>;
  studios: Array<{ id: string; name: string; active: boolean }>;
};

type ImportPreview = {
  filename: string;
  studioId: string;
  studioName: string;
  totalRows: number;
  columns: number;
  live: number;
  video: number;
  showcase: number;
  otherContent: number;
  byStatusClass: { paid: number; pending: number; review: number; tms: number };
  byStatusRaw: Record<string, number>;
  newCount: number;
  changedCount: number;
  unchangedCount: number;
  errorCount: number;
  warningCount: number;
  verifiedAffected: Array<{ id: number; hostName: string; startMs: number }>;
  requiresApproval: boolean;
  blocking: boolean;
  canCommit: boolean;
  issues: Array<{ rowNumber: number; code: string; severity: 'error' | 'warning'; message: string }>;
};

type OrderRow = {
  orderId: string;
  skuId: string;
  productName: string;
  shopName: string;
  contentType: string;
  statusRaw: string;
  statusClass: 'paid' | 'pending' | 'review' | 'tms';
  gmv: number;
  totalIncome: number | null;
  orderTimeMs: number;
  settlementTimeMs: number | null;
  studioId: string | null;
  studioName: string | null;
  sessionId: number | null;
  actualHostId: string | null;
  actualHostName: string | null;
  attributionMethod: string | null;
  attributionReason: string | null;
};

type OrdersPayload = { orders: OrderRow[]; total: number; page: number; pageSize: number; pages: number };

type ImportHistoryRow = {
  id: number;
  filename: string;
  studioId: string | null;
  studioName: string | null;
  totalRows: number;
  newCount: number;
  changedCount: number;
  unchangedCount: number;
  issueCount: number;
  warningCount: number;
  status: 'committed' | 'noop' | 'failed';
  createdByName: string | null;
  createdAt: number;
};

const STATUS_LABEL: Record<string, string> = { paid: 'Sudah dibayar', pending: 'Dalam proses', review: 'Tinjauan', tms: 'Tidak memenuhi syarat' };
const STATUS_BADGE: Record<string, string> = {
  paid: 'badge bg-success-subtle text-success',
  pending: 'badge bg-primary-subtle text-primary',
  review: 'badge bg-warning-subtle text-warning',
  tms: 'badge bg-secondary-subtle text-secondary',
};

export function AdminOrdersClient() {
  const { month, monthLabel } = useAdminPeriod();
  const settingsPoll = usePolling<SettingsData>('/api/settings', 0);
  const settings = settingsPoll.data;

  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [studioId, setStudioId] = useState('');
  const [contentType, setContentType] = useState('');
  const [statusClass, setStatusClass] = useState('');
  const [attributed, setAttributed] = useState(() => {
    if (typeof window === 'undefined') return '';
    const v = new URLSearchParams(window.location.search).get('attributed');
    return v === 'no' || v === 'yes' || v === 'manual' ? v : '';
  });
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [month]);

  const ordersUrl = useMemo(() => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (studioId) p.set('studioId', studioId);
    if (contentType) p.set('contentType', contentType);
    if (statusClass) p.set('statusClass', statusClass);
    if (attributed) p.set('attributed', attributed);
    p.set('month', month);
    p.set('page', String(page));
    return `/api/orders?${p.toString()}`;
  }, [q, studioId, contentType, statusClass, attributed, month, page]);

  const orders = usePolling<OrdersPayload>(ordersUrl, 0);
  const imports = usePolling<{ imports: ImportHistoryRow[] }>(`/api/imports?month=${encodeURIComponent(month)}`, 0);

  const [importOpen, setImportOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [importStudio, setImportStudio] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [approve, setApprove] = useState(false);
  const [importBusy, setImportBusy] = useState<'preview' | 'commit' | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{ batchId: number; noop: boolean; summary: ImportPreview } | null>(null);

  const [assignOrder, setAssignOrder] = useState<OrderRow | null>(null);
  const [assignNotice, setAssignNotice] = useState<string | null>(null);

  function openImport() {
    setFile(null);
    setImportStudio('');
    setPreview(null);
    setApprove(false);
    setImportError(null);
    setImportResult(null);
    setImportBusy(null);
    setImportOpen(true);
  }

  async function runPreview() {
    setImportError(null);
    if (!file) {
      setImportError('Pilih file .xlsx terlebih dahulu.');
      return;
    }
    if (!importStudio) {
      setImportError('Pilih studio sumber file. File TikTok tidak memuat kolom studio.');
      return;
    }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('studioId', importStudio);
    setImportBusy('preview');
    try {
      const data = await api<ImportPreview>('/api/imports/preview', { method: 'POST', body: fd });
      setPreview(data);
      setApprove(false);
    } catch (err) {
      setImportError(errorMessage(err));
      setPreview(null);
    } finally {
      setImportBusy(null);
    }
  }

  async function runCommit() {
    if (!file || !importStudio || !preview) return;
    setImportError(null);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('studioId', importStudio);
    fd.append('approveVerified', approve ? 'true' : 'false');
    setImportBusy('commit');
    try {
      const data = await api<{ batchId: number; noop: boolean; summary: ImportPreview }>('/api/imports/commit', { method: 'POST', body: fd });
      setImportResult(data);
      setPreview(null);
      await Promise.all([orders.reload(), imports.reload()]);
    } catch (err) {
      setImportError(errorMessage(err));
    } finally {
      setImportBusy(null);
    }
  }

  function applyFilters(e?: React.FormEvent) {
    e?.preventDefault();
    setQ(qInput.trim());
    setPage(1);
  }

  return (
    <div>
      <div className="app-page-header">
        <div>
          <h1 className="app-page-title">Pesanan</h1>
          <p className="mb-0 small text-muted">Periode <span className="fw-semibold text-body">{monthLabel}</span></p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openImport}>
          <Upload /> Impor Excel
        </button>
      </div>

      <form onSubmit={applyFilters} className="card mb-4">
        <div className="card-body row g-3 align-items-end">
          <div className="col-12 col-lg-4">
            <label htmlFor="order-q" className="form-label">Cari produk atau toko</label>
            <div className="input-group">
              <span className="input-group-text"><Search /></span>
              <input id="order-q" className="form-control" placeholder="mis. mesin cuci atau topjaya" value={qInput} onChange={(e) => setQInput(e.target.value)} />
            </div>
          </div>
          <div className="col-6 col-md-3 col-lg-2">
            <label htmlFor="order-studio" className="form-label">Studio</label>
            <select id="order-studio" className="form-select" value={studioId} onChange={(e) => { setStudioId(e.target.value); setPage(1); }}>
              <option value="">Semua</option>
              {(settings?.studios ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-3 col-lg-2">
            <label htmlFor="order-content" className="form-label">Jenis konten</label>
            <select id="order-content" className="form-select" value={contentType} onChange={(e) => { setContentType(e.target.value); setPage(1); }}>
              <option value="">Semua</option>
              <option value="LIVE">LIVE</option>
              <option value="Video">Video</option>
              <option value="Showcase">Showcase</option>
            </select>
          </div>
          <div className="col-6 col-md-3 col-lg-2">
            <label htmlFor="order-status" className="form-label">Status</label>
            <select id="order-status" className="form-select" value={statusClass} onChange={(e) => { setStatusClass(e.target.value); setPage(1); }}>
              <option value="">Semua</option>
              <option value="paid">Sudah dibayar</option>
              <option value="pending">Dalam proses</option>
              <option value="review">Tinjauan</option>
              <option value="tms">Tidak memenuhi syarat</option>
            </select>
          </div>
          <div className="col-6 col-md-3 col-lg-2">
            <label htmlFor="order-attr" className="form-label">Atribusi</label>
            <select id="order-attr" className="form-select" value={attributed} onChange={(e) => { setAttributed(e.target.value); setPage(1); }}>
              <option value="">Semua</option>
              <option value="yes">Sudah terhubung</option>
              <option value="no">Belum terhubung</option>
              <option value="manual">Penetapan manual</option>
            </select>
          </div>
          <div className="col-12 col-lg-12 d-flex justify-content-end">
            <button type="submit" className="btn btn-light">Terapkan</button>
          </div>
        </div>
      </form>

      {orders.error ? <div className="mb-3"><Alert tone="error">{orders.error}</Alert></div> : null}
      {assignNotice ? <div className="mb-3"><Alert tone="ok">{assignNotice}</Alert></div> : null}

      <div className="card overflow-hidden mb-4">
        <div className="card-header d-flex flex-wrap align-items-center justify-content-between gap-2">
          <p className="small fw-semibold mb-0">Hasil <span className="num text-muted">({orders.data?.total ?? 0} baris)</span></p>
          <div className="d-flex align-items-center gap-2">
            <button type="button" className="btn btn-light btn-sm" disabled={page <= 1 || orders.loading} onClick={() => setPage((p) => Math.max(1, p - 1))}><ArrowLeft /> Sebelumnya</button>
            <span className="num small text-muted">{orders.data?.page ?? page} / {orders.data?.pages ?? 1}</span>
            <button type="button" className="btn btn-light btn-sm" disabled={!orders.data || page >= orders.data.pages || orders.loading} onClick={() => setPage((p) => p + 1)}>Berikutnya <ArrowRight /></button>
          </div>
        </div>

        {orders.loading && !orders.data ? (
          <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat pesanan…</div>
        ) : orders.data && orders.data.orders.length === 0 ? (
          <p className="px-4 py-5 mb-0 text-center small text-muted">Belum ada pesanan.</p>
        ) : orders.data ? (
          <div className="table-responsive-wrap">
            <table className="table table-hover align-middle mb-0" style={{ minWidth: 960 }}>
              <thead>
                <tr className="small text-muted">
                  <th>Waktu pesanan</th>
                  <th>Produk &amp; toko</th>
                  <th>Konten</th>
                  <th>Status</th>
                  <th className="text-end">GMV</th>
                  <th className="text-end">Komisi aktual</th>
                  <th>Atribusi</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {orders.data.orders.map((o) => (
                  <tr key={`${o.orderId}-${o.skuId}`}>
                    <td className="text-nowrap">
                      <span className="num small">{fmtWibDateTime(o.orderTimeMs, true)}</span>
                      <span className="d-block small text-muted">{o.studioName ?? '—'}</span>
                    </td>
                    <td style={{ maxWidth: 280 }}>
                      <span className="d-inline-block text-truncate fw-medium" style={{ maxWidth: 260 }} title={o.productName}>{o.productName || '—'}</span>
                      <span className="d-block small text-muted">{o.shopName || '—'}</span>
                    </td>
                    <td><span className={`badge ${o.contentType === 'LIVE' ? 'bg-primary-subtle text-primary' : 'bg-secondary-subtle text-secondary'}`}>{o.contentType}</span></td>
                    <td className="text-nowrap">
                      <span className={STATUS_BADGE[o.statusClass]}>{STATUS_LABEL[o.statusClass]}</span>
                      <span className="d-block small text-muted mt-1">{o.statusRaw}</span>
                    </td>
                    <td className="num text-end text-nowrap">{formatRupiah(o.gmv)}</td>
                    <td className="num text-end text-nowrap">{o.totalIncome === null ? <span className="text-muted">—</span> : formatRupiah(o.totalIncome)}</td>
                    <td>
                      {o.sessionId ? (
                        <span className="d-block small">
                          <span className="fw-medium">{o.actualHostName ?? '—'}</span>
                          {o.attributionMethod === 'manual' ? <span className="badge bg-warning-subtle text-warning ms-1">manual</span> : null}
                          <span className="d-block small text-muted">Sesi #{o.sessionId}</span>
                        </span>
                      ) : (
                        <span className="badge bg-warning-subtle text-warning">{o.contentType === 'LIVE' ? 'Belum terhubung' : 'Tanpa sesi'}</span>
                      )}
                    </td>
                    <td className="text-end">
                      {o.contentType === 'LIVE' ? (
                        <button
                          type="button"
                          className="btn btn-light btn-sm"
                          aria-label={`${o.sessionId ? 'Ubah' : 'Tetapkan'} sesi untuk ${o.productName || o.orderId || 'pesanan'}`}
                          onClick={() => { setAssignNotice(null); setAssignOrder(o); }}
                        >
                          <Link2 /> {o.sessionId ? 'Ubah' : 'Tetapkan'}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      <section className="card overflow-hidden">
        <div className="card-header">
          <h2 className="h6 fw-bold mb-1 d-flex align-items-center gap-2"><FileSpreadsheet /> Riwayat impor</h2>
          <p className="small text-muted mb-0">{monthLabel}</p>
        </div>
        {imports.loading && !imports.data ? (
          <div className="d-flex align-items-center justify-content-center gap-2 py-4 text-muted"><Spinner /> Memuat riwayat…</div>
        ) : imports.data && imports.data.imports.length === 0 ? (
          <p className="px-4 py-5 mb-0 text-center small text-muted">Belum pernah ada impor.</p>
        ) : imports.data ? (
          <div className="table-responsive-wrap">
            <table className="table table-hover align-middle mb-0" style={{ minWidth: 900 }}>
              <thead>
                <tr className="small text-muted">
                  <th>Waktu</th>
                  <th>File</th>
                  <th>Studio</th>
                  <th className="text-end">Baris</th>
                  <th className="text-end">Baru</th>
                  <th className="text-end">Berubah</th>
                  <th className="text-end">Tetap</th>
                  <th className="text-end">Masalah</th>
                  <th>Status</th>
                  <th>Admin</th>
                </tr>
              </thead>
              <tbody>
                {imports.data.imports.map((b) => (
                  <tr key={b.id}>
                    <td className="num small text-nowrap">{fmtWibDateTime(b.createdAt)}</td>
                    <td style={{ maxWidth: 240 }}><span className="d-inline-block text-truncate w-100" title={b.filename}>{b.filename}</span></td>
                    <td>{b.studioName ?? '—'}</td>
                    <td className="num text-end">{b.totalRows}</td>
                    <td className="num text-end">{b.newCount}</td>
                    <td className="num text-end">{b.changedCount}</td>
                    <td className="num text-end">{b.unchangedCount}</td>
                    <td className="num text-end">
                      {b.issueCount > 0 ? <span className="fw-semibold text-danger">{b.issueCount}</span> : 0}
                      {b.warningCount > 0 ? <span className="small text-warning ms-1">+{b.warningCount} peringatan</span> : null}
                    </td>
                    <td>
                      <span className={`badge ${b.status === 'committed' ? 'bg-success-subtle text-success' : b.status === 'noop' ? 'bg-secondary-subtle text-secondary' : 'bg-danger-subtle text-danger'}`}>
                        {b.status === 'committed' ? 'Diproses' : b.status === 'noop' ? 'Tanpa perubahan' : 'Gagal'}
                      </span>
                    </td>
                    <td className="small">{b.createdByName ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <Modal
        open={importOpen}
        onClose={() => (importBusy ? undefined : setImportOpen(false))}
        title="Impor Excel TikTok"
        description="Pratinjau dulu, baru proses."
        size="xl"
        footer={
          importResult ? (
            <button type="button" className="btn btn-primary" onClick={() => setImportOpen(false)}>Selesai</button>
          ) : (
            <>
              <button type="button" className="btn btn-light" onClick={() => setImportOpen(false)} disabled={importBusy !== null}>Batal</button>
              {!preview ? (
                <button type="button" className="btn btn-primary" onClick={runPreview} disabled={importBusy !== null || !file || !importStudio}>
                  {importBusy === 'preview' ? <Spinner /> : <FileSpreadsheet />}
                  Pratinjau Perubahan
                </button>
              ) : (
                <>
                  <button type="button" className="btn btn-light" onClick={() => setPreview(null)} disabled={importBusy !== null}>Ubah file</button>
                  <button type="button" className="btn btn-primary" onClick={runCommit} disabled={importBusy !== null || !preview.canCommit || (preview.requiresApproval && !approve)}>
                    {importBusy === 'commit' ? <Spinner /> : <CheckCircle2 />}
                    Proses Impor
                  </button>
                </>
              )}
            </>
          )
        }
      >
        {importError ? <div className="mb-3"><Alert tone="error">{importError}</Alert></div> : null}

        {importResult ? (
          <div className="d-grid gap-3">
            <Alert tone="ok">
              {importResult.noop
                ? `Identik · ${importResult.summary.unchangedCount} baris tetap.`
                : `Impor selesai: +${importResult.summary.newCount} baru, ~${importResult.summary.changedCount} berubah, ${importResult.summary.unchangedCount} tetap.`}
            </Alert>
            <ImportSummaryGrid p={importResult.summary} />
            {importResult.summary.verifiedAffected.length > 0 && !importResult.noop ? (
              <p className="small text-muted mb-0">Verifikasi batal: {importResult.summary.verifiedAffected.map((v) => `${v.hostName} (#${v.id})`).join(', ')}.</p>
            ) : null}
          </div>
        ) : !preview ? (
          <div className="d-grid gap-3">
            <div>
              <label htmlFor="import-studio" className="form-label fw-semibold">Studio sumber file</label>
              <select id="import-studio" className="form-select" style={{ maxWidth: 360 }} value={importStudio} onChange={(e) => setImportStudio(e.target.value)}>
                <option value="">Pilih studio…</option>
                {(settings?.studios ?? []).filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <p className="form-text mb-0">Wajib · file TikTok tidak memuat kolom studio.</p>
            </div>
            <div>
              <label htmlFor="import-file" className="form-label fw-semibold">File Excel (.xlsx, maksimal 5 MB)</label>
              <input
                id="import-file"
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="form-control"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setPreview(null);
                }}
              />
              <p className="form-text mb-0">Maks 5 MB · 20.000 baris · 1 SKU LIVE per order.</p>
            </div>
          </div>
        ) : (
          <div className="d-grid gap-3">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
              <div>
                <p className="fw-semibold mb-1">{preview.filename}</p>
                <p className="small text-muted mb-0">Studio {preview.studioName} · {preview.totalRows} baris data · {preview.columns} kolom</p>
              </div>
              <span className={`badge ${preview.blocking ? 'bg-danger-subtle text-danger' : preview.requiresApproval ? 'bg-warning-subtle text-warning' : 'bg-success-subtle text-success'}`}>
                {preview.blocking ? `${preview.errorCount} masalah harus diperbaiki` : preview.requiresApproval ? 'Butuh persetujuan admin' : 'Siap diproses'}
              </span>
            </div>

            <ImportSummaryGrid p={preview} />

            {preview.requiresApproval ? (
              <div className="rounded border border-warning bg-warning-subtle p-3">
                <p className="small fw-semibold text-warning mb-2">Perubahan menyentuh {preview.verifiedAffected.length} sesi terverifikasi</p>
                <ul className="small mb-2 ps-3">
                  {preview.verifiedAffected.map((v) => <li key={v.id}>{v.hostName} · sesi #{v.id} · mulai {fmtWibTime(v.startMs)}</li>)}
                </ul>
                <label className="form-check d-flex gap-2 align-items-start mb-0">
                  <input type="checkbox" className="form-check-input mt-1" checked={approve} onChange={(e) => setApprove(e.target.checked)} />
                  <span className="small fw-semibold">Setujui: verifikasi sesi di atas dibatalkan.</span>
                </label>
              </div>
            ) : null}

            {preview.issues.length > 0 ? (
              <div>
                <h3 className="h6 fw-bold mb-2">Daftar masalah ({preview.issues.length})</h3>
                <div className="rounded border" style={{ maxHeight: 260, overflowY: 'auto' }}>
                  <table className="table table-sm mb-0 align-middle">
                    <thead className="sticky-top bg-body">
                      <tr className="small text-muted"><th>Baris</th><th>Tingkat</th><th>Kode</th><th>Pesan</th></tr>
                    </thead>
                    <tbody>
                      {preview.issues.map((issue, idx) => (
                        <tr key={idx}>
                          <td className="num text-muted small">{issue.rowNumber || '—'}</td>
                          <td><span className={`badge ${issue.severity === 'error' ? 'bg-danger-subtle text-danger' : 'bg-warning-subtle text-warning'}`}>{issue.severity === 'error' ? 'Error' : 'Peringatan'}</span></td>
                          <td className="num small text-muted">{issue.code}</td>
                          <td className="small">{issue.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="small text-success d-flex align-items-center gap-2 mb-0"><CheckCircle2 /> Validasi lolos.</p>
            )}

            {preview.blocking ? <Alert tone="error">File memiliki masalah validasi. Tidak ada data yang disimpan sampai masalah diperbaiki.</Alert> : null}
            {preview.warningCount > 0 && !preview.blocking ? <Alert tone="warn">{preview.warningCount} baris masuk tinjauan; impor tetap bisa diproses.</Alert> : null}
          </div>
        )}
      </Modal>

      <AssignModal
        order={assignOrder}
        settings={settings}
        settingsLoading={settingsPoll.loading}
        onClose={() => setAssignOrder(null)}
        onDone={async (assignedSessionId) => {
          setAssignOrder(null);
          setAssignNotice(`Pesanan berhasil ditetapkan ke sesi #${assignedSessionId}.`);
          await orders.reload();
        }}
      />
    </div>
  );
}

function ImportSummaryGrid({ p }: { p: ImportPreview }) {
  return (
    <div className="d-grid gap-2">
      <div className="row g-2">
        <div className="col-6 col-sm"><Stat label="Baris baru" value={p.newCount} tone="success" /></div>
        <div className="col-6 col-sm"><Stat label="Berubah" value={p.changedCount} tone="warning" /></div>
        <div className="col-6 col-sm"><Stat label="Tetap" value={p.unchangedCount} tone="neutral" /></div>
        <div className="col-6 col-sm"><Stat label="Masalah" value={p.errorCount} tone="danger" /></div>
        <div className="col-6 col-sm"><Stat label="Peringatan" value={p.warningCount} tone="warning" /></div>
      </div>
      <div className="row g-2">
        <div className="col-6 col-sm"><Stat label="LIVE" value={p.live} tone="primary" /></div>
        <div className="col-6 col-sm"><Stat label="Video" value={p.video} tone="neutral" /></div>
        <div className="col-6 col-sm"><Stat label="Showcase" value={p.showcase} tone="neutral" /></div>
        <div className="col-6 col-sm"><Stat label="Konten lain" value={p.otherContent} tone="neutral" /></div>
      </div>
      <div className="d-flex flex-wrap gap-1">
        {Object.entries(p.byStatusClass).map(([k, v]) => (
          <span key={k} className="badge bg-body-tertiary text-body border fw-normal">{STATUS_LABEL[k] ?? k}: <span className="num fw-semibold ms-1">{v}</span></span>
        ))}
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: 'success' | 'warning' | 'danger' | 'primary' | 'neutral' }) {
  const tones: Record<string, string> = {
    success: 'border-success bg-success-subtle text-success',
    warning: 'border-warning bg-warning-subtle text-warning',
    danger: 'border-danger bg-danger-subtle text-danger',
    primary: 'border-primary bg-primary-subtle text-primary',
    neutral: 'border-light-subtle bg-body-tertiary text-body',
  };
  return (
    <div className={`rounded border p-2 h-100 ${tones[tone]}`}>
      <p className="small fw-semibold opacity-75 mb-1">{label}</p>
      <p className="num fw-bold mb-0">{value}</p>
    </div>
  );
}

type SessionOption = {
  id: number;
  hostName: string;
  studioId: string;
  status: string;
  verified: boolean;
  actualStartMs: number;
  actualEndMs: number | null;
};

function AssignModal({
  order,
  settings,
  settingsLoading,
  onClose,
  onDone,
}: {
  order: OrderRow | null;
  settings: SettingsData | null;
  settingsLoading: boolean;
  onClose: () => void;
  onDone: (assignedSessionId: number) => Promise<void>;
}) {
  const [sessionId, setSessionId] = useState('');
  const [studioId, setStudioId] = useState('');
  const [reason, setReason] = useState('');
  const [sessions, setSessions] = useState<SessionOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const orderKey = order ? JSON.stringify([order.orderId, order.skuId]) : '';
  const orderTimeMs = order?.orderTimeMs ?? 0;
  const legacy = order !== null && !order.studioId;
  const targetStudioId = order ? order.studioId || studioId : '';

  useEffect(() => {
    setSessionId('');
    setStudioId('');
    setReason('');
    setSessions([]);
    setError(null);
    setLoading(false);
  }, [orderKey]);

  useEffect(() => {
    if (!orderKey) return;
    setSessionId('');
    setError(null);
    setSessions([]);
    if (!targetStudioId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    const date = wibParts(orderTimeMs).dateStr;
    setLoading(true);
    api<{ sessions: SessionOption[] }>(`/api/admin/sessions?date=${date}&studioId=${encodeURIComponent(targetStudioId)}`)
      .then((d) => {
        if (!cancelled) setSessions(d.sessions.filter((s) => s.status === 'done'));
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orderKey, targetStudioId, orderTimeMs]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!order) return;
    setError(null);
    if (!targetStudioId) {
      setError('Pilih studio terlebih dahulu.');
      return;
    }
    if (!sessionId) {
      setError('Pilih sesi selesai yang belum terverifikasi.');
      return;
    }
    if (!reason.trim()) {
      setError('Alasan penetapan manual wajib diisi.');
      return;
    }
    const assignedSessionId = Number(sessionId);
    setBusy(true);
    try {
      await api('/api/orders/assign', {
        method: 'POST',
        body: JSON.stringify({ orderId: order.orderId, skuId: order.skuId, sessionId: assignedSessionId, reason: reason.trim() }),
      });
      await onDone(assignedSessionId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const date = order ? wibParts(order.orderTimeMs).dateStr : '';
  const studios = settings?.studios ?? [];
  const studiosUnavailable = settings !== null && studios.length === 0;
  const studioName =
    studios.find((s) => s.id === targetStudioId)?.name ??
    (order?.studioId === targetStudioId ? order.studioName : null) ??
    '';
  const contextStudio = legacy || !studioName ? 'Studio belum ditentukan' : `Studio ${studioName}`;
  const canSubmit = !!order && !busy && !loading && !!targetStudioId && !!sessionId && reason.trim() !== '';

  return (
    <Modal
      open={order !== null}
      onClose={() => (busy ? undefined : onClose())}
      title="Tetapkan pesanan ke sesi"
      description={order ? `${order.productName || 'Pesanan'} · ${formatRupiah(order.gmv)} · ${fmtWibDateTime(order.orderTimeMs, true)}` : undefined}
      footer={
        <>
          <button type="button" className="btn btn-light" onClick={onClose} disabled={busy}>Batal</button>
          <button type="submit" form="assign-form" className="btn btn-primary" disabled={!canSubmit}>
            {busy ? <Spinner /> : <Link2 />}
            Tetapkan Manual
          </button>
        </>
      }
    >
      <form id="assign-form" onSubmit={submit} className="d-grid gap-3">
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div className="rounded border bg-body-tertiary p-3 small text-muted">
          <p className="mb-1"><span className="fw-semibold text-body">{order?.productName || 'Produk'}</span> · {order?.shopName || '—'}</p>
          <p className="mb-0">{contextStudio} · {fmtWibDateTime(orderTimeMs, true)} · pilih sesi selesai belum terverifikasi yang mencakup waktu pesanan.</p>
        </div>
        {legacy ? (
          <div>
            <label htmlFor="assign-studio" className="form-label fw-semibold">Studio</label>
            <select
              id="assign-studio"
              className="form-select"
              value={studioId}
              onChange={(e) => setStudioId(e.target.value)}
              disabled={busy || settings === null || studios.length === 0}
              aria-required="true"
              aria-describedby="assign-studio-help"
            >
              {settings === null ? (
                <option value="">{settingsLoading ? 'Memuat studio…' : 'Daftar studio belum tersedia.'}</option>
              ) : (
                <>
                  <option value="">Pilih studio…</option>
                  {studios.map((s) => (
                    <option key={s.id} value={s.id}>{s.active ? s.name : `${s.name} (nonaktif)`}</option>
                  ))}
                </>
              )}
            </select>
            {studiosUnavailable ? <p className="small text-muted mb-0">Daftar studio belum tersedia.</p> : null}
            <p id="assign-studio-help" className="form-text mb-0">Wajib · pesanan ini belum tercatat di studio mana pun.</p>
          </div>
        ) : null}
        <fieldset className="border-0 p-0 m-0">
          <legend className="form-label fw-semibold mb-1" style={{ fontSize: 'inherit' }}>
            {studioName ? `Sesi tujuan · ${studioName} (${date})` : `Sesi tujuan (${date})`}
          </legend>
          <p className="form-text mt-0 mb-2">Sesi terverifikasi tidak dapat dipilih.</p>
          <div role="status" aria-live="polite" aria-busy={loading}>
            {!targetStudioId ? (
              <p className="small text-muted mb-0">Pilih studio dulu untuk melihat sesi selesai pada tanggal {date}.</p>
            ) : loading ? (
              <p className="small text-muted d-flex align-items-center gap-2 mb-0"><Spinner /> Memuat sesi…</p>
            ) : error && sessions.length === 0 ? null : sessions.length === 0 ? (
              <p className="small text-muted mb-0">Tidak ada sesi selesai di studio {studioName || 'yang dipilih'} pada tanggal {date}.</p>
            ) : (
              <div className="d-grid gap-2" style={{ maxHeight: 240, overflowY: 'auto' }}>
                {sessions.map((s) => {
                  const disabled = s.verified;
                  const inside = order && s.actualStartMs <= order.orderTimeMs && s.actualEndMs !== null && order.orderTimeMs < s.actualEndMs;
                  return (
                    <label key={s.id} className={`d-flex align-items-center gap-3 rounded border p-2 small ${disabled ? 'opacity-50' : ''}`} style={sessionId === String(s.id) ? { borderColor: 'var(--lk-primary)', background: 'rgba(var(--lk-primary-rgb), .06)' } : undefined}>
                      <input
                        type="radio"
                        name="assign-session"
                        className="form-check-input mt-0"
                        value={String(s.id)}
                        checked={sessionId === String(s.id)}
                        disabled={disabled}
                        onChange={(e) => setSessionId(e.target.value)}
                      />
                      <span className="flex-grow-1 min-w-0">
                        <span className="d-block fw-semibold">Sesi #{s.id} · {s.hostName}</span>
                        <span className="num d-block small text-muted">
                          {fmtWibTime(s.actualStartMs, true)} – {s.actualEndMs ? fmtWibTime(s.actualEndMs, true) : '—'}
                          {inside ? ' · pesanan di dalam rentang' : ' · pesanan di luar rentang'}
                        </span>
                      </span>
                      {s.verified ? <span className="badge bg-secondary-subtle text-secondary">Terverifikasi</span> : inside ? <span className="badge bg-success-subtle text-success">Cocok</span> : null}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </fieldset>
        <div>
          <label htmlFor="assign-reason" className="form-label fw-semibold">Alasan penetapan</label>
          <textarea
            id="assign-reason"
            rows={2}
            maxLength={500}
            className="form-control"
            placeholder="mis. pelaksana aktual dikonfirmasi lewat tangkapan layar live"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-describedby="assign-reason-help"
          />
          <p id="assign-reason-help" className="form-text mb-0">Wajib · maks. 500 karakter.</p>
        </div>
      </form>
    </Modal>
  );
}
