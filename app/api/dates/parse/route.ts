import { fail, handleError, ok } from '@/lib/api';
import { BOOKING_WINDOW_DAYS, formatLong, parseDateQuery } from '@/lib/dates';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = (url.searchParams.get('q') ?? '').slice(0, 80);
    const result = parseDateQuery(query);

    if (!result.ok) {
      return fail(
        result.code,
        result.code === 'DATE_OUT_OF_RANGE'
          ? `I can only book from today up to ${BOOKING_WINDOW_DAYS} days ahead.`
          : 'I could not understand that date.',
        400
      );
    }

    return ok({ date: result.date, formatted: formatLong(result.date) });
  } catch (error) {
    return handleError(error);
  }
}
