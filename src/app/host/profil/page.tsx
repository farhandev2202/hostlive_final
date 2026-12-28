import { getCurrentUser } from '@/lib/auth';
import { ProfileClient } from '@/components/shared/ProfileClient';
export default async function Page(){const user=await getCurrentUser();return user?<ProfileClient user={user}/>:null}
