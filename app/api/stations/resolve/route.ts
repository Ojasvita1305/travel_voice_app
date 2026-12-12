import { handleError, ok } from '@/lib/api';
import { getStations } from '@/lib/db';
import { matchStation } from '@/lib/stationMatcher';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = (url.searchParams.get('q') ?? '').slice(0, 120);
    const stations = await getStations();
    const resolution = matchStation(query, stations);
    return ok(resolution);
  } catch (error) {
    return handleError(error);
  }
}
