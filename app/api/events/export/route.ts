import { handleError, ok } from '@/lib/api';
import { listEvents } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const events = await listEvents(500);
    return ok({ events, exportedAt: new Date().toISOString() });
  } catch (error) {
    return handleError(error);
  }
}
