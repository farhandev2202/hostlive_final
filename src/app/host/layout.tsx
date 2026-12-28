import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { HostShell } from '@/components/host/HostShell';

export default async function HostLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  // Admins may open the host view too: Risa uses one account to cover or back up sessions.
  return <HostShell user={user}>{children}</HostShell>;
}
