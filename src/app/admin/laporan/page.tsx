import type { Metadata } from 'next';
import { AdminReportClient } from '@/components/admin/AdminReportClient';

export const metadata: Metadata = { title: 'Laporan' };

export default function AdminLaporanPage() {
  return <AdminReportClient />;
}
