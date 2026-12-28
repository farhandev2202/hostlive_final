'use client';

import { useEffect, useState } from 'react';

type Theme = 'light' | 'dark';

export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>('light');

  useEffect(() => {
    const initial = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'dark' : 'light';
    setTheme(initial);
  }, []);

  function toggle() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-bs-theme', next);
    try {
      window.localStorage.setItem('hl_theme', next);
    } catch {
      /* storage can be blocked; theme still applies for this page */
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      className={`btn btn-icon btn-soft-secondary ${className}`.trim()}
      aria-label={theme === 'dark' ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
      title={theme === 'dark' ? 'Mode terang' : 'Mode gelap'}
    >
      <i className={`bx ${theme === 'dark' ? 'bx-sun' : 'bx-moon'}`} style={{ fontSize: 18 }} aria-hidden="true" />
    </button>
  );
}
