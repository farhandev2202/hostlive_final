'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { SessionUser } from '@/lib/auth';
import { Alert, Spinner } from '@/components/shared/ui';

export function ProfileClient({ user }: { user: SessionUser }) {
  const router = useRouter();
  const [name, setName] = useState(user.name);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [photo, setPhoto] = useState(Date.now());
  const [avatarError, setAvatarError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setAvatarError(false);
  }, [photo]);

  async function json(action: object) {
    const res = await fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action),
    });
    const body = await res.json();
    if (!res.ok) throw Error(body.error?.message || 'Gagal menyimpan.');
    return body;
  }

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    setBusy('name');
    try {
      await json({ action: 'name', name });
      setMessage('Nama berhasil disimpan.');
      router.refresh();
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    if (next !== confirm) {
      setMessage('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setBusy('password');
    try {
      await json({ action: 'password', currentPassword: current, newPassword: next });
      setCurrent('');
      setNext('');
      setConfirm('');
      setMessage('Kata sandi berhasil diganti. Perangkat lain telah keluar.');
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function upload(file: File) {
    const form = new FormData();
    form.set('photo', file);
    setBusy('avatar');
    try {
      const res = await fetch('/api/profile/avatar', { method: 'PUT', body: form });
      const body = await res.json();
      if (!res.ok) {
        setMessage(body.error?.message || 'Foto gagal disimpan.');
        return;
      }
      setPhoto(Date.now());
      setMessage('Foto berhasil disimpan.');
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy('avatar');
    try {
      const res = await fetch('/api/profile/avatar', { method: 'DELETE' });
      if (res.ok) {
        setPhoto(Date.now());
        setMessage('Foto dihapus.');
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="container py-4" style={{ maxWidth: 820 }}>
      <div className="app-page-header">
        <div>
          <h1 className="app-page-title">Profil Saya</h1>
          <p className="mb-0 small text-muted">Foto, nama, dan kata sandi akun Anda.</p>
        </div>
      </div>

      {message ? <Alert tone="info">{message}</Alert> : null}

      <div className="card mt-3">
        <div className="card-body">
          <h2 className="h5 fw-bold mb-3">Foto profil</h2>
          <div className="d-flex flex-wrap align-items-center gap-3">
            <img
              src={avatarError ? '/design-assets/assets/images/users/dummy-avatar.jpg' : `/api/profile/avatar?v=${photo}`}
              alt="Foto profil"
              onError={() => setAvatarError(true)}
              className="rounded-circle border"
              width={88}
              height={88}
              style={{ objectFit: 'cover' }}
            />
            <div className="d-flex flex-column gap-2">
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                aria-label="Pilih foto profil"
                className="form-control"
                disabled={busy !== null}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                }}
              />
              <div>
                <button type="button" className="btn btn-light btn-sm" onClick={remove} disabled={busy !== null}>
                  {busy === 'avatar' ? <Spinner /> : <i className="bx bx-trash" aria-hidden="true" />}
                  Hapus foto
                </button>
              </div>
              <span className="small text-muted">JPG, PNG, atau WebP. Maksimal 2 MB.</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card mt-3">
        <form className="card-body" onSubmit={saveName}>
          <h2 className="h5 fw-bold mb-3">Informasi akun</h2>
          <div className="mb-3">
            <label htmlFor="profile-name" className="form-label">Nama lengkap</label>
            <input
              id="profile-name"
              className="form-control"
              value={name}
              maxLength={60}
              required
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="row g-2 mb-3 small">
            <div className="col-sm-6"><span className="text-muted">Username:</span> <strong>{user.username}</strong></div>
            <div className="col-sm-6"><span className="text-muted">Peran:</span> <strong>{user.role === 'admin' ? 'Admin' : 'Host'}</strong></div>
          </div>
          <button className="btn btn-primary" disabled={busy !== null}>
            {busy === 'name' ? <Spinner /> : null}
            Simpan nama
          </button>
        </form>
      </div>

      <div className="card mt-3">
        <form className="card-body" onSubmit={savePassword}>
          <h2 className="h5 fw-bold mb-3">Ganti kata sandi</h2>
          <div className="mb-3">
            <label htmlFor="profile-current" className="form-label">Kata sandi saat ini</label>
            <input id="profile-current" className="form-control" type="password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
          </div>
          <div className="mb-3">
            <label htmlFor="profile-next" className="form-label">Kata sandi baru</label>
            <input id="profile-next" className="form-control" type="password" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} />
          </div>
          <div className="mb-3">
            <label htmlFor="profile-confirm" className="form-label">Ulangi kata sandi baru</label>
            <input id="profile-confirm" className="form-control" type="password" required minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          <button className="btn btn-primary" disabled={busy !== null}>
            {busy === 'password' ? <Spinner /> : null}
            Ganti kata sandi
          </button>
        </form>
      </div>
    </div>
  );
}
