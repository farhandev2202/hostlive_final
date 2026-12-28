'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BrandMark } from '@/components/shared/BrandMark';
import { ThemeToggle } from '@/components/shared/ThemeToggle';
import {
  FileText,
  LayoutDashboard as DashboardIcon,
  LogOut,
  Package,
  Radio,
  Settings,
  ShoppingBag,
  Smartphone,
  UserRound,
  Wallet,
} from '@/components/shared/icons';
import { Alert } from '@/components/shared/ui';
import { api } from '@/lib/api-client';
import { APP_VERSION } from '@/lib/app-version';
import type { AppUpdateInfo } from '@/lib/app-update';
import { fmtWibTime } from '@/lib/time';
import type { SessionUser } from '@/lib/auth';
import { AdminPeriodProvider, useAdminPeriod } from '@/components/admin/admin-period';

const NAV = [
  { href: '/admin/dashboard', label: 'Dashboard', Icon: DashboardIcon },
  { href: '/admin/studio', label: 'Live Studio', Icon: Radio },
  { href: '/admin/pesanan', label: 'Pesanan', Icon: ShoppingBag },
  { href: '/admin/supplier', label: 'Supplier', Icon: Package },
  { href: '/admin/laporan', label: 'Laporan', Icon: FileText },
  { href: '/admin/keuangan', label: 'Keuangan', Icon: Wallet },
  { href: '/admin/pengaturan', label: 'Pengaturan', Icon: Settings },
  { href: '/admin/profil', label: 'Profil Saya', Icon: UserRound },
];

function Clock() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  if (now === null) return <span className="num text-muted small">--.-- WIB</span>;
  return (
    <span className="num text-nowrap small fw-semibold" aria-label={`Waktu sekarang ${fmtWibTime(now)} WIB`}>
      {fmtWibTime(now)} <span className="text-muted fw-normal">WIB</span>
    </span>
  );
}

function MonthPicker() {
  const { month, setMonth } = useAdminPeriod();

  function shift(delta: number) {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    setMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }

  return (
    <div className="d-inline-flex align-items-center gap-1" role="group" aria-label="Periode bulan">
      <button type="button" onClick={() => shift(-1)} className="btn btn-light btn-sm btn-icon" aria-label="Bulan sebelumnya">
        <i className="bx bx-chevron-left fs-18" aria-hidden="true" />
      </button>
      <input
        type="month"
        value={month}
        onChange={(e) => {
          if (e.target.value) setMonth(e.target.value);
        }}
        className="form-control form-control-sm num fw-semibold"
        style={{ width: 150 }}
        aria-label="Periode bulan"
      />
      <button type="button" onClick={() => shift(1)} className="btn btn-light btn-sm btn-icon" aria-label="Bulan berikutnya">
        <i className="bx bx-chevron-right fs-18" aria-hidden="true" />
      </button>
    </div>
  );
}

export function AdminShell({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  return (
    <AdminPeriodProvider>
      <AdminShellLayout user={user}>{children}</AdminShellLayout>
    </AdminPeriodProvider>
  );
}

function AdminShellLayout({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);

  useEffect(() => {
    let alive = true;
    api<AppUpdateInfo>('/api/app-update')
      .then((data) => { if (alive) setUpdateInfo(data); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const html = document.documentElement;
    const apply = () => {
      const small = window.innerWidth <= 1140;
      if (small) {
        html.setAttribute('data-menu-size', 'hidden');
        html.classList.toggle('sidebar-enable', mobileOpen);
      } else {
        html.setAttribute('data-menu-size', collapsed ? 'condensed' : 'default');
        html.classList.remove('sidebar-enable');
      }
    };
    apply();
    window.addEventListener('resize', apply);
    return () => {
      window.removeEventListener('resize', apply);
      html.classList.remove('sidebar-enable');
      html.setAttribute('data-menu-size', 'default');
    };
  }, [collapsed, mobileOpen]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      /* redirect tetap membersihkan tampilan */
    }
    router.replace('/login');
    router.refresh();
  }

  return (
    <div className="wrapper">
      {mobileOpen ? <div className="offcanvas-backdrop fade show" onClick={() => setMobileOpen(false)} aria-hidden="true" /> : null}

      <header className="topbar">
        <div className="container-fluid">
          <div className="navbar-header">
            <div className="d-flex align-items-center">
              <div className="topbar-item">
                <button
                  type="button"
                  className="button-toggle-menu btn btn-icon btn-soft-secondary me-2"
                  onClick={() => (window.innerWidth <= 1140 ? setMobileOpen((v) => !v) : setCollapsed((v) => !v))}
                  aria-label={mobileOpen ? 'Tutup navigasi admin' : 'Buka navigasi admin'}
                  aria-controls="admin-sidebar"
                  aria-expanded={mobileOpen}
                >
                  <i className="bx bx-menu fs-22" aria-hidden="true" />
                </button>
              </div>
              <div className="topbar-item d-lg-none">
                <BrandMark compact subtitle="Ruang admin" />
              </div>
              <div className="topbar-item d-none d-lg-flex">
                <span className="fw-semibold text-muted">Ruang admin</span>
              </div>
            </div>
            <div className="d-flex align-items-center gap-2">
              <div className="topbar-item d-none d-md-flex">
                <MonthPicker />
              </div>
              <div className="topbar-item d-none d-xl-flex">
                <Clock />
              </div>
              <div className="topbar-item">
                <ThemeToggle />
              </div>
              <div className="topbar-item d-none d-md-flex align-items-center gap-2">
                <span className="avatar avatar-sm">
                  <span className="avatar-title rounded-circle bg-primary-subtle text-primary fw-bold">{user.initials}</span>
                </span>
                <span className="d-none d-lg-flex flex-column lh-1">
                  <span className="fw-semibold text-truncate" style={{ fontSize: 13, maxWidth: 120 }}>{user.name}</span>
                  <span className="text-muted" style={{ fontSize: 11 }}>Admin</span>
                </span>
              </div>
              <button type="button" onClick={logout} className="btn btn-icon btn-soft-danger" aria-label="Keluar dari akun">
                <LogOut style={{ fontSize: 18 }} />
              </button>
            </div>
          </div>
        </div>
      </header>

      <aside id="admin-sidebar" className="main-nav" aria-label="Navigasi admin">
        <div className="logo-box">
          <Link href="/admin/dashboard" className="d-flex align-items-center text-decoration-none" aria-label="Hostlive — Dashboard admin">
            <BrandMark tone="on-dark" compact={collapsed} subtitle={collapsed ? undefined : 'Ruang admin'} />
          </Link>
        </div>
        <div className="scrollbar" style={{ overflowY: 'auto' }}>
          <ul className="navbar-nav" id="navbar-nav">
            <li className="menu-title">Menu utama</li>
            {NAV.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              const { Icon } = item;
              return (
                <li key={item.href} className={`nav-item ${active ? 'active' : ''}`}>
                  <Link href={item.href} className={`nav-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
                    <span className="nav-icon"><Icon style={{ fontSize: 20 }} /></span>
                    <span className="nav-text">{item.label}</span>
                  </Link>
                </li>
              );
            })}
            <li className="menu-title">Workspace</li>
            <li className="nav-item">
              <Link href="/host" className="nav-link">
                <span className="nav-icon"><Smartphone style={{ fontSize: 20 }} /></span>
                <span className="nav-text">Tampilan Host</span>
              </Link>
            </li>
          </ul>
        </div>
      </aside>

      <div className="page-content">
        <div className="container-fluid py-4 px-3">
          {updateInfo?.updateAvailable ? (
            <div className="mb-3 print-hidden">
              <Alert tone="info">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                  <span>Pembaruan aplikasi tersedia: <strong>v{updateInfo.latestVersion}</strong> (terpasang v{updateInfo.currentVersion}).</span>
                  <Link href="/admin/pengaturan#pembaruan" className="btn btn-sm btn-primary">Lihat pembaruan</Link>
                </div>
              </Alert>
            </div>
          ) : null}
          {children}
        </div>
        <footer className="footer">
          <div className="container-fluid">
            <div>Hostlive · Operasional studio live · WIB (Asia/Jakarta) · v{APP_VERSION} · © 2026 FarhanDev</div>
          </div>
        </footer>
      </div>
    </div>
  );
}
