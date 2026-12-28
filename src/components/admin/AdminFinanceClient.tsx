'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAdminPeriod } from '@/components/admin/admin-period';
import { usePolling } from '@/components/shared/hooks';
import { Alert, Modal, Spinner } from '@/components/shared/ui';
import { formatRupiah } from '@/lib/money';

type Account = { id: number; name: string; bankName: string; openingMonth: string; openingBalance: number; endBalance: number; statementBalance: number | null; difference: number | null };
type Studio = { id: string; name: string };
type FinanceOrder = { orderId: string; skuId: string; studioId: string | null; studioName: string | null; productName: string; statusClass: string; carriedFromPreviousMonth: boolean; estCommissionStandard: number | null; estCommissionAds: number | null; estBonus: number | null; commissionStandard: number | null; commissionAds: number | null; totalIncome: number | null; orderTimeMs: number; settlementTimeMs: number | null };
type Finance = {
  commissionGroups: { key: 'pending' | 'paid' | 'tms' | 'review'; count: number; missing: number; amount: number | null }[];
  priorPending: { count: number; missing: number; amount: number };
  month: string; status: string; lastUpdatedAt: number | null; issues: string[]; studios: Studio[];
  bank: { accounts: Account[]; opening: number | null; received: number; expenses: number; end: number | null };
  profit: number | null;
  commissions: { studios: { studioId: string; studioName: string; pending: number; available: number; transferring: number; total: number; confirmedOpening: boolean }[]; total: number; estimated: boolean };
  assets: { rows: { id: number; name: string; category: string; ownership: string; supplierId?: number | null; supplierName?: string | null; inventoryRef: string | null; bookValue: number | null; isRented: boolean; acquiredAt: number; disposedAt: number | null; note: string | null }[]; fixedValue: number; sampleValue: number; missingValues: number; withoutCommission: number | null; estimatedTotal: number | null };
  withdrawals: { id: number; reference: string; studioId: string; studioName: string; accountId: number; accountName: string; gross: number; fee: number; net: number; status: string; requestedAt: number; receivedAt: number | null; note: string | null }[];
  expenses: { id: number; paidAt: number; category: string; studioId: string | null; studioName: string | null; accountId: number; accountName: string; amount: number; note: string | null }[];
  movements: { id: number; kind: string; amount: number; occurredAt: number; note: string }[];
  orders: FinanceOrder[];
};
type FinanceOrders = { orders: FinanceOrder[]; orderPage: number; orderPages: number; orderTotal: number };
type Tab = 'Ringkasan' | 'Komisi' | 'Pencairan' | 'Operasional' | 'Aset';
type FormKind = 'account' | 'commission' | 'withdrawal' | 'withdrawalStatus' | 'expense' | 'asset' | 'movement' | 'reconcile';
type FormState = { kind: FormKind; id?: number };

const tabs: Tab[] = ['Ringkasan', 'Komisi', 'Pencairan', 'Operasional', 'Aset'];
const fmt = (value: number | null) => (value === null ? 'Data belum lengkap' : formatRupiah(value));
const date = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const inputDate = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 16);
const msFromWib = (value: string) => Date.parse(`${value}:00+07:00`);

export function AdminFinanceClient() {
  const { month, monthLabel } = useAdminPeriod();
  const [tab, setTab] = useState<Tab>('Ringkasan');
  const [studio, setStudio] = useState('all');
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [orderPage, setOrderPage] = useState(1);
  const [form, setForm] = useState<FormState | null>(null);
  const [closing, setClosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const { data: d, error, loading, reload, refreshing } = usePolling<Finance>(`/api/finance?month=${encodeURIComponent(month)}&studio=${encodeURIComponent(studio)}`, 0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const ordersUrl = useMemo(() => {
    const p = new URLSearchParams();
    p.set('month', month);
    p.set('studio', studio);
    p.set('status', status);
    p.set('q', debouncedSearch);
    p.set('page', String(orderPage));
    return `/api/finance/orders?${p.toString()}`;
  }, [month, studio, status, debouncedSearch, orderPage]);
  const ordersQuery = usePolling<FinanceOrders>(ordersUrl, 0);
  useEffect(() => { setOrderPage(1); }, [month, studio, status, debouncedSearch]);

  const orders = ordersQuery.data?.orders ?? [];
  const orderPageData = ordersQuery.data?.orderPage ?? orderPage;
  const orderPages = ordersQuery.data?.orderPages ?? 1;
  const orderTotal = ordersQuery.data?.orderTotal ?? 0;
  const reloadAll = async () => { await Promise.all([reload(), ordersQuery.reload()]); };

  const commissionOf = (o: FinanceOrder) => o.totalIncome ?? (o.commissionStandard !== null || o.commissionAds !== null ? (o.commissionStandard ?? 0) + (o.commissionAds ?? 0) : o.estCommissionStandard !== null || o.estCommissionAds !== null || o.estBonus !== null ? (o.estCommissionStandard ?? 0) + (o.estCommissionAds ?? 0) + (o.estBonus ?? 0) : null);
  const commissionGroups = (d?.commissionGroups ?? []).filter((g) => g.key !== 'review' || g.count > 0).sort((a, b) => ['pending', 'tms', 'paid', 'review'].indexOf(a.key) - ['pending', 'tms', 'paid', 'review'].indexOf(b.key));
  const priorPending = d?.priorPending ?? { count: 0, missing: 0, amount: 0 };
  const priorPendingAmount = priorPending.amount;
  const open = (kind: FormKind, id?: number) => { setForm({ kind, id }); setFormError(''); };

  const action = async (payload: Record<string, unknown>) => {
    setSaving(true);
    setFormError('');
    try {
      const response = await fetch('/api/finance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? result.message ?? 'Gagal menyimpan data.');
      setForm(null);
      await reloadAll();
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Gagal menyimpan data.');
    } finally {
      setSaving(false);
    }
  };

  const finalize = async () => {
    setSaving(true);
    setFormError('');
    try {
      const response = await fetch('/api/reports/finalize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'finalize', month }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? result.message ?? 'Tutup buku gagal.');
      setClosing(false);
      await reloadAll();
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Tutup buku gagal.');
    } finally {
      setSaving(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form) return;
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const str = (name: string) => String(values[name] ?? '');
    const number = (name: string) => Number(values[name] ?? 0);
    const nullable = (name: string) => str(name) || null;
    const timestamp = (name: string) => msFromWib(str(name));
    const accountId = number('accountId');
    const note = nullable('note');
    let payload: Record<string, unknown>;
    switch (form.kind) {
      case 'account': payload = { action: 'account.create', name: str('name'), bankName: str('bankName'), accountHint: nullable('accountHint'), openingMonth: str('openingMonth'), openingBalance: number('openingBalance') }; break;
      case 'commission': payload = { action: 'commissionOpening.save', studioId: str('studioId'), openingMonth: str('openingMonth'), pending: number('pending'), available: number('available'), transferring: number('transferring'), note }; break;
      case 'withdrawal': payload = { action: 'withdrawal.create', reference: str('reference'), studioId: str('studioId'), accountId, gross: number('gross'), fee: number('fee'), requestedAt: timestamp('requestedAt'), note }; break;
      case 'withdrawalStatus': payload = { action: 'withdrawal.status', id: form.id, status: str('status'), receivedAt: str('status') === 'received' ? timestamp('receivedAt') : null, note }; break;
      case 'expense': payload = { action: form.id ? 'expense.correct' : 'expense.create', ...(form.id ? { id: form.id, reason: str('reason') } : {}), paidAt: timestamp('paidAt'), category: str('category'), studioId: nullable('studioId'), accountId, amount: number('amount'), note }; break;
      case 'asset': payload = { action: form.id ? 'asset.correct' : 'asset.create', ...(form.id ? { id: form.id, disposedAt: nullable('disposedAt') ? timestamp('disposedAt') : null, reason: str('reason') } : { acquiredAt: timestamp('acquiredAt') }), name: str('name'), category: str('category'), ownership: str('ownership'), inventoryRef: nullable('inventoryRef'), bookValue: str('bookValue') === '' ? null : number('bookValue'), isRented: values.isRented === 'on', note }; break;
      case 'movement': payload = { action: 'movement.create', kind: str('kind'), fromAccountId: nullable('fromAccountId') ? number('fromAccountId') : null, toAccountId: nullable('toAccountId') ? number('toAccountId') : null, amount: number('amount'), occurredAt: timestamp('occurredAt'), note: str('note') }; break;
      case 'reconcile': payload = { action: 'reconciliation.save', month, accountId, statementBalance: number('statementBalance') }; break;
    }
    void action(payload);
  };

  const accountOptions = d?.bank.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.bankName}</option>);
  const studioOptions = d?.studios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>);
  const selectedWithdrawal = d?.withdrawals.find((w) => w.id === form?.id);
  const selectedExpense = d?.expenses.find((e) => e.id === form?.id);
  const selectedAsset = d?.assets.rows.find((a) => a.id === form?.id);
  const button = (label: string, kind: FormKind, id?: number) => <button type="button" className="btn btn-light btn-sm" onClick={() => open(kind, id)}>{label}</button>;
  const statusLabel: Record<string, string> = { final: 'Final', reopened: 'Dibuka kembali', awaiting_finalization: 'Menunggu finalisasi', running: 'Berjalan' };
  const reportStatusLabel: Record<string, string> = { pending: 'Pending', paid: 'Cair TikTok', tms: 'TMS', review: 'Perlu tinjau' };

  return (
    <div>
      <div className="app-page-header">
        <div>
          <h1 className="app-page-title">Keuangan</h1>
          <p className="mb-0 small text-muted">{monthLabel} · {d ? statusLabel[d.status] ?? d.status : '—'} · Diperbarui {date(d?.lastUpdatedAt ?? null)}</p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <button type="button" className="btn btn-light" onClick={() => void reloadAll()} disabled={refreshing}>Muat ulang</button>
          <button type="button" className="btn btn-light" onClick={() => window.print()}>Cetak / PDF</button>
          {d && d.status !== 'final' && d.status !== 'running' ? <button type="button" className="btn btn-primary" onClick={() => { setFormError(''); setClosing(true); }}>Tutup Buku</button> : null}
        </div>
      </div>

      {(error || ordersQuery.error) ? <div className="mb-3"><Alert tone="error">{error ?? ordersQuery.error}</Alert></div> : null}

      {loading && !d ? (
        <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat keuangan…</div>
      ) : d ? (
        <>
          <ul className="nav nav-tabs mb-4" aria-label="Bagian keuangan">
            {tabs.map((t) => (
              <li key={t} className="nav-item"><button type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined} className={`nav-link ${tab === t ? 'active' : ''}`}>{t}</button></li>
            ))}
          </ul>

          {tab === 'Ringkasan' ? (
            <div className="d-grid gap-4">
              {d.issues.length > 0 ? (
                <Alert tone="warn">
                  <strong>Data perlu dilengkapi sebelum tutup buku.</strong>
                  <ul className="mb-0 mt-2 ps-3">{d.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
                </Alert>
              ) : null}
              <div className="row g-3">
                <div className="col-lg-6"><section className="card h-100"><div className="card-body">
                  <h2 className="h6 fw-bold">Kas Bank</h2>
                  <p className="num fw-bold mt-3 mb-3" style={{ fontSize: 28 }}>{fmt(d.bank.end)}</p>
                  <div className="d-grid gap-2 small">
                    <Line label="Saldo awal bank" value={d.bank.opening} />
                    <Line label="Komisi cair · dana diterima" value={d.bank.received} />
                    <Line label="Operasional dibayar" value={-d.bank.expenses} />
                    <Line label="Saldo bank akhir" value={d.bank.end} bold />
                  </div>
                  <button type="button" className="btn btn-link btn-sm p-0 mt-3" onClick={() => setTab('Pencairan')}>Lihat pencairan →</button>
                </div></section></div>
                <div className="col-lg-6"><section className="card h-100"><div className="card-body">
                  <h2 className="h6 fw-bold">{d.profit !== null && d.profit < 0 ? 'Rugi' : 'Laba'} Bulan Ini</h2>
                  <p className="num fw-bold mt-3 mb-2" style={{ fontSize: 28 }}>{fmt(d.profit)}</p>
                  <p className="small text-muted">Basis kas · komisi masuk rekening dikurangi operasional dibayar.</p>
                  <div className="d-grid gap-2 small mt-3">
                    <Line label="Komisi cair" value={d.bank.received} />
                    <Line label="Operasional" value={-d.bank.expenses} />
                  </div>
                  <button type="button" className="btn btn-link btn-sm p-0 mt-3" onClick={() => setTab('Operasional')}>Lihat operasional →</button>
                </div></section></div>
                <div className="col-lg-6"><section className="card h-100"><div className="card-body">
                  <h2 className="h6 fw-bold">Komisi Belum Cair</h2>
                  <p className="num fw-bold mt-3 mb-1" style={{ fontSize: 28 }}>{fmt(d.commissions.total)}</p>
                  {d.commissions.estimated ? <p className="small text-warning">Estimasi · saldo TikTok belum lengkap.</p> : null}
                  <div className="d-grid gap-2 small mt-3">{d.commissions.studios.map((s) => <Line key={s.studioId} label={s.studioName} value={s.total} />)}</div>
                  <button type="button" className="btn btn-link btn-sm p-0 mt-3" onClick={() => setTab('Komisi')}>Lihat komisi →</button>
                </div></section></div>
                <div className="col-lg-6"><section className="card h-100"><div className="card-body">
                  <h2 className="h6 fw-bold">Total Aset</h2>
                  <div className="row g-3 mt-1 mb-3">
                    <div className="col-sm-6"><p className="small text-muted mb-1">Tanpa komisi belum cair</p><p className="num fw-bold mb-0" style={{ fontSize: 20 }}>{fmt(d.assets.withoutCommission)}</p></div>
                    <div className="col-sm-6"><p className="small text-muted mb-1">Estimasi termasuk komisi</p><p className="num fw-bold mb-0" style={{ fontSize: 20 }}>{fmt(d.assets.estimatedTotal)}</p></div>
                  </div>
                  <div className="d-grid gap-2 small">
                    <Line label="Aset tetap" value={d.assets.fixedValue} />
                    <Line label="Sampel milik Hostlive" value={d.assets.sampleValue} />
                  </div>
                  <button type="button" className="btn btn-link btn-sm p-0 mt-3" onClick={() => setTab('Aset')}>Lihat aset →</button>
                </div></section></div>
              </div>

              <section className="card"><div className="card-body">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                  <div><h2 className="h6 fw-bold mb-1">Rekening dan rekonsiliasi</h2><p className="small text-muted mb-0">Saldo bulan berikutnya mengikuti saldo akhir bulan ini.</p></div>
                  {button('Tambah rekening', 'account')}
                </div>
                <div className="d-grid gap-3 mt-3">
                  {d.bank.accounts.map((a) => (
                    <div key={a.id} className="d-flex flex-wrap align-items-center justify-content-between gap-3 border-bottom pb-3 small">
                      <div><strong>{a.name}</strong><p className="text-muted mb-0">{a.bankName} · saldo awal {fmt(a.openingBalance)}</p></div>
                      <div className="text-end">
                        <p className="num fw-semibold mb-1">{fmt(a.endBalance)}</p>
                        <p className={`mb-1 ${a.difference === 0 ? 'text-success' : 'text-warning'}`}>{a.difference === null ? 'Belum dicocokkan' : `Selisih ${fmt(a.difference)}`}</p>
                        <button type="button" className="btn btn-link btn-sm p-0" onClick={() => open('reconcile', a.id)}>Cocokkan mutasi</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div></section>
            </div>
          ) : null}

          {tab === 'Komisi' ? (
            <section className="card"><div className="card-body d-grid gap-4">
              <div className="d-flex flex-wrap justify-content-between gap-3">
                <div><h2 className="h6 fw-bold mb-1">Komisi TikTok</h2><p className="small text-muted mb-0">Pending memakai perkiraan komisi standar, iklan toko, dan bonus dari Excel. Cair memakai penghasilan akhir menurut tanggal penyelesaian pembayaran komisi.</p></div>
                {button('Konfirmasi saldo awal TikTok', 'commission')}
              </div>
              <div className="row g-3">
                <div className="col-sm-6 col-xl-3"><div className="card h-100"><div className="card-body">
                  <h3 className="h6 fw-bold">Pending Sebelumnya</h3>
                  <p className="num fw-bold mt-2 mb-1" style={{ fontSize: 19 }}>{priorPending.count > 0 && priorPending.missing === priorPending.count ? 'Belum tersedia' : fmt(priorPendingAmount)}</p>
                  <p className="small text-muted mb-0">{priorPending.count} pesanan masih pending hingga periode ini{priorPending.missing > 0 ? ' · nominal belum lengkap' : ''}. Sudah termasuk dalam Komisi Pending.</p>
                </div></div></div>
                {commissionGroups.map((g) => (
                  <div key={g.key} className="col-sm-6 col-xl-3"><div className="card h-100"><div className="card-body">
                    <h3 className="h6 fw-bold">{{ pending: 'Komisi Pending', paid: 'Komisi Cair', tms: 'Pesanan TMS', review: 'Perlu tinjau' }[g.key]}</h3>
                    <p className="num fw-bold mt-2 mb-1" style={{ fontSize: 19 }}>{g.key === 'tms' ? `${g.count} pesanan` : g.amount === null ? 'Belum tersedia' : fmt(g.amount)}</p>
                    <p className="small text-muted mb-0">{g.key === 'tms' ? 'Komisi tidak memenuhi syarat' : `${g.count} pesanan`}{g.missing > 0 ? ` · ${g.missing} tanpa nominal` : ''}</p>
                    {g.missing > 0 ? <p className="small text-warning mb-0">Nominal komisi belum tercantum di Excel</p> : null}
                  </div></div></div>
                ))}
              </div>
              <div className="row g-2">
                <div className="col-sm-3">
                  <select className="form-select" aria-label="Filter studio komisi" value={studio} onChange={(e) => { setStudio(e.target.value); setOrderPage(1); }}>
                    <option value="all">Semua studio</option>
                    {studioOptions}
                  </select>
                </div>
                <div className="col-sm-3">
                  <select className="form-select" aria-label="Filter status komisi" value={status} onChange={(e) => { setStatus(e.target.value); setOrderPage(1); }}>
                    <option value="all">Semua status</option>
                    <option value="pending">Pending</option>
                    <option value="paid">Cair TikTok</option>
                    <option value="tms">TMS</option>
                    {commissionGroups.some((g) => g.key === 'review') ? <option value="review">Perlu tinjau</option> : null}
                  </select>
                </div>
                <div className="col-sm-6">
                  <input className="form-control" aria-label="Cari pesanan" placeholder="Cari ID pesanan / produk" value={search} onChange={(e) => { setSearch(e.target.value); setOrderPage(1); }} />
                </div>
              </div>
              <div className="table-responsive-wrap">
                <table className="table table-hover align-middle mb-0">
                  <thead><tr className="small text-muted"><th>Tanggal pesanan</th><th>Nama produk</th><th className="text-end">Estimasi / aktual</th><th>Status</th><th>Tanggal penyelesaian</th></tr></thead>
                  <tbody>
                    {orders.map((o) => (
                      <tr key={`${o.orderId}-${o.skuId}`}>
                        <td className="small">{date(o.orderTimeMs)}</td>
                        <td className="small">
                          {o.productName}
                          {o.carriedFromPreviousMonth ? <span className="badge bg-warning-subtle text-warning ms-2">Pending bulan sebelumnya</span> : null}
                          <p className="small text-muted mb-0">{o.studioName ?? 'Studio belum ada'} · {o.orderId}</p>
                        </td>
                        <td className="num text-end text-nowrap">{commissionOf(o) === null ? 'Belum tersedia' : fmt(commissionOf(o))}</td>
                        <td className="small">{reportStatusLabel[o.statusClass] ?? o.statusClass}</td>
                        <td className="small">{date(o.settlementTimeMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 small">
                <span>{orderTotal} pesanan · halaman {orderPageData} dari {orderPages}</span>
                <div className="d-flex gap-2">
                  <button type="button" className="btn btn-light btn-sm" disabled={orderPage <= 1 || ordersQuery.loading} onClick={() => setOrderPage((p) => p - 1)}>Sebelumnya</button>
                  <button type="button" className="btn btn-light btn-sm" disabled={orderPage >= orderPages || ordersQuery.loading} onClick={() => setOrderPage((p) => p + 1)}>Berikutnya</button>
                </div>
              </div>
            </div></section>
          ) : null}

          {tab === 'Pencairan' ? (
            <section className="card"><div className="card-body">
              <div className="d-flex flex-wrap justify-content-between gap-3 mb-3">
                <div><h2 className="h6 fw-bold mb-1">Pencairan Komisi</h2><p className="small text-muted mb-0">Saldo bank bertambah saat dana berstatus diterima.</p></div>
                {button('Catat pengajuan', 'withdrawal')}
              </div>
              <div className="table-responsive-wrap">
                <table className="table table-hover align-middle mb-0">
                  <thead><tr className="small text-muted"><th>Referensi</th><th>Studio / Rekening</th><th className="text-end">Bruto</th><th className="text-end">Biaya</th><th className="text-end">Diterima</th><th>Status / Tanggal</th></tr></thead>
                  <tbody>
                    {d.withdrawals.map((w) => (
                      <tr key={w.id}>
                        <td className="small">{w.reference}</td>
                        <td className="small">{w.studioName}<p className="text-muted mb-0">{w.accountName}</p></td>
                        <td className="num text-end">{fmt(w.gross)}</td>
                        <td className="num text-end">{fmt(w.fee)}</td>
                        <td className="num text-end">{fmt(w.net)}</td>
                        <td className="small">
                          {w.status} · {date(w.receivedAt ?? w.requestedAt)}
                          {['requested', 'transferring'].includes(w.status) ? <button type="button" className="btn btn-link btn-sm d-block p-0" onClick={() => open('withdrawalStatus', w.id)}>Ubah status</button> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div></section>
          ) : null}

          {tab === 'Operasional' ? (
            <section className="card"><div className="card-body">
              <div className="d-flex flex-wrap justify-content-between gap-3 mb-3">
                <div><h2 className="h6 fw-bold mb-1">Operasional dibayar</h2><p className="small text-muted mb-0">Biaya bersama dicatat sekali.</p></div>
                <div className="d-flex gap-2">{button('Catat pengeluaran', 'expense')}{button('Mutasi bank lain', 'movement')}</div>
              </div>
              <div className="table-responsive-wrap">
                <table className="table table-hover align-middle mb-0">
                  <thead><tr className="small text-muted"><th>Tanggal</th><th>Kategori / Catatan</th><th>Studio</th><th>Rekening</th><th className="text-end">Nominal</th><th>Tindakan</th></tr></thead>
                  <tbody>
                    {d.expenses.map((e) => (
                      <tr key={e.id}>
                        <td className="small">{date(e.paidAt)}</td>
                        <td className="small">{e.category}<p className="text-muted mb-0">{e.note}</p></td>
                        <td className="small">{e.studioName ?? 'Bersama'}</td>
                        <td className="small">{e.accountName}</td>
                        <td className="num text-end text-nowrap">{fmt(e.amount)}</td>
                        <td>{d.status !== 'final' ? <button type="button" className="btn btn-link btn-sm p-0" onClick={() => open('expense', e.id)}>Koreksi</button> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {d.movements.length > 0 ? (
                <div className="mt-4">
                  <h3 className="h6 fw-bold">Mutasi bank lainnya</h3>
                  {d.movements.map((m) => <p key={m.id} className="small border-top py-2 mb-0">{date(m.occurredAt)} · {m.kind} · {fmt(m.amount)} · {m.note}</p>)}
                </div>
              ) : null}
            </div></section>
          ) : null}

          {tab === 'Aset' ? (
            <section className="card"><div className="card-body">
              <div className="d-flex flex-wrap justify-content-between gap-3 mb-3">
                <div><h2 className="h6 fw-bold mb-1">Inventaris bernilai</h2><p className="small text-muted mb-0">Sampel milik Hostlive dihitung hanya jika tidak masuk aset tetap.</p></div>
                {button('Tambah aset', 'asset')}
              </div>
              <div className="table-responsive-wrap">
                <table className="table table-hover align-middle mb-0">
                  <thead><tr className="small text-muted"><th>Nama / Inventaris</th><th>Kelompok</th><th>Kepemilikan</th><th>Supplier</th><th>Disewakan</th><th className="text-end">Nilai buku</th><th>Tindakan</th></tr></thead>
                  <tbody>
                    {d.assets.rows.map((a) => (
                      <tr key={a.id}>
                        <td className="small">{a.name}<p className="text-muted mb-0">{a.inventoryRef ?? 'Tanpa referensi inventaris'}</p></td>
                        <td className="small">{a.category === 'fixed' ? 'Aset tetap' : 'Sampel'}</td>
                        <td className="small">{a.ownership === 'owned' ? 'Milik Hostlive' : a.ownership === 'supplier_rental' ? 'Sewa supplier' : a.ownership === 'borrowed' ? 'Pinjaman' : a.ownership}</td>
                        <td className="small">{a.supplierName ?? '—'}</td>
                        <td className="small">{a.isRented ? 'Ya' : 'Tidak'}</td>
                        <td className="num text-end text-nowrap">{fmt(a.bookValue)}</td>
                        <td>{d.status !== 'final' ? <button type="button" className="btn btn-link btn-sm p-0" onClick={() => open('asset', a.id)}>Koreksi</button> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div></section>
          ) : null}
        </>
      ) : null}

      <Modal
        open={closing}
        onClose={() => setClosing(false)}
        title="Finalisasi & Tutup Buku"
        description={`Periode ${monthLabel} · seluruh studio dan laporan`}
        footer={
          <>
            <button type="button" className="btn btn-light" onClick={() => setClosing(false)}>Batal</button>
            <button type="button" className="btn btn-primary" onClick={() => void finalize()} disabled={saving || !!d?.issues.length}>{saving ? 'Memproses…' : 'Finalisasi & Tutup Buku'}</button>
          </>
        }
      >
        {formError ? <div className="mb-3"><Alert tone="error">{formError}</Alert></div> : null}
        {d ? (
          <div className="d-grid gap-2 small">
            <p className="mb-0">Periksa saldo dan kelengkapan sebelum mengunci periode.</p>
            <Line label="Saldo bank akhir" value={d.bank.end} />
            <Line label="Laba basis kas" value={d.profit} />
            <Line label="Komisi belum cair" value={d.commissions.total} />
            <Line label="Aset tanpa komisi" value={d.assets.withoutCommission} />
            <Line label="Estimasi seluruh aset" value={d.assets.estimatedTotal} />
            {d.issues.length > 0 ? <Alert tone="warn">{d.issues.join(' ')}</Alert> : null}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={form !== null}
        onClose={() => setForm(null)}
        title={form ? ({ account: 'Tambah rekening', commission: 'Konfirmasi saldo TikTok', withdrawal: 'Catat pengajuan pencairan', withdrawalStatus: 'Ubah status pencairan', expense: form.id ? 'Koreksi pengeluaran' : 'Catat pengeluaran', asset: form.id ? 'Koreksi aset' : 'Tambah aset', movement: 'Mutasi bank lain', reconcile: 'Cocokkan mutasi bank' }[form.kind]) : ''}
        footer={
          <>
            <button type="button" className="btn btn-light" onClick={() => setForm(null)}>Batal</button>
            <button form="finance-form" type="submit" className="btn btn-primary" disabled={saving}>{saving ? <Spinner /> : null} Simpan</button>
          </>
        }
      >
        {form ? (
          <form id="finance-form" onSubmit={submit} className="d-grid gap-3 small">
            {formError ? <Alert tone="error">{formError}</Alert> : null}
            {form.kind === 'account' ? (
              <>
                <Field label="Nama rekening" name="name" required />
                <Field label="Bank" name="bankName" required />
                <Field label="Nomor rekening (petunjuk)" name="accountHint" />
                <Field label="Bulan saldo awal" name="openingMonth" type="month" defaultValue={month} required />
                <Field label="Saldo awal" name="openingBalance" type="number" min="0" required />
              </>
            ) : null}
            {form.kind === 'commission' ? (
              <>
                <Select label="Studio" name="studioId" required>{studioOptions}</Select>
                <Field label="Bulan saldo awal" name="openingMonth" type="month" defaultValue={month} required />
                <Field label="Komisi diproses" name="pending" type="number" min="0" defaultValue="0" required />
                <Field label="Saldo tersedia" name="available" type="number" min="0" defaultValue="0" required />
                <Field label="Transfer berjalan" name="transferring" type="number" min="0" defaultValue="0" required />
                <Field label="Catatan" name="note" />
              </>
            ) : null}
            {form.kind === 'withdrawal' ? (
              <>
                <Field label="Referensi unik" name="reference" required />
                <Select label="Studio" name="studioId" required>{studioOptions}</Select>
                <Select label="Rekening tujuan" name="accountId" required>{accountOptions}</Select>
                <Field label="Bruto" name="gross" type="number" min="1" required />
                <Field label="Biaya penarikan" name="fee" type="number" min="0" defaultValue="0" required />
                <Field label="Tanggal pengajuan (WIB)" name="requestedAt" type="datetime-local" defaultValue={inputDate()} required />
                <Field label="Catatan" name="note" />
              </>
            ) : null}
            {form.kind === 'withdrawalStatus' ? (
              <>
                <p className="mb-0">Referensi: <strong>{selectedWithdrawal?.reference}</strong></p>
                <Select label="Status baru" name="status" required>
                  <option value="transferring">Sedang ditransfer</option>
                  <option value="received">Diterima rekening</option>
                  <option value="failed">Gagal</option>
                </Select>
                <Field label="Tanggal diterima (WIB; isi jika diterima)" name="receivedAt" type="datetime-local" defaultValue={inputDate()} />
                <Field label="Catatan" name="note" defaultValue={selectedWithdrawal?.note ?? ''} />
              </>
            ) : null}
            {form.kind === 'expense' ? (
              <>
                <Field label="Tanggal dibayar (WIB)" name="paidAt" type="datetime-local" defaultValue={selectedExpense ? new Date(selectedExpense.paidAt + 7 * 3600_000).toISOString().slice(0, 16) : inputDate()} required />
                <Field label="Kategori" name="category" defaultValue={selectedExpense?.category} required />
                <Select label="Studio" name="studioId">
                  <option value="">Biaya bersama</option>
                  {d?.studios.map((s) => <option key={s.id} value={s.id} selected={s.id === selectedExpense?.studioId}>{s.name}</option>)}
                </Select>
                <Select label="Rekening" name="accountId" required>
                  {d?.bank.accounts.map((a) => <option key={a.id} value={a.id} selected={a.id === selectedExpense?.accountId}>{a.name}</option>)}
                </Select>
                <Field label="Nominal" name="amount" type="number" min="1" defaultValue={selectedExpense?.amount} required />
                <Field label="Catatan" name="note" defaultValue={selectedExpense?.note ?? ''} />
                {form.id ? <Field label="Alasan koreksi" name="reason" required /> : null}
              </>
            ) : null}
            {form.kind === 'asset' ? (
              <>
                <Field label="Nama aset" name="name" defaultValue={selectedAsset?.name} required />
                <Select label="Kelompok" name="category">
                  <option value="fixed" selected={selectedAsset?.category === 'fixed'}>Aset tetap</option>
                  <option value="sample" selected={selectedAsset?.category === 'sample'}>Sampel</option>
                </Select>
                <Select label="Kepemilikan" name="ownership">
                  <option value="owned" selected={selectedAsset?.ownership === 'owned'}>Milik Hostlive</option>
                  <option value="borrowed" selected={selectedAsset?.ownership === 'borrowed'}>Pinjaman</option>
                  <option value="supplier_rental" selected={selectedAsset?.ownership === 'supplier_rental'}>Sewa supplier</option>
                </Select>
                <Field label="Referensi inventaris" name="inventoryRef" defaultValue={selectedAsset?.inventoryRef ?? ''} />
                <Field label="Nilai buku" name="bookValue" type="number" min="0" defaultValue={selectedAsset?.bookValue ?? undefined} />
                <label className="form-check d-flex gap-2"><input type="checkbox" className="form-check-input" name="isRented" defaultChecked={selectedAsset?.isRented} /> Sedang disewakan</label>
                {form.id ? (
                  <>
                    <Field label="Tanggal dilepas (WIB, jika ada)" name="disposedAt" type="datetime-local" defaultValue={selectedAsset?.disposedAt ? new Date(selectedAsset.disposedAt + 7 * 3600_000).toISOString().slice(0, 16) : ''} />
                    <Field label="Alasan koreksi" name="reason" required />
                  </>
                ) : (
                  <Field label="Tanggal perolehan (WIB)" name="acquiredAt" type="datetime-local" defaultValue={inputDate()} required />
                )}
                <Field label="Catatan" name="note" defaultValue={selectedAsset?.note ?? ''} />
              </>
            ) : null}
            {form.kind === 'movement' ? (
              <>
                <Select label="Jenis mutasi" name="kind">
                  <option value="capital_in">Setoran modal</option>
                  <option value="asset_purchase">Pembelian aset</option>
                  <option value="owner_draw">Penarikan pribadi</option>
                  <option value="other_in">Masuk lainnya</option>
                  <option value="other_out">Keluar lainnya</option>
                  <option value="transfer">Transfer antar rekening</option>
                </Select>
                <Select label="Rekening asal (untuk keluar / transfer)" name="fromAccountId"><option value="">—</option>{accountOptions}</Select>
                <Select label="Rekening tujuan (untuk masuk / transfer)" name="toAccountId"><option value="">—</option>{accountOptions}</Select>
                <Field label="Nominal" name="amount" type="number" min="1" required />
                <Field label="Tanggal (WIB)" name="occurredAt" type="datetime-local" defaultValue={inputDate()} required />
                <Field label="Catatan" name="note" required />
              </>
            ) : null}
            {form.kind === 'reconcile' ? (
              <>
                <p className="mb-0">Rekening: <strong>{d?.bank.accounts.find((a) => a.id === form.id)?.name}</strong></p>
                <input type="hidden" name="accountId" value={form.id} />
                <Field label="Saldo menurut mutasi bank" name="statementBalance" type="number" defaultValue={String(d?.bank.accounts.find((a) => a.id === form.id)?.endBalance ?? 0)} required />
              </>
            ) : null}
          </form>
        ) : null}
      </Modal>
    </div>
  );

  function Line({ label, value, bold = false }: { label: string; value: number | null; bold?: boolean }) {
    return (
      <div className={`d-flex align-items-start justify-content-between gap-3 ${bold ? 'border-top pt-2 fw-bold' : ''}`}>
        <span>{label}</span>
        <span className="text-end num">{fmt(value)}</span>
      </div>
    );
  }

  function Field({ label, name, ...props }: { label: string; name: string } & React.InputHTMLAttributes<HTMLInputElement>) {
    return (
      <label className="d-block">
        <span className="form-label">{label}</span>
        <input className="form-control" name={name} {...props} />
      </label>
    );
  }

  function Select({ label, name, children, required }: { label: string; name: string; children: React.ReactNode; required?: boolean }) {
    return (
      <label className="d-block">
        <span className="form-label">{label}</span>
        <select className="form-select" name={name} required={required}>{children}</select>
      </label>
    );
  }
}
