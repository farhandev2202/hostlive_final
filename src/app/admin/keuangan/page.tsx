import type { Metadata } from 'next';
import { AdminFinanceClient } from '@/components/admin/AdminFinanceClient';

export const metadata: Metadata = { title: 'Keuangan' };

export default function AdminKeuanganPage() {
  return <AdminFinanceClient />;
}
