'use client';

import { useEffect, useMemo, useState } from 'react';
import { Archive, Building2, ChevronLeft, ChevronRight, Pencil, Plus, RefreshCw, Save, Settings2, ShieldCheck, Target, Trash2, UserPlus, Users } from '@/components/shared/icons';
import { api, errorMessage } from '@/lib/api-client';
import { usePolling } from '@/components/shared/hooks';
import { useAdminPeriod } from '@/components/admin/admin-period';
import { Alert, Modal, Spinner } from '@/components/shared/ui';
import { AdminUpdateCard } from '@/components/admin/AdminUpdateCard';
import { formatRupiah } from '@/lib/money';
import { fmtWibDateTime, minutesToHhmm } from '@/lib/time';

type SettingsUser = { id: string; username: string; name: string; initials: string; role: string; active: boolean; hasTransactions: boolean; studios: string[] };
type SettingsStudio = {
  id: string;
  name: string;
  openMinute: number;
  closeMinute: number;
  earlyToleranceMin: number;
  lateToleranceMin: number;
  perSessionMinutes: number;
  allowPerSession: boolean;
  allowFulltime: boolean;
  active: boolean;
  hosts: string[];
  hostIds: string[];
};
type SettingsData = {
  users: SettingsUser[];
  studios: SettingsStudio[];
  audits: Array<{ id: number; actorName: string | null; action: string; entity: string; entityId: string | null; detailJson: unknown; createdAt: number }>;
  auditTotal: number;
  auditPage: number;
  auditPageSize: number;
  auditPages: number;
  targetMonth: string;
  targetMonthFinal: boolean;
  targets: Array<{ hostId: string; targetGmv: number }>;
  achievedByHost: Record<string, number>;
  currentUserId: string;
};

const ACTION_LABEL: Record<string, string> = {
  'auth.login': 'Masuk',
  'auth.login_failed': 'Gagal masuk',
  'session.start': 'Mulai sesi',
  'session.stop': 'Selesai live',
  'session.viewers': 'Isi viewers',
  'session.continue': 'Lanjut sesi',
  'session.correct': 'Koreksi sesi',
  'session.delete': 'Hapus sesi',
  'session.create_missed': 'Tambah sesi terlewat',
  'session.verify': 'Verifikasi sesi',
  'session.unverify': 'Batalkan verifikasi',
  'backup.start': 'Mulai backup',
  'backup.stop': 'Selesai backup',
  'backup.admin_end': 'Akhiri backup (admin)',
  'import.commit': 'Proses impor',
  'import.noop': 'Impor identik (no-op)',
  'order.assign_manual': 'Penetapan pesanan manual',
  'report.verify_all': 'Verifikasi massal',
  'report.finalize': 'Finalisasi bulan',
  'report.reopen': 'Buka kembali bulan',
  'report.targets': 'Ubah target host',
  'settings.studio_create': 'Tambah studio',
  'settings.studio_access': 'Ubah akses studio',
  'settings.studio_update': 'Edit studio',
  'settings.user_create': 'Tambah pengguna',
  'settings.user_update': 'Edit pengguna',
  'settings.user_delete': 'Hapus pengguna',
};

const OPEN_OPTIONS = Array.from({ length: 48 }, (_, i) => i * 30);
const CLOSE_OPTIONS = Array.from({ length: 48 }, (_, i) => (i + 1) * 30);

export function AdminSettingsClient() {
  const { month, monthLabel } = useAdminPeriod();
  const [auditPage, setAuditPage] = useState(1);
  const url = useMemo(() => `/api/settings?month=${encodeURIComponent(month)}&auditPage=${auditPage}`, [month, auditPage]);
  const { data, error, loading, reload, refreshing } = usePolling<SettingsData>(url, 0);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editStudio, setEditStudio] = useState<SettingsStudio | null>(null);
  const [editUser, setEditUser] = useState<SettingsUser | null>(null);

  useEffect(() => {
    setNotice(null);
    setActionError(null);
    setEditStudio(null);
    setEditUser(null);
    setAuditPage(1);
  }, [month]);

  return (
    <div>
      <div className="app-page-header">
        <div>
          <h1 className="app-page-title">Pengaturan</h1>
          <p className="mb-0 small text-muted">Periode <span className="fw-semibold text-body">{monthLabel}</span></p>
        </div>
        <button type="button" className="btn btn-light" onClick={() => void reload()} disabled={refreshing}>
          <RefreshCw /> {refreshing ? 'Memuat…' : 'Muat ulang'}
        </button>
      </div>

      {error ? <div className="mb-3"><Alert tone="error">{error}</Alert></div> : null}
      {notice ? <div className="mb-3"><Alert tone="ok">{notice}</Alert></div> : null}
      {actionError ? <div className="mb-3"><Alert tone="error">{actionError}</Alert></div> : null}

      {loading && !data ? (
        <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat pengaturan…</div>
      ) : data ? (
        <div className="d-grid gap-4">
          <TargetsCard
            key={data.targetMonth}
            data={data}
            monthLabel={monthLabel}
            onSaved={(msg) => { setNotice(msg); setActionError(null); void reload(); }}
            onError={(msg) => { setActionError(msg); setNotice(null); }}
          />

          <div className="row g-4">
            <div className="col-xl-6">
              <AddStudioCard
                data={data}
                onDone={(msg) => { setNotice(msg); setActionError(null); void reload(); }}
                onError={(msg) => { setActionError(msg); setNotice(null); }}
              />
            </div>
            <div className="col-xl-6">
              <AddUserCard
                data={data}
                onDone={(msg) => { setNotice(msg); setActionError(null); void reload(); }}
                onError={(msg) => { setActionError(msg); setNotice(null); }}
              />
            </div>
          </div>

          <div className="row g-4">
            {data.studios.map((s) => (
              <div key={s.id} className="col-xl-6">
                <section className="card h-100">
                  <div className="card-body">
                    <div className="d-flex align-items-start justify-content-between gap-3">
                      <div>
                        <h2 className="h6 fw-bold d-flex align-items-center gap-2 mb-1"><Settings2 /> {s.name}</h2>
                        <p className="num small text-muted mb-0">Jam operasional {minutesToHhmm(s.openMinute)}–{minutesToHhmm(s.closeMinute)} WIB</p>
                      </div>
                      <div className="d-flex align-items-center gap-2">
                        <span className={`badge ${s.active ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`}>{s.active ? 'Aktif' : 'Arsip'}</span>
                        <button type="button" className="btn btn-light btn-sm" onClick={() => setEditStudio(s)}><Pencil /> Edit</button>
                      </div>
                    </div>
                    <dl className="row g-3 mt-3 mb-0 small">
                      <div className="col-6"><dt className="small fw-normal text-muted">Tipe aktif</dt><dd className="fw-semibold mb-0">{[s.allowPerSession ? 'Per Sesi' : null, s.allowFulltime ? 'Fulltime' : null].filter(Boolean).join(' & ') || '—'}</dd></div>
                      <div className="col-6"><dt className="small fw-normal text-muted">Durasi slot</dt><dd className="num fw-semibold mb-0">{s.perSessionMinutes} menit</dd></div>
                      <div className="col-6"><dt className="small fw-normal text-muted">Toleransi mulai</dt><dd className="num fw-semibold mb-0">−{s.earlyToleranceMin} menit</dd></div>
                      <div className="col-6"><dt className="small fw-normal text-muted">Toleransi terlambat</dt><dd className="num fw-semibold mb-0">+{s.lateToleranceMin} menit</dd></div>
                    </dl>
                    <div className="mt-3 pt-3 border-top">
                      <p className="small fw-semibold text-muted d-flex align-items-center gap-1 mb-2"><Users /> Host yang diizinkan</p>
                      <div className="d-flex flex-wrap gap-1">
                        {s.hosts.length === 0 ? <span className="small text-muted">Belum ada host.</span> : s.hosts.map((h) => <span key={h} className="badge bg-primary-subtle text-primary">{h}</span>)}
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            ))}
          </div>

          <section className="card overflow-hidden">
            <div className="card-header d-flex align-items-center gap-2"><Users /><h2 className="h6 fw-bold mb-0">Akun dan hak akses</h2></div>
            <div className="table-responsive-wrap">
              <table className="table table-hover align-middle mb-0" style={{ minWidth: 640 }}>
                <thead><tr className="small text-muted"><th>Nama</th><th>Username</th><th>Peran</th><th>Status</th><th>Studio yang diizinkan</th><th className="text-end">Aksi</th></tr></thead>
                <tbody>
                  {data.users.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <span className="d-flex align-items-center gap-2">
                          <span className="avatar avatar-sm"><span className="avatar-title rounded-circle bg-primary-subtle text-primary fw-bold">{u.initials}</span></span>
                          <span className="fw-semibold">{u.name}</span>
                        </span>
                      </td>
                      <td className="num small text-muted">{u.username}</td>
                      <td><span className={`badge ${u.role === 'admin' ? 'bg-primary-subtle text-primary' : 'bg-secondary-subtle text-secondary'}`}>{u.role === 'admin' ? 'Admin' : 'Host'}</span></td>
                      <td>
                        <span className={`badge ${u.active ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`}>{u.active ? 'Aktif' : 'Arsip'}</span>
                        {u.hasTransactions ? <span className="badge bg-warning-subtle text-warning ms-1" title="Punya transaksi">Punya transaksi</span> : null}
                      </td>
                      <td>
                        <span className="d-flex flex-wrap gap-1">
                          {u.studios.length === 0 ? <span className="small text-muted">Belum ada studio</span> : u.studios.map((sid) => <span key={sid} className="badge bg-secondary-subtle text-secondary">{data.studios.find((s) => s.id === sid)?.name ?? sid}</span>)}
                        </span>
                      </td>
                      <td className="text-end"><button type="button" className="btn btn-light btn-sm" onClick={() => setEditUser(u)}><Pencil /> Edit</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <AdminUpdateCard />

          <section className="card overflow-hidden">
            <div className="card-header d-flex flex-wrap align-items-center gap-2">
              <ShieldCheck />
              <h2 className="h6 fw-bold mb-0">Jejak audit</h2>
              <span className="small text-muted">
                {data.auditTotal === 0 ? 'Belum ada aktivitas' : `Menampilkan ${(data.auditPage - 1) * data.auditPageSize + 1}–${Math.min(data.auditTotal, data.auditPage * data.auditPageSize)} dari ${data.auditTotal} kejadian`}
              </span>
            </div>
            {data.audits.length === 0 ? (
              <p className="px-4 py-5 mb-0 text-center small text-muted">Belum ada aktivitas.</p>
            ) : (
              <div className="table-responsive-wrap">
                <table className="table table-hover align-middle mb-0" style={{ minWidth: 760 }}>
                  <thead><tr className="small text-muted"><th>Waktu</th><th>Aktor</th><th>Aksi</th><th>Objek</th><th>Detail</th></tr></thead>
                  <tbody>
                    {data.audits.map((a) => (
                      <tr key={a.id}>
                        <td className="num small text-nowrap">{fmtWibDateTime(a.createdAt)}</td>
                        <td className="small">{a.actorName ?? 'Sistem'}</td>
                        <td className="small fw-medium">{ACTION_LABEL[a.action] ?? a.action}</td>
                        <td className="num small text-muted">{a.entity}{a.entityId ? ` #${a.entityId}` : ''}</td>
                        <td className="small text-muted" style={{ maxWidth: 360 }}><span className="d-inline-block text-truncate w-100" title={a.detailJson ? JSON.stringify(a.detailJson) : undefined}>{a.detailJson ? JSON.stringify(a.detailJson) : '—'}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.auditPages > 1 ? (
              <div className="card-footer d-flex flex-wrap align-items-center justify-content-between gap-2 small">
                <span className="text-muted">Halaman {data.auditPage} dari {data.auditPages}</span>
                <div className="d-flex gap-2">
                  <button type="button" className="btn btn-light btn-sm" onClick={() => setAuditPage(data.auditPage - 1)} disabled={data.auditPage <= 1 || loading} aria-label="Halaman audit sebelumnya"><ChevronLeft /> Sebelumnya</button>
                  <button type="button" className="btn btn-light btn-sm" onClick={() => setAuditPage(data.auditPage + 1)} disabled={data.auditPage >= data.auditPages || loading} aria-label="Halaman audit berikutnya">Berikutnya <ChevronRight /></button>
                </div>
              </div>
            ) : null}
          </section>

          <StudioEditModal
            studio={editStudio}
            users={data.users.filter((u) => u.active)}
            onClose={() => setEditStudio(null)}
            onDone={(msg) => { setEditStudio(null); setNotice(msg); setActionError(null); void reload(); }}
            onError={(msg) => { setActionError(msg); setNotice(null); }}
          />
          <UserEditModal
            user={editUser}
            studios={data.studios.filter((st) => st.active)}
            currentUserId={data.currentUserId}
            onClose={() => setEditUser(null)}
            onDone={(msg) => { setEditUser(null); setNotice(msg); setActionError(null); void reload(); }}
            onError={(msg) => { setActionError(msg); setNotice(null); }}
          />
        </div>
      ) : null}
    </div>
  );
}

function TargetsCard({ data, monthLabel, onSaved, onError }: { data: SettingsData; monthLabel: string; onSaved: (msg: string) => void; onError: (msg: string) => void }) {
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const u of data.users) {
      const t = data.targets.find((x) => x.hostId === u.id);
      next[u.id] = t ? String(t.targetGmv) : '';
    }
    setInputs(next);
    setLocalError(null);
  }, [data]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setLocalError(null);
    const targets: Array<{ hostId: string; targetGmv: number | null }> = [];
    for (const u of data.users) {
      if (!u.active) continue;
      const raw = (inputs[u.id] ?? '').replace(/[^\d]/g, '');
      if (raw === '') targets.push({ hostId: u.id, targetGmv: null });
      else {
        const n = Number(raw);
        if (!Number.isSafeInteger(n) || n < 0) {
          setLocalError(`Target untuk ${u.name} tidak valid.`);
          return;
        }
        targets.push({ hostId: u.id, targetGmv: n });
      }
    }
    setBusy(true);
    try {
      await api('/api/settings/targets', { method: 'PUT', body: JSON.stringify({ month: data.targetMonth, targets }) });
      onSaved(`Target ${data.targetMonth} tersimpan.`);
    } catch (err) {
      const msg = errorMessage(err);
      setLocalError(msg);
      onError(msg);
    } finally {
      setBusy(false);
    }
  }

  const activeUsers = data.users.filter((u) => u.active);
  return (
    <section className="card overflow-hidden" aria-label="Target GMV per host">
      <div className="card-header d-flex flex-wrap align-items-end justify-content-between gap-2">
        <div>
          <h2 className="h6 fw-bold d-flex align-items-center gap-2 mb-1"><Target className="text-primary" /> Target GMV per host</h2>
          <p className="small text-muted mb-0">Rp · GMV aktual tanpa TMS</p>
        </div>
        <div className="rounded border bg-body-tertiary px-3 py-2 text-end">
          <p className="small fw-semibold text-muted text-uppercase mb-0">Bulan target</p>
          <p className="num small fw-bold mb-0">{monthLabel}</p>
          <p className="small text-muted mb-0">ubah di header</p>
        </div>
      </div>
      <form onSubmit={save}>
        {localError ? <div className="p-3"><Alert tone="error">{localError}</Alert></div> : null}
        {data.targetMonthFinal ? <div className="p-3"><Alert tone="warn">Bulan {data.targetMonth} sudah final. Buka kembali bulan tersebut di halaman Laporan sebelum mengubah target.</Alert></div> : null}
        <div className="table-responsive-wrap">
          <table className="table table-hover align-middle mb-0" style={{ minWidth: 760 }}>
            <thead><tr className="small text-muted"><th>Host</th><th>Peran</th><th className="text-end">GMV aktual bulan ini</th><th className="text-end">Target GMV (tanpa TMS)</th><th className="text-end">Capaian</th></tr></thead>
            <tbody>
              {activeUsers.map((u) => {
                const raw = inputs[u.id] ?? '';
                const target = raw === '' ? null : Number(raw);
                const achieved = data.achievedByHost[u.id] ?? 0;
                const pct = target && target > 0 ? Math.round((achieved / target) * 1000) / 10 : null;
                return (
                  <tr key={u.id}>
                    <td>
                      <span className="d-flex align-items-center gap-2">
                        <span className="avatar avatar-sm"><span className="avatar-title rounded-circle bg-primary-subtle text-primary fw-bold">{u.initials}</span></span>
                        <span><span className="d-block fw-semibold">{u.name}</span><span className="num d-block small text-muted">{u.username}</span></span>
                      </span>
                    </td>
                    <td><span className={`badge ${u.role === 'admin' ? 'bg-primary-subtle text-primary' : 'bg-secondary-subtle text-secondary'}`}>{u.role === 'admin' ? 'Admin' : 'Host'}</span></td>
                    <td className="num text-end text-nowrap">{formatRupiah(achieved)}</td>
                    <td className="text-end">
                      <div className="d-inline-flex align-items-center gap-2" style={{ width: 220 }}>
                        <span className="small text-muted">Rp</span>
                        <input
                          aria-label={`Target GMV ${u.name}`}
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1}
                          className="form-control num text-end"
                          placeholder="Tanpa target"
                          value={inputs[u.id] ?? ''}
                          disabled={data.targetMonthFinal}
                          onChange={(e) => setInputs((prev) => ({ ...prev, [u.id]: e.target.value }))}
                        />
                      </div>
                    </td>
                    <td className="num text-end text-nowrap">
                      {pct === null ? <span className="small text-muted">{target === 0 ? 'Target 0' : '—'}</span> : <span className={`fw-semibold ${pct >= 100 ? 'text-success' : pct >= 60 ? 'text-body' : 'text-warning'}`}>{pct}%</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="card-footer d-flex flex-wrap align-items-center justify-content-between gap-2">
          <p className="small text-muted mb-0">Kosongkan untuk menghapus target.</p>
          <button type="submit" className="btn btn-primary" disabled={busy || data.targetMonthFinal}>{busy ? <Spinner /> : <Save />} Simpan Target</button>
        </div>
      </form>
    </section>
  );
}

function AddStudioCard({ data, onDone, onError }: { data: SettingsData; onDone: (msg: string) => void; onError: (msg: string) => void }) {
  const [name, setName] = useState('');
  const [openMinute, setOpenMinute] = useState(480);
  const [closeMinute, setCloseMinute] = useState(1080);
  const [perSession, setPerSession] = useState('60');
  const [early, setEarly] = useState('10');
  const [late, setLate] = useState('15');
  const [allowPerSession, setAllowPerSession] = useState(true);
  const [allowFulltime, setAllowFulltime] = useState(true);
  const [hostIds, setHostIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const activeUsers = data.users.filter((u) => u.active);

  function toggle(id: string) {
    setHostIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api('/api/settings/studios', {
        method: 'POST',
        body: JSON.stringify({ name, openMinute, closeMinute, perSessionMinutes: Number(perSession), earlyToleranceMin: Number(early), lateToleranceMin: Number(late), allowPerSession, allowFulltime, hostIds }),
      });
      onDone(`Studio ${name.trim()} ditambahkan.`);
      setName('');
      setPerSession('60');
      setEarly('10');
      setLate('15');
      setOpenMinute(480);
      setCloseMinute(1080);
      setAllowPerSession(true);
      setAllowFulltime(true);
      setHostIds([]);
    } catch (e2) {
      const msg = errorMessage(e2);
      setErr(msg);
      onError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card h-100" aria-label="Tambah studio">
      <div className="card-body">
        <h2 className="h6 fw-bold d-flex align-items-center gap-2 mb-1"><Building2 className="text-primary" /> Tambah studio</h2>
        <p className="small text-muted mb-3">Langsung tampil di beranda host.</p>
        <form onSubmit={submit} noValidate className="d-grid gap-3">
          {err ? <Alert tone="error">{err}</Alert> : null}
          <div>
            <label htmlFor="new-studio-name" className="form-label">Nama studio</label>
            <input id="new-studio-name" className="form-control" placeholder="mis. Gaming" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="row g-3">
            <div className="col-sm-6">
              <label htmlFor="new-studio-open" className="form-label">Jam buka (WIB)</label>
              <select id="new-studio-open" className="form-select num" value={openMinute} onChange={(e) => setOpenMinute(Number(e.target.value))}>
                {OPEN_OPTIONS.map((m) => <option key={m} value={m}>{minutesToHhmm(m)}</option>)}
              </select>
            </div>
            <div className="col-sm-6">
              <label htmlFor="new-studio-close" className="form-label">Jam tutup (WIB)</label>
              <select id="new-studio-close" className="form-select num" value={closeMinute} onChange={(e) => setCloseMinute(Number(e.target.value))}>
                {CLOSE_OPTIONS.map((m) => <option key={m} value={m}>{m === 1440 ? '24.00' : minutesToHhmm(m)}</option>)}
              </select>
            </div>
            <div className="col-sm-6">
              <label htmlFor="new-studio-dur" className="form-label">Durasi slot Per Sesi (menit)</label>
              <input id="new-studio-dur" type="number" min={15} max={240} step={5} className="form-control num" value={perSession} onChange={(e) => setPerSession(e.target.value)} />
            </div>
            <div className="col-sm-6">
              <div className="row g-2">
                <div className="col-6">
                  <label htmlFor="new-studio-early" className="form-label">Toleransi awal</label>
                  <input id="new-studio-early" type="number" min={0} max={240} className="form-control num" value={early} onChange={(e) => setEarly(e.target.value)} />
                </div>
                <div className="col-6">
                  <label htmlFor="new-studio-late" className="form-label">Toleransi terlambat</label>
                  <input id="new-studio-late" type="number" min={0} max={240} className="form-control num" value={late} onChange={(e) => setLate(e.target.value)} />
                </div>
              </div>
            </div>
          </div>
          <fieldset>
            <legend className="form-label">Tipe live yang diizinkan</legend>
            <div className="d-flex flex-wrap gap-3">
              <label className="form-check d-flex align-items-center gap-2"><input type="checkbox" className="form-check-input mt-0" checked={allowPerSession} onChange={(e) => setAllowPerSession(e.target.checked)} /> Per Sesi</label>
              <label className="form-check d-flex align-items-center gap-2"><input type="checkbox" className="form-check-input mt-0" checked={allowFulltime} onChange={(e) => setAllowFulltime(e.target.checked)} /> Fulltime</label>
            </div>
          </fieldset>
          <fieldset>
            <legend className="form-label">Host yang diizinkan</legend>
            <div className="d-flex flex-wrap gap-3">
              {activeUsers.map((u) => (
                <label key={u.id} className="form-check d-flex align-items-center gap-2">
                  <input type="checkbox" className="form-check-input mt-0" checked={hostIds.includes(u.id)} onChange={() => toggle(u.id)} />
                  {u.name}{u.role === 'admin' ? <span className="small text-muted">(admin)</span> : null}
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <Spinner /> : <Plus />} Tambah Studio</button>
        </form>
      </div>
    </section>
  );
}

function AddUserCard({ data, onDone, onError }: { data: SettingsData; onDone: (msg: string) => void; onError: (msg: string) => void }) {
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'host' | 'admin'>('host');
  const [studioIds, setStudioIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function toggle(id: string) {
    setStudioIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api('/api/settings/users', { method: 'POST', body: JSON.stringify({ name, username, password, role, studioIds }) });
      onDone(`Pengguna ${name.trim()} ditambahkan.`);
      setName('');
      setUsername('');
      setPassword('');
      setRole('host');
      setStudioIds([]);
    } catch (e2) {
      const msg = errorMessage(e2);
      setErr(msg);
      onError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card h-100" aria-label="Tambah pengguna">
      <div className="card-body">
        <h2 className="h6 fw-bold d-flex align-items-center gap-2 mb-1"><UserPlus className="text-primary" /> Tambah pengguna dan peran</h2>
        <p className="small text-muted mb-3">Admin juga bisa mengambil sesi.</p>
        <form onSubmit={submit} noValidate className="d-grid gap-3">
          {err ? <Alert tone="error">{err}</Alert> : null}
          <div className="row g-3">
            <div className="col-sm-6">
              <label htmlFor="new-user-name" className="form-label">Nama lengkap</label>
              <input id="new-user-name" className="form-control" placeholder="mis. Dinda" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="col-sm-6">
              <label htmlFor="new-user-username" className="form-label">Username</label>
              <input id="new-user-username" className="form-control num" placeholder="mis. dinda" autoCapitalize="none" spellCheck={false} maxLength={32} value={username} onChange={(e) => setUsername(e.target.value)} />
            </div>
            <div className="col-sm-6">
              <label htmlFor="new-user-password" className="form-label">Kata sandi awal</label>
              <input id="new-user-password" type="password" className="form-control" placeholder="minimal 8 karakter" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="col-sm-6">
              <label htmlFor="new-user-role" className="form-label">Peran</label>
              <select id="new-user-role" className="form-select" value={role} onChange={(e) => setRole(e.target.value as 'host' | 'admin')}>
                <option value="host">Host</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>
          <fieldset>
            <legend className="form-label">Akses studio</legend>
            <div className="d-flex flex-wrap gap-3">
              {data.studios.filter((s) => s.active).map((s) => (
                <label key={s.id} className="form-check d-flex align-items-center gap-2">
                  <input type="checkbox" className="form-check-input mt-0" checked={studioIds.includes(s.id)} onChange={() => toggle(s.id)} />
                  {s.name}
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <Spinner /> : <UserPlus />} Tambah Pengguna</button>
        </form>
      </div>
    </section>
  );
}

function StudioEditModal({ studio, users, onClose, onDone, onError }: { studio: SettingsStudio | null; users: SettingsUser[]; onClose: () => void; onDone: (msg: string) => void; onError: (msg: string) => void }) {
  const [name, setName] = useState('');
  const [openMinute, setOpenMinute] = useState(480);
  const [closeMinute, setCloseMinute] = useState(1080);
  const [perSession, setPerSession] = useState('60');
  const [early, setEarly] = useState('10');
  const [late, setLate] = useState('15');
  const [allowPerSession, setAllowPerSession] = useState(true);
  const [allowFulltime, setAllowFulltime] = useState(true);
  const [active, setActive] = useState(true);
  const [hostIds, setHostIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!studio) return;
    setName(studio.name);
    setOpenMinute(studio.openMinute);
    setCloseMinute(studio.closeMinute);
    setPerSession(String(studio.perSessionMinutes));
    setEarly(String(studio.earlyToleranceMin));
    setLate(String(studio.lateToleranceMin));
    setAllowPerSession(studio.allowPerSession);
    setAllowFulltime(studio.allowFulltime);
    setActive(studio.active);
    setHostIds(studio.hostIds);
    setErr(null);
    setBusy(false);
  }, [studio]);

  function toggle(id: string) {
    setHostIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!studio) return;
    setErr(null);
    setBusy(true);
    try {
      await api(`/api/settings/studios/${studio.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name, openMinute, closeMinute, perSessionMinutes: Number(perSession), earlyToleranceMin: Number(early), lateToleranceMin: Number(late), allowPerSession, allowFulltime, active, hostIds }),
      });
      onDone(`Studio ${name.trim()} diperbarui.`);
    } catch (e2) {
      const msg = errorMessage(e2);
      setErr(msg);
      onError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={studio !== null}
      onClose={() => (busy ? undefined : onClose())}
      title={studio ? `Edit studio · ${studio.name}` : 'Edit studio'}
      description="Berlaku untuk sesi baru."
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-light" onClick={onClose} disabled={busy}>Batal</button>
          <button type="submit" form="studio-edit-form" className="btn btn-primary" disabled={busy}>{busy ? <Spinner /> : <Save />} Simpan Perubahan</button>
        </>
      }
    >
      <form id="studio-edit-form" onSubmit={submit} noValidate className="d-grid gap-3">
        {err ? <Alert tone="error">{err}</Alert> : null}
        <div>
          <label htmlFor="edit-studio-name" className="form-label">Nama studio</label>
          <input id="edit-studio-name" className="form-control" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="row g-3">
          <div className="col-sm-6">
            <label htmlFor="edit-studio-open" className="form-label">Jam buka (WIB)</label>
            <select id="edit-studio-open" className="form-select num" value={openMinute} onChange={(e) => setOpenMinute(Number(e.target.value))}>
              {OPEN_OPTIONS.map((m) => <option key={m} value={m}>{minutesToHhmm(m)}</option>)}
            </select>
          </div>
          <div className="col-sm-6">
            <label htmlFor="edit-studio-close" className="form-label">Jam tutup (WIB)</label>
            <select id="edit-studio-close" className="form-select num" value={closeMinute} onChange={(e) => setCloseMinute(Number(e.target.value))}>
              {CLOSE_OPTIONS.map((m) => <option key={m} value={m}>{m === 1440 ? '24.00' : minutesToHhmm(m)}</option>)}
            </select>
          </div>
          <div className="col-sm-6">
            <label htmlFor="edit-studio-dur" className="form-label">Durasi slot Per Sesi (menit)</label>
            <input id="edit-studio-dur" type="number" min={15} max={240} step={5} className="form-control num" value={perSession} onChange={(e) => setPerSession(e.target.value)} />
          </div>
          <div className="col-sm-6">
            <div className="row g-2">
              <div className="col-6">
                <label htmlFor="edit-studio-early" className="form-label">Toleransi awal</label>
                <input id="edit-studio-early" type="number" min={0} max={240} className="form-control num" value={early} onChange={(e) => setEarly(e.target.value)} />
              </div>
              <div className="col-6">
                <label htmlFor="edit-studio-late" className="form-label">Toleransi terlambat</label>
                <input id="edit-studio-late" type="number" min={0} max={240} className="form-control num" value={late} onChange={(e) => setLate(e.target.value)} />
              </div>
            </div>
          </div>
        </div>
        <fieldset>
          <legend className="form-label">Tipe live yang diizinkan</legend>
          <div className="d-flex flex-wrap gap-3">
            <label className="form-check d-flex align-items-center gap-2"><input type="checkbox" className="form-check-input mt-0" checked={allowPerSession} onChange={(e) => setAllowPerSession(e.target.checked)} /> Per Sesi</label>
            <label className="form-check d-flex align-items-center gap-2"><input type="checkbox" className="form-check-input mt-0" checked={allowFulltime} onChange={(e) => setAllowFulltime(e.target.checked)} /> Fulltime</label>
          </div>
        </fieldset>
        <fieldset>
          <legend className="form-label">Host yang diizinkan</legend>
          <div className="d-flex flex-wrap gap-3">
            {users.map((u) => (
              <label key={u.id} className="form-check d-flex align-items-center gap-2">
                <input type="checkbox" className="form-check-input mt-0" checked={hostIds.includes(u.id)} onChange={() => toggle(u.id)} />
                {u.name}{u.role === 'admin' ? <span className="small text-muted">(admin)</span> : null}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="rounded border bg-body-tertiary p-3">
          <label className="form-check d-flex align-items-start gap-2 mb-0">
            <input type="checkbox" className="form-check-input mt-1" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span><span className="d-block fw-semibold">Studio aktif</span><span className="d-block small text-muted">Sembunyikan dari beranda host.</span></span>
          </label>
        </div>
      </form>
    </Modal>
  );
}

function UserEditModal({ user, studios, currentUserId, onClose, onDone, onError }: { user: SettingsUser | null; studios: SettingsStudio[]; currentUserId: string; onClose: () => void; onDone: (msg: string) => void; onError: (msg: string) => void }) {
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<'host' | 'admin'>('host');
  const [active, setActive] = useState(true);
  const [password, setPassword] = useState('');
  const [studioIds, setStudioIds] = useState<string[]>([]);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!user) return;
    setName(user.name);
    setUsername(user.username);
    setRole(user.role === 'admin' ? 'admin' : 'host');
    setActive(user.active);
    setPassword('');
    setStudioIds(user.studios.filter((id) => studios.some((st) => st.id === id)));
    setErr(null);
    setBusy(null);
    setConfirmDelete(false);
  }, [user, studios]);

  const isSelf = user?.id === currentUserId;
  function toggle(id: string) {
    setStudioIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setErr(null);
    setBusy('save');
    try {
      const res = await api<{ sessionsRevoked: boolean }>(`/api/settings/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name, username, role, active, password: password ? password : undefined, studioIds }),
      });
      if (res.sessionsRevoked && isSelf) {
        window.location.href = '/login';
        return;
      }
      onDone(`Pengguna ${name.trim()} diperbarui.${res.sessionsRevoked ? ' Sesi login dicabut.' : ''}`);
    } catch (e2) {
      const msg = errorMessage(e2);
      setErr(msg);
      onError(msg);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!user) return;
    setErr(null);
    setBusy('delete');
    try {
      await api(`/api/settings/users/${user.id}`, { method: 'DELETE' });
      onDone(`Pengguna ${user.name} dihapus.`);
    } catch (e2) {
      const msg = errorMessage(e2);
      setErr(msg);
      setConfirmDelete(false);
      onError(msg);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      open={user !== null}
      onClose={() => (busy ? undefined : onClose())}
      title={user ? `Edit pengguna · ${user.name}` : 'Edit pengguna'}
      description="Data, peran, status, sandi, dan akses studio."
      size="lg"
      footer={
        <>
          {user && !isSelf && !user.hasTransactions ? (
            confirmDelete ? (
              <>
                <span className="me-auto small text-danger">Hapus permanen pengguna ini?</span>
                <button type="button" className="btn btn-light" onClick={() => setConfirmDelete(false)} disabled={busy !== null}>Batal</button>
                <button type="button" className="btn btn-danger" onClick={remove} disabled={busy !== null}>{busy === 'delete' ? <Spinner /> : <Trash2 />} Ya, Hapus</button>
              </>
            ) : (
              <button type="button" className="btn btn-danger me-auto" onClick={() => setConfirmDelete(true)} disabled={busy !== null}><Trash2 /> Hapus Pengguna</button>
            )
          ) : (
            <span className="me-auto small text-muted">{isSelf ? 'Akun sendiri tidak dapat dihapus.' : 'Punya transaksi — arsipkan saja.'}</span>
          )}
          <button type="button" className="btn btn-light" onClick={onClose} disabled={busy !== null}>Batal</button>
          <button type="submit" form="user-edit-form" className="btn btn-primary" disabled={busy !== null}>{busy === 'save' ? <Spinner /> : <Save />} Simpan Perubahan</button>
        </>
      }
    >
      <form id="user-edit-form" onSubmit={submit} noValidate className="d-grid gap-3">
        {err ? <Alert tone="error">{err}</Alert> : null}
        <div className="row g-3">
          <div className="col-sm-6">
            <label htmlFor="edit-user-name" className="form-label">Nama lengkap</label>
            <input id="edit-user-name" className="form-control" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="col-sm-6">
            <label htmlFor="edit-user-username" className="form-label">Username</label>
            <input id="edit-user-username" className="form-control num" autoCapitalize="none" spellCheck={false} maxLength={32} value={username} onChange={(e) => setUsername(e.target.value)} />
          </div>
          <div className="col-sm-6">
            <label htmlFor="edit-user-role" className="form-label">Peran</label>
            <select id="edit-user-role" className="form-select" value={role} disabled={isSelf} onChange={(e) => setRole(e.target.value as 'host' | 'admin')}>
              <option value="host">Host</option>
              <option value="admin">Admin</option>
            </select>
            {isSelf ? <p className="form-text mb-0">Peran akun sendiri tidak dapat diturunkan.</p> : null}
          </div>
          <div className="col-sm-6">
            <label htmlFor="edit-user-status" className="form-label">Status</label>
            <select id="edit-user-status" className="form-select" value={active ? 'active' : 'archived'} disabled={isSelf} onChange={(e) => setActive(e.target.value === 'active')}>
              <option value="active">Aktif</option>
              <option value="archived">Arsip (tidak bisa masuk)</option>
            </select>
            {isSelf ? <p className="form-text mb-0">Akun sendiri tidak dapat diarsipkan.</p> : null}
          </div>
          <div className="col-12">
            <label htmlFor="edit-user-password" className="form-label">Kata sandi baru (opsional)</label>
            <input id="edit-user-password" type="password" className="form-control" autoComplete="new-password" placeholder="Kosongkan jika tidak diubah" value={password} onChange={(e) => setPassword(e.target.value)} />
            <p className="form-text mb-0">Minimal 8 karakter · mencabut semua sesi login{isSelf ? ', termasuk sesi ini' : ''}.</p>
          </div>
        </div>
        <fieldset>
          <legend className="form-label">Akses studio</legend>
          <div className="d-flex flex-wrap gap-3">
            {studios.map((s) => (
              <label key={s.id} className="form-check d-flex align-items-center gap-2">
                <input type="checkbox" className="form-check-input mt-0" checked={studioIds.includes(s.id)} onChange={() => toggle(s.id)} />
                {s.name}
              </label>
            ))}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
