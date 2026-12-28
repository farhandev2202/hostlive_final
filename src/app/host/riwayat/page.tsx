import type { Metadata } from 'next';
import { HostSessionsClient } from '@/components/host/HostSessionsClient';

export const metadata: Metadata = { title: 'Riwayat Live' };

export default function HostRiwayatPage() {
  return <HostSessionsClient mode="riwayat" />;
}
