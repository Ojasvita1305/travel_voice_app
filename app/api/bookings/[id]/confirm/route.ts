import { fail, handleError, ok, readJson } from '@/lib/api';
import { confirmBooking } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) return fail('NOT_FOUND', 'Booking not found', 404);

    const body = await readJson<{ token?: string; explicit?: boolean }>(request);

    // Server enforcement (G-01): a token issued with the summary and an
    // explicit true flag are both required. There is no path here from the
    // language model.
    const result = await confirmBooking(id, String(body.token ?? ''), body.explicit === true);
    return ok(result);
  } catch (error) {
    return handleError(error);
  }
}
