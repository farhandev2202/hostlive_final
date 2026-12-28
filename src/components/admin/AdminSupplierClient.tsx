'use client';

import { useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { usePolling } from '@/components/shared/hooks';
import { Alert, Modal, Spinner } from '@/components/shared/ui';
import { Pencil, Plus, RefreshCw, Trash2 } from '@/components/shared/icons';
import { api, errorMessage } from '@/lib/api-client';
import { formatRupiah } from '@/lib/money';

type Sample = { id: number; name: string; bookValue: number; ownership: string; acquiredAt: number };
type Supplier = { id: number; name: string; phone: string; address: string; samples: Sample[] };
type SupplierRow = Supplier & { ownedTotal: number; rentalTotal: number };
type SupplierForm = { supplier?: Supplier };
type SampleForm = { supplier: Supplier; sample?: Sample };
type DeleteTarget = { kind: 'supplier'; supplier: Supplier } | { kind: 'sample'; supplier: Supplier; sample: Sample };

const ownershipLabel: Record<string, string> = { owned: 'Hak milik', supplier_rental: 'Sewa dari supplier', borrowed: 'Pinjaman' };
const ownershipBadge: Record<string, string> = { owned: 'bg-success-subtle text-success', supplier_rental: 'bg-warning-subtle text-warning', borrowed: 'bg-secondary-subtle text-secondary' };

function Field({ label, ...props }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = props.id ?? `supplier-${props.name}`;
  return (
    <div>
      <label htmlFor={id} className="form-label fw-semibold">{label}</label>
      <input id={id} className="form-control" {...props} />
    </div>
  );
}

export function AdminSupplierClient() {
  const { data, error, loading, refreshing, reload } = usePolling<{ suppliers: Supplier[] }>('/api/suppliers', 0);
  const [supplierForm, setSupplierForm] = useState<SupplierForm | null>(null);
  const [sampleForm, setSampleForm] = useState<SampleForm | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const suppliers: SupplierRow[] = (data?.suppliers ?? []).map((supplier) => {
    const totals = supplier.samples.reduce(
      (acc, sample) => {
        if (sample.ownership === 'owned') acc.owned += sample.bookValue;
        else if (sample.ownership === 'supplier_rental') acc.rental += sample.bookValue;
        return acc;
      },
      { owned: 0, rental: 0 },
    );
    return { ...supplier, ownedTotal: totals.owned, rentalTotal: totals.rental };
  });
  const query = search.trim().toLowerCase();
  const visibleSuppliers = query ? suppliers.filter((s) => `${s.name} ${s.phone} ${s.address}`.toLowerCase().includes(query)) : suppliers;
  const detailSupplier = suppliers.find((s) => s.id === detailId) ?? null;

  async function saveSupplier(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!supplierForm) return;
    const values = Object.fromEntries(new FormData(e.currentTarget).entries());
    const body = { name: String(values.name ?? ''), phone: String(values.phone ?? ''), address: String(values.address ?? '') };
    setBusy(true);
    setFormError(null);
    try {
      if (supplierForm.supplier) {
        await api(`/api/suppliers/${supplierForm.supplier.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        setNotice('Supplier diperbarui.');
      } else {
        await api('/api/suppliers', { method: 'POST', body: JSON.stringify(body) });
        setNotice('Supplier ditambahkan.');
      }
      setSupplierForm(null);
      await reload();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveSample(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!sampleForm) return;
    const values = Object.fromEntries(new FormData(e.currentTarget).entries());
    const body = { name: String(values.name ?? ''), bookValue: Number(values.bookValue ?? 0), ownership: String(values.ownership ?? 'owned') };
    setBusy(true);
    setFormError(null);
    try {
      const base = `/api/suppliers/${sampleForm.supplier.id}/samples`;
      if (sampleForm.sample) {
        await api(`${base}/${sampleForm.sample.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        setNotice('Sample diperbarui.');
      } else {
        await api(base, { method: 'POST', body: JSON.stringify(body) });
        setNotice('Sample ditambahkan dan tercatat di Keuangan → Aset.');
      }
      const supplierId = sampleForm.supplier.id;
      setSampleForm(null);
      await reload();
      setDetailId(supplierId);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setBusy(true);
    setFormError(null);
    try {
      if (target.kind === 'supplier') {
        await api(`/api/suppliers/${target.supplier.id}`, { method: 'DELETE' });
        setNotice('Supplier dihapus.');
      } else {
        await api(`/api/suppliers/${target.supplier.id}/samples/${target.sample.id}`, { method: 'DELETE' });
        setNotice('Sample dihapus dari daftar supplier dan Keuangan → Aset.');
      }
      setDeleteTarget(null);
      await reload();
      setDetailId(target.kind === 'sample' ? target.supplier.id : null);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function openSupplierForm(supplier?: Supplier) {
    setFormError(null);
    setSupplierForm({ supplier });
  }

  function openSampleForm(supplier: Supplier, sample?: Sample) {
    setFormError(null);
    setDetailId(null);
    setSampleForm({ supplier, sample });
  }

  function openDelete(target: DeleteTarget) {
    setFormError(null);
    setDetailId(null);
    setDeleteTarget(target);
  }

  return (
    <div>
      <div className="app-page-header">
        <div>
          <h1 className="app-page-title">Data Supplier</h1>
          <p className="mb-0 small text-muted">Catat kontak supplier dan sample yang didapat. Sample otomatis tercatat di Keuangan → Aset.</p>
        </div>
        <div className="d-flex flex-wrap align-items-center gap-2">
          <button type="button" className="btn btn-light" onClick={() => void reload()} disabled={refreshing}>
            <RefreshCw /> {refreshing ? 'Memuat…' : 'Muat ulang'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => openSupplierForm()}>
            <Plus /> Tambah supplier
          </button>
        </div>
      </div>

      {notice ? <div className="mb-3"><Alert tone="ok">{notice}</Alert></div> : null}
      {error ? <div className="mb-3"><Alert tone="error">{error}</Alert></div> : null}

      {loading && !data ? (
        <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-muted"><Spinner /> Memuat data supplier…</div>
      ) : suppliers.length === 0 ? (
        <div className="card"><div className="card-body text-center text-muted py-5">Belum ada supplier. Klik &quot;Tambah supplier&quot; untuk mulai mendata.</div></div>
      ) : (
        <>
          <div className="card mb-3">
            <div className="card-body">
              <div className="row g-2 align-items-end">
                <div className="col-12 col-md-6">
                  <label htmlFor="supplier-search" className="form-label small fw-semibold">Cari supplier</label>
                  <input
                    id="supplier-search"
                    type="search"
                    className="form-control"
                    placeholder="Nama, nomor HP, atau alamat"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <div className="col-12 col-md-6 text-md-end small text-muted">
                  {visibleSuppliers.length} dari {suppliers.length} supplier
                </div>
              </div>
            </div>
          </div>

          <section className="card">
            <div className="table-responsive-wrap">
              <table className="table table-hover align-middle mb-0" style={{ minWidth: 780 }}>
                <thead>
                  <tr className="small text-muted">
                    <th>Supplier</th>
                    <th>No HP</th>
                    <th className="text-end">Sample</th>
                    <th className="text-end">Total hak milik</th>
                    <th className="text-end">Total sewa</th>
                    <th>Tindakan</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSuppliers.length === 0 ? (
                    <tr><td colSpan={6} className="text-center small text-muted py-4">Tidak ada supplier yang cocok dengan pencarian.</td></tr>
                  ) : visibleSuppliers.map((supplier) => (
                    <tr key={supplier.id}>
                      <td className="small">
                        <span className="fw-semibold d-block">{supplier.name}</span>
                        <span className="text-muted">{supplier.address}</span>
                      </td>
                      <td className="small text-nowrap">{supplier.phone}</td>
                      <td className="num text-end">{supplier.samples.length}</td>
                      <td className="num text-end text-nowrap">{formatRupiah(supplier.ownedTotal)}</td>
                      <td className="num text-end text-nowrap">{formatRupiah(supplier.rentalTotal)}</td>
                      <td className="text-nowrap">
                        <button type="button" className="btn btn-light btn-sm me-2" onClick={() => setDetailId(supplier.id)}>Detail</button>
                        <button type="button" className="btn btn-link btn-sm p-0 me-2" onClick={() => openSupplierForm(supplier)}>Edit</button>
                        <button type="button" className="btn btn-link btn-sm p-0" onClick={() => openDelete({ kind: 'supplier', supplier })}>Hapus</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <Modal
        open={detailSupplier !== null}
        onClose={() => setDetailId(null)}
        title={detailSupplier?.name ?? 'Detail supplier'}
        description={detailSupplier ? `${detailSupplier.phone} · ${detailSupplier.address}` : undefined}
        size="lg"
        side
        footer={<button type="button" className="btn btn-light" onClick={() => setDetailId(null)}>Tutup</button>}
      >
        {detailSupplier ? (
          <div>
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
              <h3 className="h6 fw-semibold mb-0">Sample didapat</h3>
              <button type="button" className="btn btn-soft-primary btn-sm" onClick={() => openSampleForm(detailSupplier)}>
                <Plus /> Tambah sample
              </button>
            </div>

            <div className="row g-2 mb-3">
              <div className="col-6">
                <div className="rounded-3 bg-body-tertiary border p-2 px-3 h-100">
                  <p className="small text-muted mb-1">Total hak milik</p>
                  <p className="fw-bold num mb-0" style={{ fontSize: 16 }}>{formatRupiah(detailSupplier.ownedTotal)}</p>
                </div>
              </div>
              <div className="col-6">
                <div className="rounded-3 bg-body-tertiary border p-2 px-3 h-100">
                  <p className="small text-muted mb-1">Total sewa</p>
                  <p className="fw-bold num mb-0" style={{ fontSize: 16 }}>{formatRupiah(detailSupplier.rentalTotal)}</p>
                </div>
              </div>
            </div>

            {detailSupplier.samples.length === 0 ? (
              <p className="small text-muted mb-0">Belum ada sample dari supplier ini.</p>
            ) : (
              <div className="table-responsive-wrap">
                <table className="table table-sm table-hover align-middle mb-0" style={{ minWidth: 520 }}>
                  <thead>
                    <tr className="small text-muted">
                      <th>Nama barang</th>
                      <th className="text-end">Harga</th>
                      <th>Tipe</th>
                      <th>Tindakan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detailSupplier.samples.map((sample) => (
                      <tr key={sample.id}>
                        <td className="small">{sample.name}</td>
                        <td className="num text-end text-nowrap">{formatRupiah(sample.bookValue)}</td>
                        <td className="small"><span className={`badge ${ownershipBadge[sample.ownership] ?? 'bg-secondary-subtle text-secondary'}`}>{ownershipLabel[sample.ownership] ?? sample.ownership}</span></td>
                        <td className="text-nowrap">
                          <button type="button" className="btn btn-link btn-sm p-0 me-3" onClick={() => openSampleForm(detailSupplier, sample)}>Edit</button>
                          <button type="button" className="btn btn-link btn-sm p-0" onClick={() => openDelete({ kind: 'sample', supplier: detailSupplier, sample })}>Hapus</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={supplierForm !== null}
        onClose={() => { if (!busy) setSupplierForm(null); }}
        title={supplierForm?.supplier ? 'Edit supplier' : 'Tambah supplier'}
        description="Data kontak supplier, tidak terikat studio."
        footer={
          <>
            <button type="button" className="btn btn-light" onClick={() => setSupplierForm(null)} disabled={busy}>Batal</button>
            <button type="submit" form="supplier-form" className="btn btn-primary" disabled={busy}>
              {busy ? <Spinner /> : null} Simpan
            </button>
          </>
        }
      >
        {supplierForm ? (
          <form id="supplier-form" onSubmit={saveSupplier} className="d-grid gap-3 small">
            {formError ? <Alert tone="error">{formError}</Alert> : null}
            <Field label="Nama supplier" name="name" defaultValue={supplierForm.supplier?.name} minLength={2} maxLength={120} required />
            <Field label="Nomor HP" name="phone" type="tel" defaultValue={supplierForm.supplier?.phone} minLength={3} maxLength={30} required />
            <div>
              <label htmlFor="supplier-address" className="form-label fw-semibold">Alamat</label>
              <textarea id="supplier-address" name="address" rows={3} className="form-control" defaultValue={supplierForm.supplier?.address} maxLength={500} required />
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={sampleForm !== null}
        onClose={() => { if (!busy) setSampleForm(null); }}
        title={sampleForm?.sample ? 'Edit sample' : 'Tambah sample'}
        description={sampleForm ? `Supplier: ${sampleForm.supplier.name}` : undefined}
        footer={
          <>
            <button type="button" className="btn btn-light" onClick={() => setSampleForm(null)} disabled={busy}>Batal</button>
            <button type="submit" form="sample-form" className="btn btn-primary" disabled={busy}>
              {busy ? <Spinner /> : null} Simpan
            </button>
          </>
        }
      >
        {sampleForm ? (
          <form id="sample-form" onSubmit={saveSample} className="d-grid gap-3 small">
            {formError ? <Alert tone="error">{formError}</Alert> : null}
            <Field label="Nama barang" name="name" defaultValue={sampleForm.sample?.name} maxLength={160} required />
            <Field label="Harga (Rp)" name="bookValue" type="number" min={0} step={1} defaultValue={sampleForm.sample?.bookValue ?? ''} required />
            <div>
              <label htmlFor="sample-ownership" className="form-label fw-semibold">Tipe</label>
              <select id="sample-ownership" name="ownership" className="form-select" defaultValue={sampleForm.sample?.ownership === 'supplier_rental' ? 'supplier_rental' : 'owned'}>
                <option value="owned">Hak milik</option>
                <option value="supplier_rental">Sewa dari supplier</option>
              </select>
              <p className="form-text mb-0">Hak milik dihitung sebagai sampel milik Hostlive; sewa hanya dicatat sebagai daftar.</p>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={deleteTarget !== null}
        onClose={() => { if (!busy) setDeleteTarget(null); }}
        title={deleteTarget?.kind === 'supplier' ? 'Hapus supplier?' : 'Hapus sample?'}
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-light" onClick={() => setDeleteTarget(null)} disabled={busy}>Batal</button>
            <button type="button" className="btn btn-danger" onClick={() => void confirmDelete()} disabled={busy}>
              {busy ? <Spinner /> : null} Ya, Hapus
            </button>
          </>
        }
      >
        {formError ? <div className="mb-3"><Alert tone="error">{formError}</Alert></div> : null}
        {deleteTarget?.kind === 'supplier' ? (
          <p className="mb-0 small">Supplier <strong>{deleteTarget.supplier.name}</strong> akan dihapus. Supplier yang masih memiliki sample tidak dapat dihapus.</p>
        ) : deleteTarget ? (
          <p className="mb-0 small">Sample <strong>{deleteTarget.sample.name}</strong> akan dihapus dari daftar supplier dan dari Keuangan → Aset.</p>
        ) : null}
      </Modal>
    </div>
  );
}
