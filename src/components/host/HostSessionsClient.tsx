'use client';

import { usePolling } from '@/components/shared/hooks';
import { useState } from 'react';
import { Alert, Spinner } from '@/components/shared/ui';
import { formatNumber, formatRupiah } from '@/lib/money';
import { fmtDuration, fmtWibDate, fmtWibTime } from '@/lib/time';
import { CalendarDays, CircleCheck, Clock3, Eye, Radio, ShieldCheck, Target, Users } from '@/components/shared/icons';

type Entry = {
  key: string;
  kind: 'main' | 'backup';
  id: number;
  studioId: string;
  studioName: string;
  type: 'per_session' | 'fulltime' | 'backup';
  businessDate: string;
  startMs: number;
  endMs: number | null;
  status: 'running' | 'awaiting_viewers' | 'done';
  viewers: number | null;
  verified: boolean;
  effectiveMs: number;
  backupMs: number;
  grossMs: number;
  ownGmv: number;
  ownOrders: number;
  ownTmsGmv: number;
  ownTmsOrders: number;
  targetEndMs: number | null;
  parentSessionId: number | null;
  parentHostName: string | null;
};

type HostProduct = {
  productId: string;
  productName: string;
  shopName: string;
  closing: number;
  unitsSold: number;
  refund: number;
  gmv: number;
};

type Payload = {
  page: number; pages: number; total: number;
  serverNow: number;
  hasImports: boolean;
  entries: Entry[];
  products: HostProduct[];
  monthTarget: { month: string; targetGmv: number | null; achievedGmv: number; orderCount: number; achievementPct: number | null };
  performance: {
    ownGmv: number;
    ownOrders: number;
    ownTmsGmv: number;
    ownTmsOrders: number;
    mainMs: number;
    backupMs: number;
    viewers: number;
    sessionsDone: number;
    sessionsTotal: number;
  };
};

const TYPE_LABEL: Record<string, string> = { per_session: 'Per Sesi', fulltime: 'Fulltime', backup: 'Backup' };
const STATUS_LABEL: Record<string, string> = { running: 'Berjalan', awaiting_viewers: 'Menunggu viewers', done: 'Selesai' };
const STATUS_BADGE: Record<string, string> = {
  running: 'badge bg-primary-subtle text-primary',
  awaiting_viewers: 'badge bg-warning-subtle text-warning',
  done: 'badge bg-success-subtle text-success',
};

export function HostSessionsClient({ mode }: { mode: 'riwayat' | 'performa' }) {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = usePolling<Payload>(mode === 'performa' ? '/api/host/sessions?all=1' : `/api/host/sessions?page=${page}`, 0);

  if (loading && !data) {
    return (
      <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted">
        <Spinner /> Memuat data…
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

  const gmvText = (value: number) => (data.hasImports ? formatRupiah(value) : 'Belum diimpor');

  if (mode === 'performa') {
    const p = data.performance;
    const byStudio = new Map<string, { name: string; mainMs: number; backupMs: number; gmv: number; orders: number; tmsGmv: number; tmsOrders: number; sessions: number }>();
    for (const e of data.entries) {
      const row = byStudio.get(e.studioId) ?? { name: e.studioName, mainMs: 0, backupMs: 0, gmv: 0, orders: 0, tmsGmv: 0, tmsOrders: 0, sessions: 0 };
      row.mainMs += e.effectiveMs;
      row.backupMs += e.kind === 'backup' ? e.backupMs : 0;
      row.gmv += e.ownGmv;
      row.orders += e.ownOrders;
      row.tmsGmv += e.ownTmsGmv;
      row.tmsOrders += e.ownTmsOrders;
      if (e.kind === 'main') row.sessions += 1;
      byStudio.set(e.studioId, row);
    }
    const pct = Math.min(100, Math.max(0, data.monthTarget.achievementPct ?? 0));
    return (
      <div>
        <div className="app-page-header">
          <div>
            <h1 className="app-page-title">Performa Saya</h1>
            <p className="mb-0 small text-muted">GMV aktual, durasi, viewers, dan pendapatan per produk.</p>
          </div>
        </div>

        <div className="row g-2">
          <div className="col-6 col-xl-3">
            <div className="card h-100">
              <div className="card-body p-2 p-sm-3">
                <p className="small fw-semibold text-muted d-flex align-items-center gap-1 mb-2"><Radio style={{ fontSize: 15 }} /> GMV aktual</p>
                <p className="num fw-bold mb-1" style={{ fontSize: 18 }}>{gmvText(p.ownGmv)}</p>
                <p className="small text-muted mb-0">{p.ownOrders} pesanan memenuhi syarat</p>
              </div>
            </div>
          </div>
          <div className="col-6 col-xl-3">
            <div className="card h-100">
              <div className="card-body p-2 p-sm-3">
                <p className="small fw-semibold text-muted d-flex align-items-center gap-1 mb-2"><Clock3 style={{ fontSize: 15 }} /> Durasi utama</p>
                <p className="num fw-bold mb-1" style={{ fontSize: 18 }}>{fmtDuration(p.mainMs)}</p>
                <p className="small text-muted mb-0">Durasi efektif setelah backup</p>
              </div>
            </div>
          </div>
          <div className="col-6 col-xl-3">
            <div className="card h-100">
              <div className="card-body p-2 p-sm-3">
                <p className="small fw-semibold text-muted d-flex align-items-center gap-1 mb-2"><Users style={{ fontSize: 15 }} /> Durasi backup</p>
                <p className="num fw-bold mb-1" style={{ fontSize: 18 }}>{fmtDuration(p.backupMs)}</p>
                <p className="small text-muted mb-0">Saat kamu menjadi backup</p>
              </div>
            </div>
          </div>
          <div className="col-6 col-xl-3">
            <div className="card h-100">
              <div className="card-body p-2 p-sm-3">
                <p className="small fw-semibold text-muted d-flex align-items-center gap-1 mb-2"><Eye style={{ fontSize: 15 }} /> Total viewers</p>
                <p className="num fw-bold mb-1" style={{ fontSize: 18 }}>{p.viewers}</p>
                <p className="small text-muted mb-0">{p.sessionsDone} dari {p.sessionsTotal} sesi selesai</p>
              </div>
            </div>
          </div>
        </div>

        <div className="row g-3 align-items-start mt-1">
          <div className="col-md-6">
            <section className="card h-100" aria-label="Target GMV bulan ini">
              <div className="card-body">
                <div className="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-2">
                  <div>
                    <p className="fw-bold d-flex align-items-center gap-1 mb-1"><Target style={{ fontSize: 16 }} className="text-primary" /> Target GMV {data.monthTarget.month}</p>
                    <p className="small text-muted mb-0">Tanpa TMS.</p>
                  </div>
                  {data.monthTarget.targetGmv === null ? null : (
                    <span className={`badge ${(data.monthTarget.achievementPct ?? 0) >= 100 ? 'bg-success-subtle text-success' : 'bg-primary-subtle text-primary'}`}>
                      {data.monthTarget.achievementPct ?? 0}% tercapai
                    </span>
                  )}
                </div>
                {data.monthTarget.targetGmv === null ? (
                  <p className="small text-muted mb-0">Admin belum menetapkan target untuk bulan ini.</p>
                ) : (
                  <>
                    <div className="d-flex align-items-baseline justify-content-between gap-2 mb-2">
                      <p className="num fw-bold mb-0" style={{ fontSize: 20 }}>{gmvText(data.monthTarget.achievedGmv)}</p>
                      <p className="num small text-muted mb-0">dari {formatRupiah(data.monthTarget.targetGmv)}</p>
                    </div>
                    <div className="progress" role="img" aria-label={`Capaian target ${pct} persen`} style={{ height: 10 }}>
                      <div className="progress-bar bg-primary" role="progressbar" style={{ width: `${pct}%` }} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} />
                    </div>
                    <p className="small text-muted mt-2 mb-0">
                      {data.monthTarget.orderCount} pesanan memenuhi syarat · sisa {formatRupiah(Math.max(0, data.monthTarget.targetGmv - data.monthTarget.achievedGmv))}
                    </p>
                  </>
                )}
              </div>
            </section>
          </div>

          <div className="col-md-6">
            <section className="card h-100">
              <div className="card-body">
                <p className="fw-bold d-flex align-items-center gap-1 mb-1"><ShieldCheck style={{ fontSize: 16 }} className="text-warning" /> Data evaluasi TMS</p>
                <p className="small text-muted">Tidak masuk GMV aktual atau komisi.</p>
                <div className="row g-2">
                  <div className="col-6">
                    <div className="rounded bg-warning-subtle p-2 p-sm-3 h-100">
                      <p className="small fw-semibold text-warning mb-1">GMV TMS</p>
                      <p className="num fw-bold mb-0" style={{ fontSize: 18 }}>{gmvText(p.ownTmsGmv)}</p>
                    </div>
                  </div>
                  <div className="col-6">
                    <div className="rounded bg-warning-subtle p-2 p-sm-3 h-100">
                      <p className="small fw-semibold text-warning mb-1">Order TMS</p>
                      <p className="num fw-bold mb-1" style={{ fontSize: 18 }}>{p.ownTmsOrders}</p>
                      <p className="small text-muted mb-0">
                        {p.ownTmsOrders + p.ownOrders > 0 ? `${Math.round((p.ownTmsOrders / (p.ownTmsOrders + p.ownOrders)) * 100)}% dari total order` : 'Belum ada order'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>

        <section className="card mt-3 overflow-hidden">
          <div className="card-header">
            <h2 className="h6 fw-bold mb-1">Pendapatan per produk</h2>
            <p className="small text-muted mb-0">GMV aktual tanpa TMS · bulan {data.monthTarget.month} · hanya produk yang ter-mapping ke kamu.</p>
          </div>
          {data.products.length === 0 ? (
            <p className="px-3 py-4 mb-0 text-center small text-muted">Belum ada produk terjual yang ter-mapping ke kamu bulan ini.</p>
          ) : (
            <div className="table-responsive-wrap">
              <table className="table table-sm table-hover align-middle mb-0">
                <thead>
                  <tr className="small text-muted">
                    <th>Produk</th>
                    <th className="text-end">Closing</th>
                    <th className="text-end">Terjual</th>
                    <th className="text-end">Pendapatan (GMV)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.products.map((product) => (
                    <tr key={`${product.productId}-${product.shopName}`}>
                      <td className="small">
                        <span className="d-block fw-medium">{product.productName}</span>
                        <span className="d-block text-muted">{product.shopName}</span>
                      </td>
                      <td className="num small text-end">{formatNumber(product.closing)}</td>
                      <td className="num small text-end">{formatNumber(product.unitsSold)}</td>
                      <td className="num small text-end fw-semibold text-nowrap">{formatRupiah(product.gmv)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card mt-3 overflow-hidden">
          <div className="card-header"><h2 className="h6 fw-bold mb-0">Per studio</h2></div>
          {byStudio.size === 0 ? (
            <p className="px-3 py-4 mb-0 text-center small text-muted">Belum ada sesi.</p>
          ) : (
            <div className="list-group list-group-flush">
              {[...byStudio.values()].map((s) => (
                <div key={s.name} className="list-group-item d-flex flex-column flex-sm-row align-items-sm-center justify-content-between gap-2 py-3">
                  <div>
                    <p className="fw-semibold mb-1">{s.name}</p>
                    <p className="small text-muted mb-0">{s.sessions} sesi · utama {fmtDuration(s.mainMs)} · backup {fmtDuration(s.backupMs)}</p>
                  </div>
                  <div className="text-start text-sm-end">
                    <p className="num fw-semibold mb-1">{gmvText(s.gmv)}</p>
                    <p className="small text-muted mb-0">{s.orders} pesanan</p>
                    {s.tmsOrders > 0 ? <p className="num small text-warning mb-0">TMS {s.tmsOrders} order · {gmvText(s.tmsGmv)}</p> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <p className="small text-muted mt-3 mb-0">GMV aktual = penjualan memenuhi syarat (tanpa TMS), bukan komisi.</p>
      </div>
    );
  }

  return (
    <div>
      <div className="app-page-header">
        <div>
          <h1 className="app-page-title">Riwayat Live</h1>
          <p className="mb-0 small text-muted">Semua sesi utama dan backup kamu.</p>
        </div>
      </div>

      {data.total > 0 ? (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 small mb-3">
          <span className="text-muted">{data.total} sesi · halaman {data.page} dari {data.pages}</span>
          <div className="d-flex gap-2">
            <button type="button" className="btn btn-light btn-sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Sebelumnya</button>
            <button type="button" className="btn btn-light btn-sm" disabled={page >= data.pages || loading} onClick={() => setPage((p) => p + 1)}>Berikutnya</button>
          </div>
        </div>
      ) : null}

      {data.entries.length === 0 ? (
        <div className="card">
          <div className="card-body d-flex flex-column align-items-center text-center py-5">
            <span className="avatar avatar-lg mb-3">
              <span className="avatar-title rounded bg-primary-subtle text-primary"><CalendarDays style={{ fontSize: 22 }} /></span>
            </span>
            <p className="fw-semibold mb-1">Belum ada riwayat sesi</p>
            <p className="small text-muted mb-0" style={{ maxWidth: 320 }}>Setelah kamu menyelesaikan live pertama, sesi dan hasilnya muncul di sini.</p>
          </div>
        </div>
      ) : (
        <div className="row g-3">
          {data.entries.map((e) => (
            <div key={e.key} className="col-md-6">
              <article className="card h-100">
                <div className="card-body">
                  <div className="d-flex align-items-start justify-content-between gap-2">
                    <div>
                      <div className="d-flex flex-wrap align-items-center gap-2">
                        <p className="fw-bold mb-0">{e.studioName}</p>
                        <span className={`badge ${e.kind === 'backup' ? 'bg-warning-subtle text-warning' : 'bg-primary-subtle text-primary'}`}>{TYPE_LABEL[e.type]}</span>
                      </div>
                      <p className="small text-muted mt-1 mb-0">
                        {fmtWibDate(e.startMs, { weekday: true, year: true })} · <span className="num">{fmtWibTime(e.startMs, true)}</span>
                        {e.endMs ? <> – <span className="num">{fmtWibTime(e.endMs, true)}</span></> : ' – berjalan'}
                      </p>
                      {e.kind === 'backup' && e.parentHostName ? <p className="small text-warning mb-0 mt-1">Backup untuk {e.parentHostName}</p> : null}
                    </div>
                    <span className={STATUS_BADGE[e.status]}>{STATUS_LABEL[e.status]}</span>
                  </div>

                  <dl className="row g-3 mt-3 pt-3 border-top mb-0 small">
                    <div className="col-6">
                      <dt className="small fw-normal text-muted">{e.kind === 'backup' ? 'Durasi backup' : 'Durasi efektif'}</dt>
                      <dd className="num fw-semibold mb-0">{fmtDuration(e.kind === 'backup' ? e.backupMs : e.effectiveMs)}</dd>
                    </div>
                    <div className="col-6">
                      <dt className="small fw-normal text-muted">{e.kind === 'backup' ? 'GMV aktual selama backup' : 'GMV aktual'}</dt>
                      <dd className="num fw-semibold mb-0">{gmvText(e.ownGmv)}</dd>
                    </div>
                    <div className="col-6">
                      <dt className="small fw-normal text-muted">Pesanan</dt>
                      <dd className="num fw-semibold mb-0">{e.ownOrders}</dd>
                    </div>
                    <div className="col-6">
                      <dt className="small fw-normal text-muted">{e.kind === 'backup' ? 'Sesi induk' : 'Viewers'}</dt>
                      <dd className="num fw-semibold mb-0">{e.kind === 'backup' ? (e.parentSessionId ? `#${e.parentSessionId}` : '—') : e.viewers ?? '—'}</dd>
                    </div>
                  </dl>

                  {e.ownTmsOrders > 0 ? (
                    <p className="num small rounded bg-warning-subtle text-warning px-2 py-1 mt-3 mb-0">
                      TMS (evaluasi): {e.ownTmsOrders} order · {gmvText(e.ownTmsGmv)} — tidak masuk GMV aktual
                    </p>
                  ) : null}

                  {e.kind === 'main' && e.status === 'done' ? (
                    <div className="d-flex flex-wrap align-items-center gap-2 small text-muted mt-3">
                      {e.verified ? (
                        <span className="badge bg-success-subtle text-success"><ShieldCheck className="me-1" /> Terverifikasi</span>
                      ) : (
                        <span className="badge bg-secondary-subtle text-secondary">Menunggu verifikasi</span>
                      )}
                      {e.backupMs > 0 ? <span className="d-inline-flex align-items-center gap-1"><CircleCheck /> Backup terpakai {fmtDuration(e.backupMs)}</span> : null}
                      {e.targetEndMs ? <span>Target {fmtWibTime(e.targetEndMs)} WIB</span> : null}
                    </div>
                  ) : null}
                </div>
              </article>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
