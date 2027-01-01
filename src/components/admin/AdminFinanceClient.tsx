'use client';

import { useState, type FormEvent } from 'react';
import { useAdminPeriod } from '@/components/admin/admin-period';
import { usePolling } from '@/components/shared/hooks';
import { Alert, Modal, Spinner } from '@/components/shared/ui';
import { formatRupiah } from '@/lib/money';

type Studio = { id: string; name: string };
type Account = { id: number; name: string; bankName: string; openingMonth: string; openingBalance: number; endBalance: number };
type Withdrawal = {
  id: number; reference: string; studioId: string; studioName: string; accountId: number; accountName: string;
  gross: number; fee: number; net: number; status: string; requestedAt: number; receivedAt: number | null; failedAt: number | null;
  hasProof: boolean; proofUploadedAt: number | null; note: string | null;
};
type Expense = { id: number; paidAt: number; category: string; studioId: string | null; studioName: string | null; accountId: number; accountName: string; amount: number; note: string | null };
type Movement = { id: number; kind: string; amount: number; occurredAt: number; note: string; fromAccountName?: string | null; toAccountName?: string | null };
type AssetRow = { id: number; name: string; category: string; ownership: string; supplierId?: number | null; supplierName?: string | null; inventoryRef: string | null; bookValue: number | null; isRented: boolean; acquiredAt: number; disposedAt: number | null; note: string | null };
type ProfitLoss = {
  revenue: { studios: { studioId: string; studioName: string; amount: number }[]; total: number };
  pending: { studios: { studioId: string; studioName: string; amount: number }[]; total: number };
  expenses: { rows: { key: string; label: string; amount: number }[]; total: number };
  netProfit: number;
};
type CashEntry = { date: number; description: string; kind: string; accountId: number; accountName: string; inAmount: number; outAmount: number; balance: number; transfer: boolean };
type CashBookAccount = { accountId: number; accountName: string; bankName: string; opening: number; totalIn: number; totalOut: number; closing: number; entries: CashEntry[] };
type CashBook = { accounts: CashBookAccount[]; combined: { opening: number; totalIn: number; totalOut: number; closing: number; entries: CashEntry[] } };
type Finance = {
  month: string; status: string; lastUpdatedAt: number | null; studios: Studio[];
  bank: { accounts: Account[]; opening: number | null; received: number; fees: number; expenses: number; end: number | null };
  profitLoss: ProfitLoss;
  cashBook: CashBook;
  assets: { rows: AssetRow[]; fixedValue: number; sampleValue: number; missingValues: number };
  withdrawals: Withdrawal[];
  expenses: Expense[];
  movements: Movement[];
};

type Tab = 'Laba Rugi' | 'Pencairan' | 'Operasional' | 'Aset' | 'Buku Kas';
type FormKind = 'account' | 'withdrawal' | 'withdrawalStatus' | 'withdrawalProof' | 'expense' | 'asset' | 'movement';
type FormState = { kind: FormKind; id?: number };

const EXPENSE_CATEGORIES = ['Uang Makan', 'Perlengkapan', 'Operasional', 'Iklan'];
const tabs: Tab[] = ['Laba Rugi', 'Pencairan', 'Operasional', 'Aset', 'Buku Kas'];
const reportTitleByTab: Record<Tab, string> = {
  'Laba Rugi': 'Laporan Laba Rugi',
  Pencairan: 'Laporan Pencairan',
  Operasional: 'Laporan Operasional',
  Aset: 'Daftar Aset',
  'Buku Kas': 'Buku Kas',
};
const fmt = (value: number | null) => (value === null ? 'Data belum lengkap' : formatRupiah(value));
const show = (value: number | null) => (value === null ? '—' : formatRupiah(value));
const date = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const inputDate = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 16);
const msFromWib = (value: string) => Date.parse(`${value}:00+07:00`);
const statusLabel: Record<string, string> = { final: 'Final', reopened: 'Dibuka kembali', awaiting_finalization: 'Menunggu finalisasi', running: 'Berjalan' };
const withdrawalStatusLabel: Record<string, string> = { requested: 'Diajukan', transferring: 'Diproses', received: 'Diterima', failed: 'Gagal' };
const withdrawalBadge: Record<string, string> = {
  requested: 'bg-secondary-subtle text-secondary',
  transferring: 'bg-warning-subtle text-warning',
  received: 'bg-success-subtle text-success',
  failed: 'bg-danger-subtle text-danger',
};
const movementLabel: Record<string, string> = {
  capital_in: 'Setoran modal', asset_purchase: 'Pembelian aset', owner_draw: 'Penarikan pribadi',
  other_in: 'Masuk lainnya', other_out: 'Keluar lainnya', transfer: 'Transfer antar rekening',
};

export function AdminFinanceClient() {
  const { month, monthLabel } = useAdminPeriod();
  const [tab, setTab] = useState<Tab>('Laba Rugi');
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [cashAccount, setCashAccount] = useState('all');
  const { data: d, error, loading, reload, refreshing } = usePolling<Finance>(`/api/finance?month=${encodeURIComponent(month)}`, 0);

  const readOnly = d?.status === 'final';
  const open = (kind: FormKind, id?: number) => { setForm({ kind, id }); setFormError(''); };
  const reloadAll = async () => { await reload(); };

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

  const uploadProof = async (id: number, file: File) => {
    setSaving(true);
    setFormError('');
    try {
      const body = new FormData();
      body.set('photo', file);
      const response = await fetch(`/api/finance/withdrawals/${id}/proof`, { method: 'PUT', body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? result.message ?? 'Gagal mengunggah bukti.');
      setForm(null);
      await reloadAll();
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Gagal mengunggah bukti.');
    } finally {
      setSaving(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form) return;
    const formEl = event.currentTarget;
    const values = Object.fromEntries(new FormData(formEl).entries());
    if (form.kind === 'withdrawalProof') {
      const file = values.photo;
      if (!(file instanceof File) || file.size === 0) {
        setFormError('Pilih gambar bukti terlebih dahulu.');
        return;
      }
      await uploadProof(form.id!, file);
      return;
    }
    const str = (name: string) => String(values[name] ?? '');
    const number = (name: string) => Number(values[name] ?? 0);
    const nullable = (name: string) => str(name) || null;
    const timestamp = (name: string) => msFromWib(str(name));
    const note = nullable('note');
    let payload: Record<string, unknown>;
    switch (form.kind) {
      case 'account':
        payload = { action: 'account.create', name: str('name'), bankName: str('bankName'), accountHint: nullable('accountHint'), openingMonth: str('openingMonth'), openingBalance: number('openingBalance') };
        break;
      case 'withdrawal':
        payload = { action: 'withdrawal.create', studioId: str('studioId'), accountId: number('accountId'), gross: number('gross'), fee: number('fee'), requestedAt: timestamp('requestedAt'), note };
        break;
      case 'withdrawalStatus': {
        const status = str('status');
        payload = { action: 'withdrawal.status', id: form.id, status, receivedAt: status === 'received' ? timestamp('receivedAt') : null, failedAt: status === 'failed' ? timestamp('failedAt') : null, note };
        break;
      }
      case 'expense':
        payload = { action: form.id ? 'expense.correct' : 'expense.create', ...(form.id ? { id: form.id, reason: str('reason') } : {}), paidAt: timestamp('paidAt'), category: str('category'), studioId: nullable('studioId'), accountId: number('accountId'), amount: number('amount'), note };
        break;
      case 'asset':
        payload = { action: form.id ? 'asset.correct' : 'asset.create', ...(form.id ? { id: form.id, disposedAt: nullable('disposedAt') ? timestamp('disposedAt') : null, reason: str('reason') } : { acquiredAt: timestamp('acquiredAt') }), name: str('name'), category: str('category'), ownership: str('ownership'), inventoryRef: nullable('inventoryRef'), bookValue: str('bookValue') === '' ? null : number('bookValue'), isRented: values.isRented === 'on', note };
        break;
      case 'movement':
        payload = { action: 'movement.create', kind: str('kind'), fromAccountId: nullable('fromAccountId') ? number('fromAccountId') : null, toAccountId: nullable('toAccountId') ? number('toAccountId') : null, amount: number('amount'), occurredAt: timestamp('occurredAt'), note: str('note') };
        break;
      default:
        return;
    }
    await action(payload);
  };

  const studioOptions = d?.studios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>);
  const accountOptions = d?.bank.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.bankName}</option>);
  const selectedWithdrawal = d?.withdrawals.find((w) => w.id === form?.id);
  const selectedExpense = d?.expenses.find((e) => e.id === form?.id);
  const selectedAsset = d?.assets.rows.find((a) => a.id === form?.id);
  const button = (label: string, kind: FormKind, id?: number) => <button type="button" className="btn btn-light btn-sm print-hidden" onClick={() => open(kind, id)}>{label}</button>;

  const cashBook = cashAccount === 'all'
    ? d?.cashBook.combined
    : d?.cashBook.accounts.find((a) => String(a.accountId) === cashAccount) ?? d?.cashBook.combined;
  const cashBookName = cashAccount === 'all' ? 'Semua rekening' : d?.cashBook.accounts.find((a) => String(a.accountId) === cashAccount)?.accountName ?? 'Semua rekening';
  const modalTitle = form ? ({
    account: 'Tambah rekening bank',
    withdrawal: 'Catat pencairan',
    withdrawalStatus: 'Ubah status pencairan',
    withdrawalProof: 'Upload bukti pencairan',
    expense: form.id ? 'Koreksi pengeluaran' : 'Catat pengeluaran',
    asset: form.id ? 'Koreksi aset' : 'Tambah aset',
    movement: 'Mutasi bank lain',
  }[form.kind]) : '';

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
        <h1 className="print-report-title">{reportTitleByTab[tab]}</h1>
        <p className="print-report-meta">Laporan Keuangan · Periode {monthLabel}</p>
      </div>
      <div className="app-page-header print-hidden">
        <div>
          <h1 className="app-page-title">Keuangan</h1>
          <p className="mb-0 small text-muted">{monthLabel} · {d ? statusLabel[d.status] ?? d.status : '—'} · Diperbarui {date(d?.lastUpdatedAt ?? null)}</p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <button type="button" className="btn btn-light" onClick={() => void reloadAll()} disabled={refreshing}>Muat ulang</button>
          <button type="button" className="btn btn-light" onClick={() => window.print()}>Cetak / PDF</button>
        </div>
      </div>

      {error ? <div className="mb-3"><Alert tone="error">{error}</Alert></div> : null}

      {loading && !d ? (
        <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat keuangan…</div>
      ) : d ? (
        <>
          <ul className="nav nav-tabs mb-4 print-hidden" aria-label="Bagian keuangan">
            {tabs.map((t) => (
              <li key={t} className="nav-item"><button type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined} className={`nav-link ${tab === t ? 'active' : ''}`}>{t}</button></li>
            ))}
          </ul>

          {tab === 'Laba Rugi' ? (
            <section className="card overflow-hidden">
              <div className="card-body d-grid gap-4">
                <div>
                  <h2 className="h6 fw-bold mb-1">Laba Rugi</h2>
                  <p className="small text-muted mb-0">Periode {monthLabel}</p>
                </div>
                <div>
                  <h3 className="h6 fw-bold">A. Pendapatan</h3>
                  <div className="d-grid gap-2 small mt-2 ms-3">
                    {d.profitLoss.revenue.studios.map((s) => <Line key={s.studioId} label={`Komisi Cair ${s.studioName}`} value={s.amount} />)}
                  </div>
                  <div className="mt-2"><Line label="Total Pendapatan" value={d.profitLoss.revenue.total} bold /></div>
                </div>
                <div>
                  <h3 className="h6 fw-bold">B. Komisi Pending</h3>
                  <p className="small text-muted mb-2">Hanya informasi, tidak dihitung dalam laba.</p>
                  <div className="d-grid gap-2 small ms-3">
                    {d.profitLoss.pending.studios.map((s) => <Line key={s.studioId} label={`Komisi Pending ${s.studioName}`} value={s.amount} />)}
                  </div>
                  <div className="mt-2"><Line label="Total Komisi Pending" value={d.profitLoss.pending.total} bold /></div>
                </div>
                <div>
                  <h3 className="h6 fw-bold">C. Biaya Operasional</h3>
                  <div className="d-grid gap-2 small mt-2 ms-3">
                    {d.profitLoss.expenses.rows.map((row) => <Line key={row.key} label={row.label} value={row.amount} />)}
                  </div>
                  <div className="mt-2"><Line label="Total Biaya Operasional" value={d.profitLoss.expenses.total} bold /></div>
                </div>
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 rounded border bg-body-tertiary p-3">
                  <strong>{d.profitLoss.netProfit < 0 ? 'Total Rugi Bersih' : 'Total Laba Bersih'}</strong>
                  <span className="num fw-bold" style={{ fontSize: 24 }}>{formatRupiah(d.profitLoss.netProfit)}</span>
                </div>
              </div>
            </section>
          ) : null}

          {tab === 'Pencairan' ? (
            <section className="card overflow-hidden">
              <div className="card-body">
                <div className="d-flex flex-wrap justify-content-between gap-3 mb-3">
                  <div>
                    <h2 className="h6 fw-bold mb-1">Pencairan</h2>
                    <p className="small text-muted mb-0">Dana diterima = bruto − biaya. Saldo bank bertambah setelah status diterima.</p>
                  </div>
                  {!readOnly ? button('Catat Pencairan', 'withdrawal') : null}
                </div>
                <div className="table-responsive-wrap">
                  <table className="table table-hover align-middle mb-0">
                    <thead><tr className="small text-muted"><th>Tanggal</th><th>Studio</th><th className="text-end">Bruto</th><th className="text-end">Biaya</th><th className="text-end">Diterima</th><th>Rekening</th><th>Status</th><th>Bukti Screenshot</th></tr></thead>
                    <tbody>
                      {d.withdrawals.length === 0 ? <tr><td colSpan={8} className="small text-muted">Belum ada pencairan.</td></tr> : null}
                      {d.withdrawals.map((w) => (
                        <tr key={w.id}>
                          <td className="small text-nowrap">{date(w.receivedAt ?? w.failedAt ?? w.requestedAt)}</td>
                          <td className="small">{w.studioName}</td>
                          <td className="num text-end text-nowrap">{fmt(w.gross)}</td>
                          <td className="num text-end text-nowrap">{fmt(w.fee)}</td>
                          <td className="num text-end text-nowrap">{fmt(w.net)}</td>
                          <td className="small">{w.accountName}</td>
                          <td className="small">
                            <span className={`badge ${withdrawalBadge[w.status] ?? 'bg-secondary-subtle text-secondary'}`}>{withdrawalStatusLabel[w.status] ?? w.status}</span>
                            {!readOnly && ['requested', 'transferring'].includes(w.status) ? <button type="button" className="btn btn-link btn-sm d-block p-0 print-hidden" onClick={() => open('withdrawalStatus', w.id)}>Ubah status</button> : null}
                          </td>
                          <td className="small">
                            {w.hasProof ? <a href={`/api/finance/withdrawals/${w.id}/proof`} target="_blank" rel="noreferrer" className="d-inline-block print-hidden">Lihat bukti</a> : <span className="text-muted d-block print-hidden">Belum ada</span>}
                            <span className="print-only">{w.hasProof ? 'Ada' : '—'}</span>
                            {!readOnly ? <button type="button" className="btn btn-link btn-sm p-0 print-hidden" onClick={() => open('withdrawalProof', w.id)}>{w.hasProof ? 'Ganti bukti' : 'Upload bukti'}</button> : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          ) : null}

          {tab === 'Operasional' ? (
            <section className="card overflow-hidden">
              <div className="card-body">
                <div className="d-flex flex-wrap justify-content-between gap-3 mb-3">
                  <div>
                    <h2 className="h6 fw-bold mb-1">Operasional</h2>
                    <p className="small text-muted mb-0">Pengeluaran yang dibayar dari rekening usaha.</p>
                  </div>
                  {!readOnly ? <div className="d-flex gap-2 print-hidden">{button('Catat pengeluaran', 'expense')}{button('Mutasi bank lain', 'movement')}</div> : null}
                </div>
                <div className="table-responsive-wrap">
                  <table className="table table-hover align-middle mb-0">
                    <thead><tr className="small text-muted"><th>Tanggal</th><th>Kategori</th><th>Studio</th><th>Rekening</th><th className="text-end">Nominal</th><th>Catatan</th><th className="print-hidden">Tindakan</th></tr></thead>
                    <tbody>
                      {d.expenses.length === 0 ? <tr><td colSpan={7} className="small text-muted">Belum ada pengeluaran bulan ini.</td></tr> : null}
                      {d.expenses.map((e) => (
                        <tr key={e.id}>
                          <td className="small text-nowrap">{date(e.paidAt)}</td>
                          <td className="small">{e.category}</td>
                          <td className="small">{e.studioName ?? 'Bersama'}</td>
                          <td className="small">{e.accountName}</td>
                          <td className="num text-end text-nowrap">{fmt(e.amount)}</td>
                          <td className="small text-muted">{e.note ?? '—'}</td>
                          <td className="print-hidden">{!readOnly ? <button type="button" className="btn btn-link btn-sm p-0" onClick={() => open('expense', e.id)}>Koreksi</button> : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {d.movements.length > 0 ? (
                  <div className="mt-4">
                    <h3 className="h6 fw-bold">Mutasi bank lainnya</h3>
                    <div className="table-responsive-wrap">
                      <table className="table table-sm align-middle mb-0">
                        <thead><tr className="small text-muted"><th>Tanggal</th><th>Jenis</th><th>Rekening</th><th className="text-end">Nominal</th><th>Catatan</th></tr></thead>
                        <tbody>
                          {d.movements.map((m) => (
                            <tr key={m.id}>
                              <td className="small text-nowrap">{date(m.occurredAt)}</td>
                              <td className="small">{movementLabel[m.kind] ?? m.kind}</td>
                              <td className="small">{m.fromAccountName && m.toAccountName ? `${m.fromAccountName} → ${m.toAccountName}` : m.fromAccountName ?? m.toAccountName ?? '—'}</td>
                              <td className="num text-end text-nowrap">{fmt(m.amount)}</td>
                              <td className="small text-muted">{m.note}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}

          {tab === 'Aset' ? (
            <section className="card overflow-hidden">
              <div className="card-body">
                <div className="d-flex flex-wrap justify-content-between gap-3 mb-3">
                  <div>
                    <h2 className="h6 fw-bold mb-1">Aset</h2>
                    <p className="small text-muted mb-0">Inventaris aset tetap dan sampel milik Hostlive.</p>
                  </div>
                  {!readOnly ? button('Tambah aset', 'asset') : null}
                </div>
                <div className="table-responsive-wrap">
                  <table className="table table-hover align-middle mb-0">
                    <thead><tr className="small text-muted"><th>Nama / Inventaris</th><th>Kelompok</th><th>Kepemilikan</th><th>Supplier</th><th>Disewakan</th><th className="text-end">Nilai buku</th><th className="print-hidden">Tindakan</th></tr></thead>
                    <tbody>
                      {d.assets.rows.length === 0 ? <tr><td colSpan={7} className="small text-muted">Belum ada aset tercatat.</td></tr> : null}
                      {d.assets.rows.map((a) => (
                        <tr key={a.id}>
                          <td className="small">{a.name}<p className="text-muted mb-0">{a.inventoryRef ?? 'Tanpa referensi inventaris'}</p></td>
                          <td className="small">{a.category === 'fixed' ? 'Aset tetap' : 'Sampel'}</td>
                          <td className="small">{a.ownership === 'owned' ? 'Milik Hostlive' : a.ownership === 'supplier_rental' ? 'Sewa supplier' : a.ownership === 'borrowed' ? 'Pinjaman' : a.ownership}</td>
                          <td className="small">{a.supplierName ?? '—'}</td>
                          <td className="small">{a.isRented ? 'Ya' : 'Tidak'}</td>
                          <td className="num text-end text-nowrap">{fmt(a.bookValue)}</td>
                          <td className="print-hidden">{!readOnly ? <button type="button" className="btn btn-link btn-sm p-0" onClick={() => open('asset', a.id)}>Koreksi</button> : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          ) : null}

          {tab === 'Buku Kas' ? (
            <section className="card overflow-hidden">
              <div className="card-body d-grid gap-3">
                <div className="d-flex flex-wrap justify-content-between align-items-start gap-3">
                  <div>
                    <h2 className="h6 fw-bold mb-1">Buku Kas</h2>
                    <p className="small text-muted mb-0">Saldo awal, mutasi masuk dan keluar, lalu saldo akhir bulan.</p>
                  </div>
                  {!readOnly ? <div className="d-flex flex-wrap gap-2 print-hidden">{button('Tambah rekening', 'account')}{button('Mutasi bank lain', 'movement')}</div> : null}
                </div>
                <div className="print-hidden">
                  <select className="form-select form-select-sm" style={{ maxWidth: 280 }} aria-label="Pilih rekening buku kas" value={cashAccount} onChange={(e) => setCashAccount(e.target.value)}>
                    <option value="all">Semua rekening</option>
                    {d.cashBook.accounts.map((a) => <option key={a.accountId} value={a.accountId}>{a.accountName} · {a.bankName}</option>)}
                  </select>
                </div>
                <p className="print-only small mb-0">Rekening: {cashBookName}</p>
                {d.cashBook.accounts.length === 0 ? <div className="print-hidden"><Alert tone="info">Belum ada rekening bank. Tambah rekening dulu untuk mulai mencatat kas.</Alert></div> : null}
                {cashBook ? (
                  <>
                    <div className="row g-2">
                      <div className="col-6 col-lg-3"><div className="rounded border p-3 h-100"><p className="small text-muted mb-1">Saldo awal</p><p className="num fw-semibold mb-0">{fmt(cashBook.opening)}</p></div></div>
                      <div className="col-6 col-lg-3"><div className="rounded border p-3 h-100"><p className="small text-muted mb-1">Masuk</p><p className="num fw-semibold text-success mb-0">{fmt(cashBook.totalIn)}</p></div></div>
                      <div className="col-6 col-lg-3"><div className="rounded border p-3 h-100"><p className="small text-muted mb-1">Keluar</p><p className="num fw-semibold text-danger mb-0">{fmt(cashBook.totalOut)}</p></div></div>
                      <div className="col-6 col-lg-3"><div className="rounded border p-3 h-100"><p className="small text-muted mb-1">Saldo akhir</p><p className="num fw-bold mb-0">{fmt(cashBook.closing)}</p></div></div>
                    </div>
                    <div className="table-responsive-wrap">
                      <table className="table table-sm table-hover align-middle mb-0">
                        <thead><tr className="small text-muted"><th>Tanggal</th><th>Keterangan</th><th>Rekening</th><th className="text-end">Masuk</th><th className="text-end">Keluar</th><th className="text-end">Saldo</th></tr></thead>
                        <tbody>
                          <tr className="table-light">
                            <td className="small">—</td>
                            <td className="small fw-semibold">Saldo awal</td>
                            <td className="small">{cashBookName}</td>
                            <td className="num text-end">—</td>
                            <td className="num text-end">—</td>
                            <td className="num text-end fw-semibold text-nowrap">{fmt(cashBook.opening)}</td>
                          </tr>
                          {cashBook.entries.length === 0 ? <tr><td colSpan={6} className="small text-muted">Belum ada mutasi kas bulan ini.</td></tr> : null}
                          {cashBook.entries.map((entry, index) => (
                            <tr key={`${entry.date}-${entry.kind}-${index}`}>
                              <td className="small text-nowrap">{date(entry.date)}</td>
                              <td className="small">{entry.description}</td>
                              <td className="small">{cashAccount === 'all' ? entry.accountName : cashBookName}</td>
                              <td className="num text-end text-nowrap">{entry.inAmount > 0 ? fmt(entry.inAmount) : '—'}</td>
                              <td className="num text-end text-nowrap">{entry.outAmount > 0 ? fmt(entry.outAmount) : '—'}</td>
                              <td className="num text-end text-nowrap fw-semibold">{fmt(entry.balance)}</td>
                            </tr>
                          ))}
                          <tr className="fw-bold border-top">
                            <td colSpan={3} className="small">Saldo akhir</td>
                            <td className="num text-end text-nowrap">{fmt(cashBook.totalIn)}</td>
                            <td className="num text-end text-nowrap">{fmt(cashBook.totalOut)}</td>
                            <td className="num text-end text-nowrap">{fmt(cashBook.closing)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : null}
              </div>
            </section>
          ) : null}
        </>
      ) : null}

      <Modal
        open={form !== null}
        onClose={() => setForm(null)}
        title={modalTitle}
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
            {form.kind === 'withdrawal' ? (
              <>
                <Select label="Studio" name="studioId" required>{studioOptions}</Select>
                <Select label="Rekening tujuan" name="accountId" required>{accountOptions}</Select>
                <Field label="Bruto" name="gross" type="number" min="1" required />
                <Field label="Biaya penarikan" name="fee" type="number" min="0" defaultValue="0" required />
                <p className="small text-muted mb-0">Diterima di rekening = bruto − biaya.</p>
                <Field label="Tanggal pengajuan (WIB)" name="requestedAt" type="datetime-local" defaultValue={inputDate()} required />
                <Field label="Catatan" name="note" />
              </>
            ) : null}
            {form.kind === 'withdrawalStatus' ? (
              <>
                <Select label="Status baru" name="status" required defaultValue={selectedWithdrawal?.status === 'requested' ? 'transferring' : selectedWithdrawal?.status ?? 'transferring'}>
                  <option value="transferring">Diproses</option>
                  <option value="received">Diterima</option>
                  <option value="failed">Gagal</option>
                </Select>
                <Field label="Tanggal diterima (WIB; isi jika diterima)" name="receivedAt" type="datetime-local" defaultValue={inputDate()} />
                <Field label="Tanggal gagal (WIB; isi jika gagal)" name="failedAt" type="datetime-local" defaultValue={inputDate()} />
                <Field label="Catatan" name="note" defaultValue={selectedWithdrawal?.note ?? ''} />
              </>
            ) : null}
            {form.kind === 'withdrawalProof' ? (
              <>
                <p className="mb-0">Upload screenshot bukti pencairan {selectedWithdrawal ? `untuk ${selectedWithdrawal.studioName} (${date(selectedWithdrawal.receivedAt ?? selectedWithdrawal.failedAt ?? selectedWithdrawal.requestedAt)})` : ''}.</p>
                <input className="form-control" type="file" name="photo" accept="image/jpeg,image/png,image/webp" required />
                <p className="small text-muted mb-0">JPG, PNG, atau WebP. Maksimal 2 MB.</p>
              </>
            ) : null}
            {form.kind === 'expense' ? (
              <>
                <Field label="Tanggal dibayar (WIB)" name="paidAt" type="datetime-local" defaultValue={selectedExpense ? new Date(selectedExpense.paidAt + 7 * 3600_000).toISOString().slice(0, 16) : inputDate()} required />
                <Select label="Kategori" name="category" required defaultValue={selectedExpense?.category ?? 'Uang Makan'}>
                  {EXPENSE_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
                </Select>
                <Select label="Studio" name="studioId" defaultValue={selectedExpense?.studioId ?? ''}>
                  <option value="">Bersama</option>
                  {d?.studios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
                <Select label="Rekening" name="accountId" required defaultValue={selectedExpense?.accountId ?? ''}>
                  {d?.bank.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
                <Field label="Nominal" name="amount" type="number" min="1" defaultValue={selectedExpense?.amount} required />
                <Field label="Catatan" name="note" defaultValue={selectedExpense?.note ?? ''} />
                {form.id ? <Field label="Alasan koreksi" name="reason" required /> : null}
              </>
            ) : null}
            {form.kind === 'asset' ? (
              <>
                <Field label="Nama aset" name="name" defaultValue={selectedAsset?.name} required />
                <Select label="Kelompok" name="category" defaultValue={selectedAsset?.category ?? 'fixed'}>
                  <option value="fixed">Aset tetap</option>
                  <option value="sample">Sampel</option>
                </Select>
                <Select label="Kepemilikan" name="ownership" defaultValue={selectedAsset?.ownership ?? 'owned'}>
                  <option value="owned">Milik Hostlive</option>
                  <option value="borrowed">Pinjaman</option>
                  <option value="supplier_rental">Sewa supplier</option>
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
          </form>
        ) : null}
      </Modal>
    </div>
  );

  function Line({ label, value, bold = false }: { label: string; value: number | null; bold?: boolean }) {
    return (
      <div className={`d-flex align-items-start justify-content-between gap-3 ${bold ? 'border-top pt-2 fw-bold' : ''}`}>
        <span>{label}</span>
        <span className="text-end num">{show(value)}</span>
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

  function Select({ label, name, children, required, defaultValue }: { label: string; name: string; children: React.ReactNode; required?: boolean; defaultValue?: string | number }) {
    return (
      <label className="d-block">
        <span className="form-label">{label}</span>
        <select className="form-select" name={name} required={required} defaultValue={defaultValue}>{children}</select>
      </label>
    );
  }
}
