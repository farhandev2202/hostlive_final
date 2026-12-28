'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarPlus } from '@/components/shared/icons';
import { api, errorMessage } from '@/lib/api-client';
import { Alert, Modal, Spinner } from '@/components/shared/ui';
import { fromWibInputValue, toWibInputValue } from '@/lib/time';
import type { AdminSettings } from '@/components/admin/SessionDetailDrawer';

export type MissedPrefill = {
  studioId?: string;
  startMs?: number;
  endMs?: number;
};

export function AddMissedSessionModal({
  open,
  onClose,
  onCreated,
  settings,
  prefill,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (sessionId: number) => void;
  settings: AdminSettings | null;
  prefill: MissedPrefill | null;
}) {
  const [studioId, setStudioId] = useState('');
  const [hostId, setHostId] = useState('');
  const [type, setType] = useState<'per_session' | 'fulltime'>('per_session');
  const [startValue, setStartValue] = useState('');
  const [endValue, setEndValue] = useState('');
  const [viewersValue, setViewersValue] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const now = Date.now();
    setStudioId(prefill?.studioId ?? settings?.studios.find((s) => s.active)?.id ?? '');
    setHostId('');
    setType('per_session');
    setStartValue(toWibInputValue(prefill?.startMs ?? now - 30 * 60000));
    setEndValue(toWibInputValue(prefill?.endMs ?? now));
    setViewersValue('');
    setReason('');
    setError(null);
  }, [open, prefill, settings]);

  const hosts = useMemo(() => {
    if (!settings) return [];
    return settings.users.filter((u) => u.active && u.studios.includes(studioId));
  }, [settings, studioId]);

  useEffect(() => {
    if (!open) return;
    if (!hostId || !hosts.some((h) => h.id === hostId)) setHostId(hosts[0]?.id ?? '');
  }, [hosts, hostId, open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const startMs = fromWibInputValue(startValue);
    const endMs = fromWibInputValue(endValue);
    if (!studioId || !hostId) {
      setError('Pilih studio dan pelaksana.');
      return;
    }
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
      setError('Waktu mulai dan selesai wajib diisi.');
      return;
    }
    if (!reason.trim()) {
      setError('Alasan sesi terlewat wajib diisi.');
      return;
    }
    const vRaw = viewersValue.trim();
    if (vRaw !== '' && !/^\d+$/.test(vRaw)) {
      setError('Viewers harus bilangan bulat 0 atau lebih, atau dikosongkan.');
      return;
    }
    setBusy(true);
    try {
      const detail = await api<{ session: { id: number } }>('/api/admin/sessions', {
        method: 'POST',
        body: JSON.stringify({
          studioId,
          hostId,
          type,
          actualStartMs: Math.round(startMs),
          actualEndMs: Math.round(endMs),
          viewers: vRaw === '' ? null : Number(vRaw),
          reason: reason.trim(),
        }),
      });
      onCreated(detail.session.id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tambah sesi terlewat"
      description="Viewers kosong = menunggu hasil."
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-light" onClick={onClose}>Batal</button>
          <button type="submit" form="missed-form" className="btn btn-primary" disabled={busy}>
            {busy ? <Spinner /> : <CalendarPlus />}
            Simpan Sesi
          </button>
        </>
      }
    >
      <form id="missed-form" onSubmit={submit} noValidate>
        {error ? <div className="mb-3"><Alert tone="error">{error}</Alert></div> : null}
        <div className="row g-3">
          <div className="col-sm-6">
            <label htmlFor="missed-studio" className="form-label">Studio</label>
            <select id="missed-studio" className="form-select" value={studioId} onChange={(e) => setStudioId(e.target.value)}>
              {(settings?.studios ?? []).filter((s) => s.active).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div className="col-sm-6">
            <label htmlFor="missed-host" className="form-label">Pelaksana terkonfirmasi</label>
            <select id="missed-host" className="form-select" value={hostId} onChange={(e) => setHostId(e.target.value)}>
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>{h.name}</option>
              ))}
            </select>
            <p className="form-text mb-0">Pilih host yang dikonfirmasi.</p>
          </div>
          <div className="col-sm-6">
            <label htmlFor="missed-type" className="form-label">Tipe live</label>
            <select id="missed-type" className="form-select" value={type} onChange={(e) => setType(e.target.value as 'per_session' | 'fulltime')}>
              <option value="per_session">Per Sesi</option>
              <option value="fulltime">Fulltime</option>
            </select>
          </div>
          <div className="col-sm-6">
            <label htmlFor="missed-viewers" className="form-label">Viewers (opsional)</label>
            <input
              id="missed-viewers"
              type="number"
              min={0}
              step={1}
              className="form-control num"
              placeholder="kosong = menunggu hasil"
              value={viewersValue}
              onChange={(e) => setViewersValue(e.target.value)}
            />
          </div>
          <div className="col-sm-6">
            <label htmlFor="missed-start" className="form-label">Mulai aktual (WIB)</label>
            <input id="missed-start" type="datetime-local" step={1} className="form-control num" value={startValue} onChange={(e) => setStartValue(e.target.value)} />
          </div>
          <div className="col-sm-6">
            <label htmlFor="missed-end" className="form-label">Selesai aktual (WIB)</label>
            <input id="missed-end" type="datetime-local" step={1} className="form-control num" value={endValue} onChange={(e) => setEndValue(e.target.value)} />
          </div>
          <div className="col-12">
            <label htmlFor="missed-reason" className="form-label">Alasan dan sumber konfirmasi</label>
            <textarea
              id="missed-reason"
              rows={3}
              className="form-control"
              placeholder="mis. host lupa menekan mulai; dikonfirmasi lewat chat dan pesanan di rentang 08.01–08.04"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}
