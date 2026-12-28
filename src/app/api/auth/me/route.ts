import { getCurrentUser } from '@/lib/auth';
import { fail, ok } from '@/lib/http';

export async function GET() {
  try {
    const user = await getCurrentUser();
    return ok({ user });
  } catch (err) {
    return fail(err);
  }
}
