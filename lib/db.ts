import { createHash, randomBytes, randomInt } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import type {
  BookingSummary,
  ClassCode,
  ClassOffer,
  Passenger,
  Station,
  TicketData,
  TrainResult,
} from './types';
import { durationMinutes, hhmm } from './dates';

/**
 * The only file that touches the database. Parameterised raw SQL, no ORM
 * (10.6). Nothing that can be calculated is stored (G-07): seats left is
 * capacity minus live bookings, computed on every read.
 */

export class DbError extends Error {
  code: string;
  field?: string;

  constructor(code: string, message?: string, field?: string) {
    super(message ?? code);
    this.code = code;
    this.field = field;
  }
}

let cached: ReturnType<typeof neon> | null = null;

function sql() {
  if (!process.env.DATABASE_URL) {
    throw new DbError('DATABASE_UNAVAILABLE', 'DATABASE_URL is not set');
  }
  if (!cached) cached = neon(process.env.DATABASE_URL);
  return cached;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Health check used by the UI to show a clear message when the DB is down. */
export async function ping(): Promise<boolean> {
  const rows = (await sql()`select 1 as ok`) as unknown as Array<{ ok: number }>;
  return rows.length > 0;
}

export async function getStations(): Promise<Station[]> {
  const rows = await sql()`select id, code, name, city, aliases from stations order by name`;
  return rows as unknown as Station[];
}

/**
 * Inventory rows are generated for today through today + 7. Older deployments
 * are kept correct by generating a missing day on first use, using the same
 * capacity rules as the seed script.
 */
export async function ensureInventory(date: string): Promise<void> {
  await sql()`
    insert into inventory (service_id, journey_date, "class", capacity)
    select s.id, ${date}::date, c.cls,
      case
        when ${date}::date = ((now() at time zone 'Asia/Kolkata')::date + 7) then 0
        when t.number = 'TBT-104' and c.cls = '2A' then 0
        when t.number = 'TBT-103'
          and ${date}::date = ((now() at time zone 'Asia/Kolkata')::date + 3) then 0
        else c.cap
      end
    from train_services s
    join trains t on t.id = s.train_id
    cross join (values ('SL', 72), ('3A', 64), ('2A', 46)) as c(cls, cap)
    on conflict (service_id, journey_date, "class") do nothing
  `;
}

const CLASS_ORDER: Record<ClassCode, number> = { SL: 1, '3A': 2, '2A': 3 };

export async function searchTrains(from: string, to: string, date: string): Promise<TrainResult[]> {
  await ensureInventory(date);

  const rows = (await sql()`
    select s.id as service_id, t.number, t.name as train_name,
      s.departure_time, s.arrival_time, s.arrives_next_day,
      f."class", f.price_inr,
      i.capacity - coalesce(b.booked, 0) as seats
    from train_services s
    join trains t on t.id = s.train_id
    join stations o on o.id = s.origin_station_id
    join stations d on d.id = s.destination_station_id
    join fares f on f.service_id = s.id
    join inventory i on i.service_id = s.id and i.journey_date = ${date} and i."class" = f."class"
    left join (
      select service_id, "class", count(*)::int as booked
      from bookings
      where journey_date = ${date}
        and (
          status = 'CONFIRMED'
          or (status = 'PENDING_PAYMENT' and created_at > now() - interval '10 minutes')
        )
      group by service_id, "class"
    ) b on b.service_id = s.id and b."class" = f."class"
    where o.code = ${from} and d.code = ${to}
    order by s.departure_time, f."class"
  `) as unknown as Array<{
    service_id: number;
    number: string;
    train_name: string;
    departure_time: string;
    arrival_time: string;
    arrives_next_day: boolean;
    class: ClassCode;
    price_inr: number;
    seats: number;
  }>;

  const byService = new Map<number, TrainResult>();
  for (const row of rows) {
    let train = byService.get(row.service_id);
    if (!train) {
      train = {
        serviceId: row.service_id,
        number: row.number,
        name: row.train_name,
        departure: hhmm(row.departure_time),
        arrival: hhmm(row.arrival_time),
        arrivesNextDay: row.arrives_next_day,
        durationMinutes: durationMinutes(row.departure_time, row.arrival_time, row.arrives_next_day),
        classes: [],
      };
      byService.set(row.service_id, train);
    }
    const offer: ClassOffer = {
      cls: row.class,
      fare: Number(row.price_inr),
      seats: Number(row.seats),
    };
    train.classes.push(offer);
  }

  return Array.from(byService.values()).map((train) => ({
    ...train,
    classes: train.classes.sort((a, b) => CLASS_ORDER[a.cls] - CLASS_ORDER[b.cls]),
  }));
}

interface ServiceDetails {
  serviceId: number;
  number: string;
  trainName: string;
  originCode: string;
  originName: string;
  destCode: string;
  destName: string;
  departure: string;
  arrival: string;
  fare: number;
  seats: number;
  cls: ClassCode;
}

export async function getServiceDetails(
  serviceId: number,
  date: string,
  cls: ClassCode
): Promise<ServiceDetails | null> {
  await ensureInventory(date);
  const rows = (await sql()`
    select s.id as service_id, t.number, t.name as train_name,
      o.code as origin_code, o.name as origin_name,
      d.code as dest_code, d.name as dest_name,
      s.departure_time, s.arrival_time,
      f.price_inr,
      i.capacity - coalesce((
        select count(*) from bookings b
        where b.service_id = s.id and b.journey_date = ${date} and b."class" = ${cls}
          and (
            b.status = 'CONFIRMED'
            or (b.status = 'PENDING_PAYMENT' and b.created_at > now() - interval '10 minutes')
          )
      ), 0) as seats
    from train_services s
    join trains t on t.id = s.train_id
    join stations o on o.id = s.origin_station_id
    join stations d on d.id = s.destination_station_id
    join fares f on f.service_id = s.id and f."class" = ${cls}
    join inventory i on i.service_id = s.id and i.journey_date = ${date} and i."class" = ${cls}
    where s.id = ${serviceId}
  `) as unknown as Array<{
    service_id: number;
    number: string;
    train_name: string;
    origin_code: string;
    origin_name: string;
    dest_code: string;
    dest_name: string;
    departure_time: string;
    arrival_time: string;
    price_inr: number;
    seats: number;
  }>;

  const row = rows[0];
  if (!row) return null;
  return {
    serviceId: Number(row.service_id),
    number: row.number,
    trainName: row.train_name,
    originCode: row.origin_code,
    originName: row.origin_name,
    destCode: row.dest_code,
    destName: row.dest_name,
    departure: hhmm(row.departure_time),
    arrival: hhmm(row.arrival_time),
    fare: Number(row.price_inr),
    seats: Number(row.seats),
    cls,
  };
}

export async function getDemoUser(): Promise<{ id: number; name: string }> {
  const existing = (await sql()`select id, name from users order by id limit 1`) as unknown as Array<{
    id: number;
    name: string;
  }>;
  if (existing.length > 0) return existing[0];
  const created = (await sql()`
    insert into users (name) values ('Aarav') returning id, name
  `) as unknown as Array<{ id: number; name: string }>;
  return created[0];
}

function isoDate(value: unknown): string {
  // Neon returns date columns as JS Date objects, not strings.
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '').slice(0, 10);
}

export interface DraftInput {
  serviceId: number;
  date: string;
  cls: ClassCode;
  passenger: Required<Passenger>;
  draftId?: number;
}

export interface DraftResult {
  bookingId: number;
  token: string;
  summary: BookingSummary;
}

export async function createDraft(input: DraftInput): Promise<DraftResult> {
  const details = await getServiceDetails(input.serviceId, input.date, input.cls);
  if (!details) throw new DbError('INVALID_CLASS', 'That class is not offered on this train');
  if (details.seats <= 0) throw new DbError('NO_SEATS', 'No seats left');

  const token = randomBytes(24).toString('hex');
  const tokenHash = sha256(token);
  const user = await getDemoUser();

  let bookingId: number | undefined;

  if (input.draftId) {
    const updated = (await sql()`
      update bookings set
        service_id = ${input.serviceId},
        journey_date = ${input.date},
        "class" = ${input.cls},
        passenger_name = ${input.passenger.name},
        passenger_age = ${input.passenger.age},
        passenger_gender = ${input.passenger.gender},
        passenger_mobile = ${input.passenger.mobile},
        fare_inr = ${details.fare},
        confirmation_token_hash = ${tokenHash},
        created_at = now()
      where id = ${input.draftId} and status = 'DRAFT'
      returning id
    `) as unknown as Array<{ id: number }>;
    if (updated.length > 0) bookingId = updated[0].id;
  }

  if (!bookingId) {
    const inserted = (await sql()`
      insert into bookings (
        user_id, service_id, journey_date, "class",
        passenger_name, passenger_age, passenger_gender, passenger_mobile,
        fare_inr, status, confirmation_token_hash
      ) values (
        ${user.id}, ${input.serviceId}, ${input.date}, ${input.cls},
        ${input.passenger.name}, ${input.passenger.age}, ${input.passenger.gender},
        ${input.passenger.mobile}, ${details.fare}, 'DRAFT', ${tokenHash}
      ) returning id
    `) as unknown as Array<{ id: number }>;
    bookingId = inserted[0].id;
  }

  return {
    bookingId,
    token,
    summary: {
      bookingId,
      from: details.originName,
      to: details.destName,
      date: input.date,
      train: `${details.number} ${details.trainName}`,
      cls: input.cls,
      departure: details.departure,
      arrival: details.arrival,
      fare: details.fare,
      passenger: input.passenger,
    },
  };
}

export async function confirmBooking(
  id: number,
  token: string,
  explicit: boolean
): Promise<{ bookingId: number; status: string; amount: number }> {
  if (!explicit) throw new DbError('INVALID_TOKEN', 'Confirmation was not explicit');

  const rows = (await sql()`
    select id, service_id, to_char(journey_date, 'YYYY-MM-DD') as journey_date, "class", fare_inr, status, confirmation_token_hash
    from bookings where id = ${id}
  `) as unknown as Array<{
    id: number;
    service_id: number;
    journey_date: string;
    class: ClassCode;
    fare_inr: number;
    status: string;
    confirmation_token_hash: string | null;
  }>;

  const booking = rows[0];
  if (!booking) throw new DbError('INVALID_TOKEN', 'Booking not found');
  if (booking.status !== 'DRAFT') throw new DbError('NOT_A_DRAFT', 'Booking is not a draft');
  if (!token || sha256(token) !== booking.confirmation_token_hash) {
    throw new DbError('INVALID_TOKEN', 'Confirmation token does not match');
  }

  // Re-check seats at confirm time: inventory may have changed since the draft.
  const details = await getServiceDetails(
    Number(booking.service_id),
    isoDate(booking.journey_date),
    booking.class
  );
  if (!details || details.seats <= 0) throw new DbError('NO_SEATS', 'No seats left');

  const updated = (await sql()`
    update bookings set status = 'PENDING_PAYMENT', created_at = now()
    where id = ${id} and status = 'DRAFT'
    returning id, status
  `) as unknown as Array<{ id: number; status: string }>;

  if (updated.length === 0) throw new DbError('NOT_A_DRAFT', 'Booking is not a draft');

  return { bookingId: Number(updated[0].id), status: updated[0].status, amount: details.fare };
}

export async function payBooking(id: number): Promise<{ bookingId: number; pnr: string; status: string }> {
  const rows = (await sql()`
    select id, status, created_at, now() - created_at as hold_age
    from bookings where id = ${id}
  `) as unknown as Array<{ id: number; status: string; hold_age: unknown }>;

  const booking = rows[0];
  if (!booking) throw new DbError('NOT_FOUND', 'Booking not found');
  if (booking.status !== 'PENDING_PAYMENT') throw new DbError('NOT_PENDING', 'Booking is not awaiting payment');

  // Holds expire after 10 minutes. The interval is computed by Postgres so the
  // serverless function's clock does not matter.
  const fresh = (await sql()`
    select (created_at > now() - interval '10 minutes') as fresh from bookings where id = ${id}
  `) as unknown as Array<{ fresh: boolean }>;
  if (!fresh[0]?.fresh) throw new DbError('HOLD_EXPIRED', 'Payment hold expired');

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const pnr = `TBT${randomInt(100000, 999999)}`;
    try {
      const updated = (await sql()`
        update bookings set status = 'CONFIRMED', pnr = ${pnr}
        where id = ${id} and status = 'PENDING_PAYMENT'
        returning id, pnr, status
      `) as unknown as Array<{ id: number; pnr: string; status: string }>;
      if (updated.length === 0) throw new DbError('NOT_PENDING', 'Booking is not awaiting payment');
      return { bookingId: Number(updated[0].id), pnr: updated[0].pnr, status: updated[0].status };
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('duplicate key')) continue;
      throw error;
    }
  }
  throw new DbError('PNR_UNAVAILABLE', 'Could not allocate a PNR');
}

export async function getTicket(id: number): Promise<TicketData> {
  const rows = (await sql()`
    select b.id as booking_id, b.pnr, to_char(b.journey_date, 'YYYY-MM-DD') as journey_date, b."class", b.fare_inr, b.status,
      b.passenger_name, b.passenger_age, b.passenger_gender, b.passenger_mobile,
      t.number, t.name as train_name, s.departure_time, s.arrival_time,
      o.name as origin_name, d.name as dest_name
    from bookings b
    join train_services s on s.id = b.service_id
    join trains t on t.id = s.train_id
    join stations o on o.id = s.origin_station_id
    join stations d on d.id = s.destination_station_id
    where b.id = ${id}
  `) as unknown as Array<{
    booking_id: number;
    pnr: string | null;
    journey_date: string;
    class: ClassCode;
    fare_inr: number;
    status: string;
    passenger_name: string;
    passenger_age: number;
    passenger_gender: string;
    passenger_mobile: string;
    number: string;
    train_name: string;
    departure_time: string;
    arrival_time: string;
    origin_name: string;
    dest_name: string;
  }>;

  const row = rows[0];
  if (!row) throw new DbError('NOT_FOUND', 'Booking not found');
  if (row.status !== 'CONFIRMED') throw new DbError('NOT_CONFIRMED', 'Booking is not confirmed');

  return {
    bookingId: Number(row.booking_id),
    pnr: row.pnr ?? '',
    from: row.origin_name,
    to: row.dest_name,
    date: isoDate(row.journey_date),
    train: `${row.number} ${row.train_name}`,
    cls: row.class,
    departure: hhmm(row.departure_time),
    arrival: hhmm(row.arrival_time),
    fare: Number(row.fare_inr),
    status: row.status,
    passenger: {
      name: row.passenger_name,
      age: Number(row.passenger_age),
      gender: row.passenger_gender,
      mobile: row.passenger_mobile,
    },
  };
}

export interface EventRow {
  sessionId: string;
  step: string;
  transcript: string;
  extracted: Record<string, unknown>;
  responseCode: string;
  speechEngine: string;
  latencyMs: number;
  outcome: string;
}

export async function insertEvent(event: EventRow): Promise<void> {
  await sql()`
    insert into event_log (
      session_id, step, transcript, extracted, response_code, speech_engine, latency_ms, outcome
    ) values (
      ${event.sessionId}, ${event.step}, ${event.transcript},
      ${JSON.stringify(event.extracted ?? {})}::jsonb,
      ${event.responseCode}, ${event.speechEngine}, ${Math.round(event.latencyMs)}, ${event.outcome}
    )
  `;
}

export async function listEvents(limit = 500): Promise<unknown[]> {
  const rows = await sql()`
    select id, session_id, step, transcript, extracted, response_code, speech_engine,
      latency_ms, outcome, created_at
    from event_log order by id desc limit ${limit}
  `;
  return rows as unknown[];
}
