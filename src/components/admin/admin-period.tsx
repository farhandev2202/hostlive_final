'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { currentWibMonth } from '@/lib/period';

const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const STORAGE_KEY = 'hl_admin_month';

type AdminPeriodValue = {
  month: string;
  setMonth: (month: string) => void;
  monthLabel: string;
};

const AdminPeriodContext = createContext<AdminPeriodValue | null>(null);

export function monthLabelOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return month;
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

export function AdminPeriodProvider({ children }: { children: React.ReactNode }) {
  const [month, setMonthState] = useState(() => currentWibMonth());

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('month');
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      stored = null;
    }
    if (fromUrl && MONTH_PATTERN.test(fromUrl)) {
      setMonthState(fromUrl);
    } else if (stored && MONTH_PATTERN.test(stored)) {
      setMonthState(stored);
      const url = new URL(window.location.href);
      url.searchParams.set('month', stored);
      window.history.replaceState(null, '', url);
    }
  }, []);

  const setMonth = useCallback((next: string) => {
    if (!MONTH_PATTERN.test(next)) return;
    setMonthState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage can be blocked in private mode; state still works */
    }
    const url = new URL(window.location.href);
    url.searchParams.set('month', next);
    window.history.replaceState(null, '', url);
  }, []);

  const value = useMemo(() => ({ month, setMonth, monthLabel: monthLabelOf(month) }), [month, setMonth]);
  return <AdminPeriodContext.Provider value={value}>{children}</AdminPeriodContext.Provider>;
}

export function useAdminPeriod(): AdminPeriodValue {
  const ctx = useContext(AdminPeriodContext);
  if (!ctx) throw new Error('useAdminPeriod harus dipakai di dalam AdminPeriodProvider');
  return ctx;
}
