/**
 * Seed the demo database. Run with: npm run seed
 *
 * - Schema comes from scripts/schema.sql (idempotent).
 * - Stations, trains, services and fares are upserted.
 * - Inventory is generated for today through today + 7 in India Standard Time,
 *   including the built-in test conditions from the PRD.
 */
import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';

for (const file of ['.env.local', '.env']) {
  try {
    const text = readFileSync(file, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (match && !process.env[match[1]]) {
        process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch {
    /* file is optional */
  }
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is missing. Put it in .env.local or the environment.');
  process.exit(1);
}

const sql = neon(url);
const q = (text, params) => sql(text, params);

const stations = [
  {
    code: 'INDB',
    name: 'Indore Junction',
    city: 'Indore',
    aliases: ['Indore', 'Indore Jn', 'Indore Junction'],
  },
  {
    code: 'BCT',
    name: 'Mumbai Central',
    city: 'Mumbai',
    aliases: ['Mumbai', 'Bombay', 'Mumbai Central', 'Bombay Central'],
  },
];

const trains = [
  { number: 'TBT-101', name: 'Malwa Sample Express' },
  { number: 'TBT-102', name: 'Avantika Sample Express' },
  { number: 'TBT-103', name: 'Narmada Sample Express' },
  { number: 'TBT-104', name: 'Night Sample Superfast' },
];

// [train number, indore -> mumbai, mumbai -> indore]
const services = [
  ['TBT-101', ['06:10', '15:20', false], ['07:05', '16:15', false]],
  ['TBT-102', ['11:20', '20:30', false], ['12:10', '21:20', false]],
  ['TBT-103', ['16:45', '01:55', true], ['17:30', '02:40', true]],
  ['TBT-104', ['21:55', '07:00', true], ['22:40', '07:45', true]],
];

const fares = {
  'TBT-101': { SL: 520, '3A': 1390, '2A': 1980 },
  'TBT-102': { SL: 540, '3A': 1430, '2A': 2040 },
  'TBT-103': { SL: 560, '3A': 1480, '2A': 2100 },
  'TBT-104': { SL: 600, '3A': 1560, '2A': 2240 },
};

async function main() {
  const schema = readFileSync('scripts/schema.sql', 'utf8').replace(/^\s*--.*$/gm, '');
  const statements = schema
    .split(/;\s*(?:\r?\n|$)/)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);

  for (const statement of statements) {
    await q(statement);
  }
  console.log(`schema: ${statements.length} statements applied`);

  for (const station of stations) {
    await q(
      `insert into stations (code, name, city, aliases) values ($1, $2, $3, $4)
       on conflict (code) do update set name = excluded.name, city = excluded.city, aliases = excluded.aliases`,
      [station.code, station.name, station.city, station.aliases]
    );
  }

  for (const train of trains) {
    await q(
      `insert into trains (number, name) values ($1, $2)
       on conflict (number) do update set name = excluded.name`,
      [train.number, train.name]
    );
  }

  const stationRows = await q('select id, code from stations');
  const trainRows = await q('select id, number from trains');
  const stationId = Object.fromEntries(stationRows.map((row) => [row.code, row.id]));
  const trainId = Object.fromEntries(trainRows.map((row) => [row.number, row.id]));

  for (const [number, forward, backward] of services) {
    const legs = [
      { origin: 'INDB', destination: 'BCT', times: forward },
      { origin: 'BCT', destination: 'INDB', times: backward },
    ];
    for (const leg of legs) {
      const [departure, arrival, nextDay] = leg.times;
      await q(
        `insert into train_services
           (train_id, origin_station_id, destination_station_id, departure_time, arrival_time, arrives_next_day)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (train_id, origin_station_id, destination_station_id)
         do update set departure_time = excluded.departure_time,
                       arrival_time = excluded.arrival_time,
                       arrives_next_day = excluded.arrives_next_day`,
        [trainId[number], stationId[leg.origin], stationId[leg.destination], departure, arrival, nextDay]
      );
    }
  }

  const serviceRows = await q(
    `select s.id, t.number from train_services s join trains t on t.id = s.train_id`
  );

  for (const row of serviceRows) {
    for (const [cls, price] of Object.entries(fares[row.number])) {
      await q(
        `insert into fares (service_id, "class", price_inr) values ($1, $2, $3)
         on conflict (service_id, "class") do update set price_inr = excluded.price_inr`,
        [row.id, cls, price]
      );
    }
  }

  // Inventory for today .. today + 7, with the PRD's test conditions:
  // TBT-104 2A is sold out every day, TBT-103 is sold out on today + 3,
  // and everything is sold out on today + 7.
  await q(
    `insert into inventory (service_id, journey_date, "class", capacity)
     select s.id,
            day::date,
            c.cls,
            case
              when day::date = ((now() at time zone 'Asia/Kolkata')::date + 7) then 0
              when t.number = 'TBT-104' and c.cls = '2A' then 0
              when t.number = 'TBT-103'
                and day::date = ((now() at time zone 'Asia/Kolkata')::date + 3) then 0
              else c.cap
            end
     from train_services s
     join trains t on t.id = s.train_id
     cross join generate_series(
       (now() at time zone 'Asia/Kolkata')::date,
       (now() at time zone 'Asia/Kolkata')::date + 7,
       interval '1 day'
     ) as day
     cross join (values ('SL', 72), ('3A', 64), ('2A', 46)) as c(cls, cap)
     on conflict (service_id, journey_date, "class") do nothing`
  );

  const users = await q('select count(*)::int as count from users');
  if (users[0].count === 0) {
    await q('insert into users (name) values ($1)', ['Aarav']);
  }

  const counts = await q(
    `select
       (select count(*)::int from stations) as stations,
       (select count(*)::int from trains) as trains,
       (select count(*)::int from train_services) as services,
       (select count(*)::int from fares) as fares,
       (select count(*)::int from inventory) as inventory,
       (select count(*)::int from users) as users,
       ((now() at time zone 'Asia/Kolkata')::date) as ist_today`
  );
  console.log('seed complete:', counts[0]);
}

main().catch((error) => {
  console.error('seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
