import type { Metadata } from 'next';
import { HostHomeClient } from '@/components/host/HostHomeClient';

export const metadata: Metadata = { title: 'Beranda Host' };

export default function HostHomePage() {
  return <HostHomeClient />;
}
