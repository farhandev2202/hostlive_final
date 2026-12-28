import type { Metadata } from 'next';
import { HostSessionsClient } from '@/components/host/HostSessionsClient';

export const metadata: Metadata = { title: 'Performa Saya' };

export default function HostPerformaPage() {
  return <HostSessionsClient mode="performa" />;
}
