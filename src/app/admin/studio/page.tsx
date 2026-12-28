import type { Metadata } from 'next';
import { AdminStudioClient } from '@/components/admin/AdminStudioClient';

export const metadata: Metadata = { title: 'Live Studio' };

export default function AdminStudioPage() {
  return <AdminStudioClient />;
}
