import { fail, handleError, ok } from '@/lib/api';
import { parseDateQuery } from '@/lib/dates';
import { getStations, searchTrains } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const from = (url.searchParams.get('from') ?? '').toUpperCase();
    const to = (url.searchParams.get('to') ?? '').toUpperCase();
    const dateParam = url.searchParams.get('date') ?? '';

    const stations = await getStations();
    const origin = stations.find((station) => station.code === from);
    const destination = stations.find((station) => station.code === to);

    if (!origin || !destination) {
      return fail('STATION_NOT_FOUND', "We don't have that station's details currently.", 404);
    }
    if (origin.code === destination.code) {
      return fail('SAME_STATION', 'Boarding and destination can not be the same.', 400);
    }

    const parsed = parseDateQuery(dateParam);
    if (!parsed.ok) {
      return fail(
        parsed.code,
        parsed.code === 'DATE_OUT_OF_RANGE'
          ? 'I can only book from today up to 7 days ahead.'
          : 'I could not understand that date.',
        400
      );
    }

    const trains = await searchTrains(origin.code, destination.code, parsed.date);
    return ok({
      date: parsed.date,
      from: { code: origin.code, name: origin.name },
      to: { code: destination.code, name: destination.name },
      trains,
    });
  } catch (error) {
    return handleError(error);
  }
}
