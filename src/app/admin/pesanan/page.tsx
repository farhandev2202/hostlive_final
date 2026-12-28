import type { Metadata } from 'next';
import { AdminOrdersClient } from '@/components/admin/AdminOrdersClient';

export const metadata: Metadata = { title: 'Pesanan' };

export default function AdminPesananPage() {
  return <AdminOrdersClient />;
}
