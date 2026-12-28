'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BrandMark } from '@/components/shared/BrandMark';
import { ThemeToggle } from '@/components/shared/ThemeToggle';
import { BarChart3, History, House, LogOut, UserRound } from '@/components/shared/icons';
import { api } from '@/lib/api-client';
import { APP_VERSION } from '@/lib/app-version';
import type { SessionUser } from '@/lib/auth';

const NAV = [
  { href: '/host', label: 'Beranda', Icon: House },
  { href: '/host/riwayat', label: 'Riwayat Live', Icon: History },
  { href: '/host/performa', label: 'Performa Saya', Icon: BarChart3 },
  { href: '/host/profil', label: 'Profil Saya', Icon: UserRound },
];

export function HostShell({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const html = document.documentElement;
    const apply = () => {
      const small = window.innerWidth <= 1140;
      html.setAttribute('data-menu-size', small ? 'hidden' : 'default');
      if (!small) html.classList.remove('sidebar-enable');
      html.classList.toggle('sidebar-enable', small && mobileOpen);
    };
    apply();
    window.addEventListener('resize', apply);
    return () => {
      window.removeEventListener('resize', apply);
      html.classList.remove('sidebar-enable');
      html.setAttribute('data-menu-size', 'default');
    };
  }, [mobileOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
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

  const isActive = (href: string) => (href === '/host' ? pathname === '/host' : pathname.startsWith(href));

  return (
    <div className="wrapper host-layout">
      {mobileOpen ? <div className="offcanvas-backdrop fade show" onClick={() => setMobileOpen(false)} aria-hidden="true" /> : null}

      <header className="topbar">
        <div className="container-fluid">
          <div className="navbar-header">
            <div className="d-flex align-items-center">
              <div className="topbar-item">
                <button
                  type="button"
                  className="button-toggle-menu host-menu-toggle btn btn-icon btn-soft-secondary me-2 d-inline-flex"
                  onClick={() => setMobileOpen((v) => !v)}
                  aria-label={mobileOpen ? 'Tutup navigasi host' : 'Buka navigasi host'}
                  aria-controls="host-sidebar"
                  aria-expanded={mobileOpen}
                >
                  <i className="bx bx-menu fs-22" aria-hidden="true" />
                </button>
              </div>
              <div className="topbar-item">
                <BrandMark compact subtitle="Ruang host" />
              </div>
            </div>
            <div className="d-flex align-items-center gap-2">
              {user.role === 'admin' ? (
                <Link href="/admin/dashboard" className="btn btn-icon btn-soft-secondary d-none d-sm-inline-flex" aria-label="Buka ruang admin">
                  <i className="bx bx-grid-alt" style={{ fontSize: 18 }} aria-hidden="true" />
                </Link>
              ) : null}
              <ThemeToggle />
              <span className="d-none d-sm-flex align-items-center gap-2">
                <span className="avatar avatar-sm">
                  <span className="avatar-title rounded-circle bg-primary-subtle text-primary fw-bold">{user.initials}</span>
                </span>
                <span className="d-none d-md-flex flex-column lh-1">
                  <span className="fw-semibold text-truncate" style={{ fontSize: 13, maxWidth: 130 }}>{user.name}</span>
                  <span className="text-muted" style={{ fontSize: 11 }}>Host</span>
                </span>
              </span>
              <button type="button" onClick={logout} className="btn btn-icon btn-soft-danger" aria-label="Keluar dari akun">
                <LogOut style={{ fontSize: 18 }} />
              </button>
            </div>
          </div>
        </div>
      </header>

      <aside id="host-sidebar" className="main-nav" aria-label="Navigasi host">
        <div className="logo-box">
          <Link href="/host" className="d-flex align-items-center text-decoration-none">
            <BrandMark tone="on-dark" subtitle="Ruang host" />
          </Link>
        </div>
        <div className="scrollbar" style={{ overflowY: 'auto' }}>
          <ul className="navbar-nav">
            <li className="menu-title">Menu utama</li>
            {NAV.map(({ href, label, Icon }) => {
              const active = isActive(href);
              return (
                <li key={href} className={`nav-item ${active ? 'active' : ''}`}>
                  <Link href={href} className={`nav-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => setMobileOpen(false)}>
                    <span className="nav-icon"><Icon style={{ fontSize: 20 }} /></span>
                    <span className="nav-text">{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </aside>

      <div className="page-content">
        <main className="container-fluid py-4 px-3" style={{ maxWidth: 1200 }}>
          {children}
        </main>
        <footer className="footer">
          <div className="container-fluid">Hostlive · Ruang host · WIB (Asia/Jakarta) · v{APP_VERSION} · © 2026 FarhanDev</div>
        </footer>
      </div>

      <nav className="host-bottom-nav" aria-label="Navigasi host mobile" aria-hidden={mobileOpen || undefined}>
        {NAV.map(({ href, label, Icon }) => {
          const active = isActive(href);
          return (
            <Link key={href} href={href} className={`nav-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
              <Icon style={{ fontSize: 20 }} />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
