import { fail, handleError, ok } from '@/lib/api';
import { getTicket } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) return fail('NOT_FOUND', 'Booking not found', 404);

    const ticket = await getTicket(id);
    return ok(ticket);
  } catch (error) {
    return handleError(error);
  }
}
