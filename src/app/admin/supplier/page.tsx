import type { Metadata } from 'next';
import { AdminSupplierClient } from '@/components/admin/AdminSupplierClient';

export const metadata: Metadata = { title: 'Data Supplier' };

export default function AdminSupplierPage() {
  return <AdminSupplierClient />;
}
