import { fail, handleError, ok } from '@/lib/api';
import { payBooking } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(_request: Request, { params }: { params: { id: string } }) {
  try {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) return fail('NOT_FOUND', 'Booking not found', 404);

    // Reached only from the Pay button handler in the browser. Never by voice.
    const result = await payBooking(id);
    return ok(result);
  } catch (error) {
    return handleError(error);
  }
}
