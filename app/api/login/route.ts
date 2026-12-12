import { ok } from '@/lib/api';
import { getDemoUser } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST() {
  const user = await getDemoUser();
  return ok({ user });
}
