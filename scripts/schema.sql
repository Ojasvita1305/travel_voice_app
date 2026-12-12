-- Travelbytrain schema (PostgreSQL / Neon).
-- Rule: store facts, compute answers. Seats left is never stored.

create table if not exists stations (
  id serial primary key,
  code text unique not null,
  name text not null,
  city text not null,
  aliases text[] not null default '{}'
);

create table if not exists trains (
  id serial primary key,
  number text unique not null,
  name text not null
);

create table if not exists train_services (
  id serial primary key,
  train_id int not null references trains(id) on delete cascade,
  origin_station_id int not null references stations(id),
  destination_station_id int not null references stations(id),
  departure_time time not null,
  arrival_time time not null,
  arrives_next_day boolean not null default false,
  unique (train_id, origin_station_id, destination_station_id)
);

create table if not exists fares (
  service_id int not null references train_services(id) on delete cascade,
  "class" text not null check ("class" in ('SL', '3A', '2A')),
  price_inr int not null check (price_inr > 0),
  primary key (service_id, "class")
);

create table if not exists inventory (
  service_id int not null references train_services(id) on delete cascade,
  journey_date date not null,
  "class" text not null check ("class" in ('SL', '3A', '2A')),
  capacity int not null check (capacity >= 0),
  primary key (service_id, journey_date, "class")
);

create table if not exists users (
  id serial primary key,
  name text not null
);

create table if not exists bookings (
  id serial primary key,
  pnr text unique,
  user_id int references users(id),
  service_id int not null references train_services(id),
  journey_date date not null,
  "class" text not null check ("class" in ('SL', '3A', '2A')),
  passenger_name text not null,
  passenger_age int not null check (passenger_age between 1 and 120),
  passenger_gender text not null check (passenger_gender in ('Male', 'Female', 'Other')),
  passenger_mobile text not null,
  fare_inr int not null,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'PENDING_PAYMENT', 'CONFIRMED')),
  confirmation_token_hash text,
  created_at timestamptz not null default now()
);

create table if not exists event_log (
  id serial primary key,
  session_id text,
  step text,
  transcript text,
  extracted jsonb,
  response_code text,
  speech_engine text,
  latency_ms int,
  outcome text,
  created_at timestamptz not null default now()
);

create index if not exists bookings_availability_idx
  on bookings (service_id, journey_date, "class", status);

create index if not exists event_log_session_idx on event_log (session_id, created_at desc);
