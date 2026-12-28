import type { Metadata } from 'next';
import { AdminSettingsClient } from '@/components/admin/AdminSettingsClient';

export const metadata: Metadata = { title: 'Pengaturan' };

export default function AdminPengaturanPage() {
  return <AdminSettingsClient />;
}
