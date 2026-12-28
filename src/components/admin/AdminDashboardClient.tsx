'use client';

import Link from 'next/link';
import { AlertTriangle, ArrowUpRight, Clock3, FileSpreadsheet, Radio, RefreshCw, ShieldAlert, ShoppingBag, Users } from '@/components/shared/icons';
import { usePolling, useServerNow } from '@/components/shared/hooks';
import { useAdminPeriod } from '@/components/admin/admin-period';
import { Alert, Spinner } from '@/components/shared/ui';
import { formatNumber, formatRupiah } from '@/lib/money';
import { fmtDuration, fmtWibDateTime, fmtWibTime } from '@/lib/time';
import type { AdminStudioView, ReviewGroup } from '@/modules/live/live-service';

type PeriodStats = {
  sessionsDone: number;
  gmv: number;
  orders: number;
  tmsOrders: number;
  tmsGmv: number;
  unlinkedCount: number;
  unlinkedGmv: number;
};

type DashboardData = {
  serverNow: number;
  month: string;
  studios: Array<AdminStudioView & { period: PeriodStats }>;
  period: PeriodStats;
  decisionCount: number;
  pendingCount: number;
  reviewGroups: ReviewGroup[];
  lastImportByStudio: Record<string, { id: number; filename: string; status: string; newCount: number; changedCount: number; createdAt: number } | null>;
};

const STATE_BADGE: Record<string, string> = {
  available: 'badge bg-success-subtle text-success',
  live: 'badge bg-primary-subtle text-primary',
  backed_up: 'badge bg-warning-subtle text-warning',
  closed: 'badge bg-secondary-subtle text-secondary',
};
const STATE_TEXT: Record<string, string> = { available: 'Tersedia', live: 'Sedang live', backed_up: 'Sedang dibackup', closed: 'Tutup' };

export function AdminDashboardClient() {
  const { month, monthLabel } = useAdminPeriod();
  const { data, error, loading, reload, refreshing } = usePolling<DashboardData>(`/api/admin/dashboard?month=${encodeURIComponent(month)}`, 30000);
  const now = useServerNow(data?.serverNow);

  if (loading && !data) {
    return (
      <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted">
        <Spinner /> Memuat dashboard…
      </div>
    );
  }
  if (error && !data) {
    return (
      <Alert tone="error">
        {error}{' '}
        <button type="button" onClick={() => void reload()} className="btn btn-link p-0 align-baseline">Coba lagi</button>
      </Alert>
    );
  }
  if (!data) return null;

  return (
    <div>
      <div className="app-page-header">
        <div>
          <h1 className="app-page-title">Dashboard</h1>
          <p className="mb-0 small text-muted">Status studio · {monthLabel}</p>
        </div>
        <button type="button" onClick={() => void reload()} className="btn btn-light btn-sm" disabled={refreshing}>
          <RefreshCw /> {refreshing ? 'Memuat…' : 'Muat ulang'}
        </button>
      </div>

      {error ? <div className="mb-3"><Alert tone="warn">Gagal memperbarui data: {error}</Alert></div> : null}

      <div className="row g-3">
        <div className="col-sm-6 col-xl-3">
          <div className="card h-100">
            <div className="card-body">
              <p className="small fw-semibold text-muted d-flex align-items-center gap-2 mb-2"><Radio /> GMV aktual · {monthLabel}</p>
              <p className="num fw-bold mb-1" style={{ fontSize: 24 }}>{formatRupiah(data.period.gmv)}</p>
              <p className="small text-muted mb-1">Sesi selesai · tanpa TMS</p>
              <p className="num small text-warning mb-0">TMS {data.period.tmsOrders} order · {formatRupiah(data.period.tmsGmv)}</p>
            </div>
          </div>
        </div>
        <div className="col-sm-6 col-xl-3">
          <div className="card h-100">
            <div className="card-body">
              <p className="small fw-semibold text-muted d-flex align-items-center gap-2 mb-2"><ShoppingBag /> Pesanan teratribusi · {monthLabel}</p>
              <p className="num fw-bold mb-1" style={{ fontSize: 24 }}>{formatNumber(data.period.orders)}</p>
              <p className="small text-muted mb-0">Pesanan LIVE unik</p>
            </div>
          </div>
        </div>
        <div className="col-sm-6 col-xl-3">
          <Link href="/admin/studio?tab=review" className="card h-100 text-decoration-none text-body d-block">
            <div className="card-body">
              <p className="small fw-semibold text-muted d-flex align-items-center gap-2 mb-2"><AlertTriangle /> Perlu ditinjau</p>
              <p className="num fw-bold mb-1 d-flex align-items-center gap-2" style={{ fontSize: 24 }}>
                {data.decisionCount} <ArrowUpRight />
              </p>
              <p className="small text-muted mb-0">{data.pendingCount} menunggu host</p>
            </div>
          </Link>
        </div>
        <div className="col-sm-6 col-xl-3">
          <Link href="/admin/pesanan?attributed=no" className="card h-100 text-decoration-none text-body d-block">
            <div className="card-body">
              <p className="small fw-semibold text-muted d-flex align-items-center gap-2 mb-2"><ShieldAlert /> Belum terhubung · {monthLabel}</p>
              <p className="num fw-bold mb-1" style={{ fontSize: 24 }}>{data.period.unlinkedCount}</p>
              <p className="small text-muted mb-0">{formatRupiah(data.period.unlinkedGmv)}</p>
            </div>
          </Link>
        </div>
      </div>

      <section aria-label="Status studio" className="row g-3 mt-3">
        {data.studios.map((s) => (
          <div key={s.id} className="col-xl-6">
            <div className="card h-100">
              <div className="card-body pb-0">
                <div className="d-flex align-items-start justify-content-between gap-3">
                  <div>
                    <h2 className="h5 fw-bold mb-1">{s.name}</h2>
                    <p className="num small text-muted mb-0">
                      {String(Math.floor(s.openMinute / 60)).padStart(2, '0')}.{String(s.openMinute % 60).padStart(2, '0')}–{String(Math.floor(s.closeMinute / 60)).padStart(2, '0')}.{String(s.closeMinute % 60).padStart(2, '0')} WIB
                    </p>
                  </div>
                  <span className={STATE_BADGE[s.state]}>{STATE_TEXT[s.state]}</span>
                </div>
              </div>

              {s.activeMain ? (
                <div className="border-top border-bottom bg-body-tertiary px-3 py-3 mt-3">
                  <div className="d-flex align-items-center justify-content-between gap-3">
                    <div>
                      <p className="small fw-semibold mb-1">
                        {s.activeMain.hostName} <span className="fw-normal text-muted">· {s.activeMain.type === 'per_session' ? 'Per Sesi' : 'Fulltime'}</span>
                      </p>
                      <p className="small text-muted mb-0">
                        Mulai <span className="num">{fmtWibTime(s.activeMain.actualStartMs, true)}</span>
                        {s.activeMain.targetEndMs ? <> · target <span className="num">{fmtWibTime(s.activeMain.targetEndMs)}</span></> : null}
                      </p>
                    </div>
                    <p className="num fw-semibold mb-0 text-end" style={{ fontSize: 19 }} aria-label={`Berjalan ${fmtDuration(Math.max(0, now - s.activeMain.actualStartMs))}`}>
                      {fmtDuration(Math.max(0, now - s.activeMain.actualStartMs))}
                    </p>
                  </div>
                  {s.activeMain.activeBackup ? (
                    <p className="small rounded bg-warning-subtle text-warning fw-semibold px-2 py-1 mt-2 mb-0">
                      Backup aktif: {s.activeMain.activeBackup.hostName} sejak <span className="num">{fmtWibTime(s.activeMain.activeBackup.actualStartMs)}</span>
                    </p>
                  ) : null}
                </div>
              ) : (
                <div className="border-top border-bottom bg-body-tertiary px-3 py-3 mt-3 small text-muted">
                  {s.state === 'closed' ? 'Di luar jam operasional.' : 'Tidak ada sesi berjalan.'}
                </div>
              )}

              <div className="row g-0 text-center border-top">
                <div className="col-4 p-3 border-end">
                  <p className="small text-muted mb-1">GMV aktual periode</p>
                  <p className="num fw-semibold mb-1">{formatRupiah(s.period.gmv)}</p>
                  {s.period.tmsOrders > 0 ? <p className="num small text-warning mb-0">TMS {formatRupiah(s.period.tmsGmv)}</p> : null}
                </div>
                <div className="col-4 p-3 border-end">
                  <p className="small text-muted mb-1">Sesi selesai</p>
                  <p className="num fw-semibold mb-0">{s.period.sessionsDone}</p>
                </div>
                <div className="col-4 p-3">
                  <p className="small text-muted mb-1">Belum terhubung</p>
                  <p className="num fw-semibold mb-0">{s.period.unlinkedCount}</p>
                </div>
              </div>
            </div>
          </div>
        ))}
      </section>

      <div className="row g-3 mt-3">
        <section className="col-xl-7">
          <div className="card h-100">
            <div className="card-header d-flex align-items-center justify-content-between gap-2">
              <h2 className="h6 fw-bold mb-0">Perlu ditinjau</h2>
              <Link href="/admin/studio?tab=review" className="btn btn-light btn-sm">Buka antrean</Link>
            </div>
            {data.reviewGroups.length === 0 ? (
              <div className="card-body text-center text-muted py-5">Tidak ada masalah yang menunggu keputusan.</div>
            ) : (
              <div className="list-group list-group-flush">
                {data.reviewGroups.map((g) => (
                  <div key={g.id} className="list-group-item d-flex flex-wrap align-items-center justify-content-between gap-2 py-3">
                    <p className="small mb-0 d-flex align-items-start gap-2">
                      <Users style={{ fontSize: 16 }} className={g.severity === 'decision' ? 'text-danger' : 'text-warning'} />
                      <span>{g.message}</span>
                    </p>
                    <Link href={g.suggestedSessionId ? `/admin/studio?tab=review&session=${g.suggestedSessionId}` : '/admin/studio?tab=review'} className="btn btn-light btn-sm">
                      Buka detail
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="col-xl-5">
          <div className="card h-100">
            <div className="card-header d-flex align-items-center justify-content-between gap-2">
              <div>
                <h2 className="h6 fw-bold mb-0">Impor terakhir</h2>
                <p className="small text-muted mb-0">{monthLabel}</p>
              </div>
              <Link href="/admin/pesanan" className="btn btn-soft-primary btn-sm"><FileSpreadsheet /> Pesanan</Link>
            </div>
            <div className="list-group list-group-flush">
              {data.studios.map((s) => {
                const last = data.lastImportByStudio[s.id];
                return (
                  <div key={s.id} className="list-group-item d-flex align-items-start justify-content-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="small fw-semibold mb-1">{s.name}</p>
                      {last ? (
                        <>
                          <p className="small text-muted mb-1 text-truncate">{last.filename}</p>
                          <p className="small text-muted mb-0 d-flex align-items-center gap-1">
                            <Clock3 style={{ fontSize: 13 }} /> {fmtWibDateTime(last.createdAt)}
                          </p>
                        </>
                      ) : (
                        <p className="small text-muted mb-0">Belum ada impor.</p>
                      )}
                    </div>
                    {last ? <span className="badge bg-secondary-subtle text-secondary flex-shrink-0">+{last.newCount} · ~{last.changedCount}</span> : null}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
