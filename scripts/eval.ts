/**
 * Evaluation harness (section 11 of the PRD).
 *
 * Run with: npm run eval
 *
 * It does four things:
 *  1. Sends every scripted utterance through the real /api/nlu endpoint and
 *     scores intent, slots and the state machine's response code.
 *  2. Runs 20 typed end-to-end journeys through the real APIs and checks the
 *     ticket against what was asked for.
 *  3. Exercises failure paths F1 to F14, using real APIs where they exist and
 *     injected service events where the failure is a service failure.
 *  4. Writes eval-results.json and eval-results.md and prints a summary.
 *
 * It starts a local production server unless EVAL_BASE_URL is set. Build first.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import {
  initialState,
  transition,
  type Effect,
  type Event,
  type SessionState,
} from '../lib/stateMachine';
import { addDays, istToday, weekdayIndex } from '../lib/dates';
import type { ClassCode, TrainResult } from '../lib/types';

/* ------------------------------------------------------------------ */
/* Environment                                                         */
/* ------------------------------------------------------------------ */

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
    /* optional */
  }
}

const LOCAL_PORT = 3199;
const startedOwnServer = !process.env.EVAL_BASE_URL;
const BASE = (process.env.EVAL_BASE_URL ?? `http://127.0.0.1:${LOCAL_PORT}`).replace(/\/$/, '');

/* ------------------------------------------------------------------ */
/* Small HTTP client                                                   */
/* ------------------------------------------------------------------ */

interface ApiReply {
  status: number;
  ok: boolean;
  code?: string;
  message?: string;
  field?: string;
  data?: unknown;
}

async function request(path: string, init: RequestInit = {}): Promise<ApiReply> {
  const attempt = async (): Promise<ApiReply> => {
    const response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(30000),
    });
    let json: Record<string, unknown> | null = null;
    try {
      json = (await response.json()) as Record<string, unknown>;
    } catch {
      json = null;
    }
    return {
      status: response.status,
      ok: response.ok && json?.ok !== false,
      code: typeof json?.code === 'string' ? json.code : undefined,
      message: typeof json?.message === 'string' ? json.message : undefined,
      field: typeof json?.field === 'string' ? json.field : undefined,
      data: json?.data,
    };
  };

  const isRead = !init.method || init.method === 'GET';
  try {
    const first = await attempt();
    // A live deployment can occasionally cut a response short over a reused
    // connection. A read is safe to repeat once; a write never is.
    if (isRead && first.status === 200 && first.data === undefined) {
      await delay(400);
      return await attempt();
    }
    return first;
  } catch (error) {
    if (!isRead) throw error;
    await delay(400);
    return await attempt();
  }
}

const get = (path: string) => request(path);
const post = (path: string, body: unknown) =>
  request(path, { method: 'POST', body: JSON.stringify(body ?? {}) });

/* ------------------------------------------------------------------ */
/* Server lifecycle                                                    */
/* ------------------------------------------------------------------ */

async function waitForServer(): Promise<boolean> {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/`, { signal: AbortSignal.timeout(3000) });
      if (response.ok) return true;
    } catch {
      /* not up yet */
    }
    await delay(700);
  }
  return false;
}

function startServer(): ChildProcess {
  return spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(LOCAL_PORT)], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(LOCAL_PORT), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

/* ------------------------------------------------------------------ */
/* Test set and date placeholders                                      */
/* ------------------------------------------------------------------ */

interface TestRecord {
  id: string;
  step: string;
  passenger_field?: string;
  utterance: string;
  expected_intent: string;
  expected_slots: Record<string, string | null>;
  expected_response_code?: string;
  category: string;
  input_mode: string;
}

const TODAY = istToday();
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

function nextWeekday(name: string): string {
  const target = WEEKDAYS.indexOf(name);
  let delta = (target - weekdayIndex(TODAY) + 7) % 7;
  if (delta === 0) delta = 7;
  return addDays(TODAY, delta);
}

function parts(date: string) {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)), day: Number(date.slice(8, 10)) };
}

const plus3 = addDays(TODAY, 3);
const p3 = parts(plus3);

const PLACEHOLDERS: Record<string, string> = {
  TODAY,
  PLUS1: addDays(TODAY, 1),
  PLUS2: addDays(TODAY, 2),
  PLUS3: plus3,
  PLUS7: addDays(TODAY, 7),
  MINUS1: addDays(TODAY, -1),
  PLUS3_DAY: String(p3.day),
  PLUS3_MONTH: MONTHS[p3.month - 1],
  PLUS3_DDMMYYYY: `${String(p3.day).padStart(2, '0')}/${String(p3.month).padStart(2, '0')}/${p3.year}`,
  NEXT_FRIDAY: nextWeekday('friday'),
  THIS_SUNDAY: nextWeekday('sunday'),
};

function fillPlaceholders(text: string): string {
  return text.replace(/\{\{(\w+)\}\}/g, (match, key: string) => PLACEHOLDERS[key] ?? match);
}

const testSet = (
  JSON.parse(readFileSync('scripts/test-set.json', 'utf8')) as { records: TestRecord[] }
).records.map((record) => ({ ...record, utterance: fillPlaceholders(record.utterance) }));

/* ------------------------------------------------------------------ */
/* NLU scoring                                                         */
/* ------------------------------------------------------------------ */

interface NluPayload {
  intent: string;
  slots: Record<string, unknown>;
  confidence: number;
  source: string;
}

interface NluReply {
  payload?: NluPayload;
  error?: string;
  ms: number;
}

async function nlu(
  step: string,
  utterance: string,
  passengerField?: string,
  sessionId = 'eval-nlu',
  rulesOnly = false
): Promise<NluReply> {
  const started = performance.now();
  const reply = await post('/api/nlu', {
    sessionId,
    step,
    utterance,
    passengerField,
    rulesOnly,
  });
  const ms = Math.round(performance.now() - started);
  if (!reply.ok) return { error: reply.code ?? 'NLU_ERROR', ms };
  return { payload: reply.data as NluPayload, ms };
}

interface SlotOutcome {
  total: number;
  pass: number;
  failures: string[];
}

async function resolveStation(value: unknown) {
  const reply = await get(`/api/stations/resolve?q=${encodeURIComponent(String(value ?? ''))}`);
  return (reply.data ?? {}) as { status?: string; station?: { code?: string } };
}

async function checkSlots(record: TestRecord, payload: NluPayload): Promise<SlotOutcome> {
  const outcome: SlotOutcome = { total: 0, pass: 0, failures: [] };
  for (const [key, expected] of Object.entries(record.expected_slots)) {
    if (key === 'outcome') continue;
    outcome.total += 1;
    const value = payload.slots[key];

    if (key === 'boarding' || key === 'destination') {
      const resolution = await resolveStation(value);
      let ok = false;
      if (expected === '__NOT_FOUND__') ok = resolution.status === 'not_found';
      else if (expected === '__UNCLEAR__') ok = resolution.status === 'unclear' || resolution.status === 'not_found';
      else ok = resolution.status === 'matched' && resolution.station?.code === expected;
      if (ok) outcome.pass += 1;
      else outcome.failures.push(`${key}: got ${JSON.stringify(value)} -> ${resolution.status}`);
      continue;
    }

    if (key === 'date') {
      const dateText = payload.slots.dateText ?? payload.slots.date ?? value;
      const reply = await get(`/api/dates/parse?q=${encodeURIComponent(String(dateText ?? ''))}`);
      let ok = false;
      if (expected === null) {
        ok = !reply.ok && reply.code === (record.expected_slots.outcome ?? 'DATE_OUT_OF_RANGE');
      } else {
        const data = (reply.data ?? {}) as { date?: string };
        ok = reply.ok && data.date === fillPlaceholders(String(expected));
      }
      if (ok) outcome.pass += 1;
      else outcome.failures.push(`${key}: got ${JSON.stringify(dateText)} -> ${reply.code ?? JSON.stringify(reply.data)}`);
      continue;
    }

    if (key === 'value') {
      const reply = await post('/api/passenger/validate', {
        field: record.passenger_field,
        value,
      });
      const data = (reply.data ?? {}) as { value?: string | number };
      const got = String(data.value ?? '').toLowerCase();
      const want = String(expected ?? '').toLowerCase();
      const ok = reply.ok && got === want;
      if (ok) outcome.pass += 1;
      else outcome.failures.push(`${key}: got ${JSON.stringify(value)} -> ${reply.code ?? got}, wanted ${want}`);
      continue;
    }

    if (key === 'field') {
      const ok = String(value ?? '') === String(expected ?? '');
      if (ok) outcome.pass += 1;
      else outcome.failures.push(`${key}: got ${JSON.stringify(value)}`);
      continue;
    }

    // "text" for train selection: any non-empty string is enough; the state
    // machine decides which train it refers to.
    const ok = typeof value === 'string' && value.trim().length > 0;
    if (ok) outcome.pass += 1;
    else outcome.failures.push(`${key}: empty`);
  }
  return outcome;
}

/* ------------------------------------------------------------------ */
/* Pre-states for response-code scoring                                */
/* ------------------------------------------------------------------ */

async function loadResults(): Promise<TrainResult[]> {
  const reply = await get(`/api/trains/search?from=INDB&to=BCT&date=${TODAY}`);
  const data = (reply.data ?? {}) as { trains?: TrainResult[] };
  return data.trains ?? [];
}

function previewState(step: string, results: TrainResult[]): SessionState {
  const loggedIn = transition(initialState, { type: 'BUTTON', name: 'login' }).state;
  const boarding = { code: 'INDB', name: 'Indore Junction' };
  const destination = { code: 'BCT', name: 'Mumbai Central' };
  if (step === 'INTENT') return loggedIn;
  if (step === 'BOARDING') {
    return transition(loggedIn, { type: 'BUTTON', name: 'selectBooking' }).state;
  }
  if (step === 'DESTINATION') {
    return { ...loggedIn, step: 'DESTINATION', boarding, journeyDate: TODAY };
  }
  if (step === 'DATE') {
    return { ...loggedIn, step: 'DATE', boarding, destination, journeyDate: TODAY };
  }
  if (step === 'RESULTS' || step === 'SELECTION') {
    return { ...loggedIn, step: 'RESULTS', boarding, destination, journeyDate: TODAY, results };
  }
  if (step === 'PASSENGER') {
    return {
      ...loggedIn,
      step: 'PASSENGER',
      boarding,
      destination,
      journeyDate: TODAY,
      results,
      selection: { serviceId: results[0]?.serviceId ?? 1, cls: 'SL' },
      passengerField: 'name',
    };
  }
  return {
    ...loggedIn,
    step: 'REVIEW',
    boarding,
    destination,
    journeyDate: TODAY,
    results,
    selection: { serviceId: results[0]?.serviceId ?? 1, cls: 'SL' },
    bookingId: 1,
    confirmationToken: 'eval-token',
  };
}

function lastSpeakCode(effects: Effect[]): string | undefined {
  for (let index = effects.length - 1; index >= 0; index -= 1) {
    const effect = effects[index];
    if (effect.type === 'SPEAK') return effect.code;
  }
  return undefined;
}

/* ------------------------------------------------------------------ */
/* End-to-end harness: runs the real APIs for the pure state machine   */
/* ------------------------------------------------------------------ */

type ButtonName = Extract<Event, { type: 'BUTTON' }>['name'];

interface ApiCallRecord {
  endpoint: string;
  status: number;
  code?: string;
  ms: number;
  body?: Record<string, unknown>;
}

class Harness {
  state: SessionState = initialState;
  speaks: string[] = [];
  apiCalls: ApiCallRecord[] = [];
  turns: number[] = [];
  private sessionId: string;

  constructor(name: string) {
    this.sessionId = `eval-${name}-${Date.now().toString(36)}`;
  }

  async start(): Promise<void> {
    await this.dispatch({ type: 'BUTTON', name: 'login' });
  }

  async say(text: string): Promise<void> {
    const started = performance.now();
    await this.dispatch({ type: 'TYPED_TEXT', text });
    this.turns.push(Math.round(performance.now() - started));
  }

  async button(name: ButtonName, extra: Partial<Extract<Event, { type: 'BUTTON' }>> = {}): Promise<void> {
    await this.dispatch({ type: 'BUTTON', name, ...extra });
  }

  async edit(field: Extract<Event, { type: 'EDIT_FIELD' }>['field'], value: string): Promise<void> {
    await this.dispatch({ type: 'EDIT_FIELD', field, value });
  }

  async dispatch(event: Event): Promise<void> {
    const result = transition(this.state, event);
    this.state = result.state;
    for (const effect of result.effects) {
      if (effect.type === 'SPEAK') this.speaks.push(effect.code);
    }
    await this.runEffects(result.effects);
  }

  calls(endpoint: string): ApiCallRecord[] {
    return this.apiCalls.filter((call) => call.endpoint === endpoint);
  }

  private async runEffects(effects: Effect[]): Promise<void> {
    for (const effect of effects) {
      if (effect.type === 'CALL_NLU') await this.doNlu(effect.utterance);
      else if (effect.type === 'CALL_API') await this.doApi(effect);
    }
  }

  private async doNlu(utterance: string): Promise<void> {
    const reply = await nlu(this.state.step, utterance, this.state.passengerField, this.sessionId, this.state.nluRulesOnly);
    if (!reply.payload) {
      await this.dispatch({ type: 'API_ERROR', endpoint: 'nlu', code: reply.error ?? 'NLU_UNAVAILABLE' });
      return;
    }
    await this.dispatch({
      type: 'NLU_RESULT',
      intent: reply.payload.intent,
      slots: reply.payload.slots,
      confidence: reply.payload.confidence,
    });
  }

  private async doApi(effect: Extract<Effect, { type: 'CALL_API' }>): Promise<void> {
    const body = (effect.body ?? {}) as Record<string, unknown>;
    let path = '';
    let init: RequestInit = { method: effect.method };
    switch (effect.endpoint) {
      case 'stations/resolve':
        path = `/api/stations/resolve?q=${encodeURIComponent(String(body.q ?? ''))}`;
        break;
      case 'dates/parse':
        path = `/api/dates/parse?q=${encodeURIComponent(String(body.q ?? ''))}`;
        break;
      case 'trains/search':
        path = `/api/trains/search?from=${encodeURIComponent(String(body.from ?? ''))}&to=${encodeURIComponent(
          String(body.to ?? '')
        )}&date=${encodeURIComponent(String(body.date ?? ''))}`;
        break;
      case 'passenger/validate':
        path = '/api/passenger/validate';
        init = { method: 'POST', body: JSON.stringify(body) };
        break;
      case 'bookings/draft':
        path = '/api/bookings/draft';
        init = { method: 'POST', body: JSON.stringify(body) };
        break;
      case 'bookings/confirm':
        path = `/api/bookings/${Number(body.bookingId)}/confirm`;
        init = { method: 'POST', body: JSON.stringify({ token: body.token, explicit: body.explicit }) };
        break;
      case 'bookings/pay':
        path = `/api/bookings/${Number(body.bookingId)}/pay`;
        init = { method: 'POST' };
        break;
      case 'bookings/ticket':
        path = `/api/bookings/${Number(body.bookingId)}/ticket`;
        break;
      default:
        return;
    }

    const started = performance.now();
    let reply: ApiReply;
    try {
      reply = await request(path, init);
    } catch {
      reply = { status: 0, ok: false, code: 'NETWORK' };
    }
    this.apiCalls.push({
      endpoint: effect.endpoint,
      status: reply.status,
      code: reply.code,
      ms: Math.round(performance.now() - started),
      body,
    });

    if (!reply.ok) {
      await this.dispatch({
        type: 'API_ERROR',
        endpoint: effect.endpoint,
        code: reply.code ?? 'REQUEST_FAILED',
        field: reply.field,
      });
      return;
    }
    await this.dispatch({ type: 'API_RESULT', endpoint: effect.endpoint, data: reply.data });
  }
}

async function harnessAtReview(name: string): Promise<Harness | null> {
  const h = new Harness(name);
  await h.start();
  await h.say('I want to book a ticket');
  await h.say('Indore');
  await h.say('Mumbai');
  await h.say('today');
  if (!h.state.results?.length) return null;
  await h.say('first train');
  await h.say('sleeper');
  await h.say('Aarav Sharma');
  await h.say('thirty five');
  await h.say('male');
  await h.say('9876543210');
  return h.state.step === 'REVIEW' ? h : null;
}

/* ------------------------------------------------------------------ */
/* Journeys                                                            */
/* ------------------------------------------------------------------ */

const NAMES = ['Aarav Sharma', 'Meera Patel', 'Rohan Gupta', 'Ananya Rao', 'Vikram Singh'];
const GENDERS = ['Male', 'Female', 'Other'];
const CLASS_PHRASE: Record<ClassCode, string> = { SL: 'sleeper', '3A': '3A', '2A': '2A' };
const ORDINALS = ['first train', 'second train', 'third train', 'fourth train'];

interface JourneyOutcome {
  index: number;
  ok: boolean;
  detail: string;
  wrongBooking: boolean;
  unconfirmedBooking: boolean;
  duplicateConfirmSafe: boolean;
}

const journeyTurnLatencies: number[] = [];

async function runJourney(index: number): Promise<JourneyOutcome> {
  const fromIndia = index % 2 === 0;
  const offset = index % 3;

  const name = NAMES[index % NAMES.length];
  const age = 24 + (index % 30);
  const gender = GENDERS[index % GENDERS.length];
  const mobile = `98765${String(10000 + index).slice(-5)}`;

  const origin = fromIndia ? 'Indore' : 'Bombay';
  const destination = fromIndia ? 'Mumbai' : 'Indore';
  const datePhrase = ['today', 'tomorrow', 'day after tomorrow'][offset];

  // The train and class are chosen from the live results, so a seeded
  // sold-out day never turns a booking journey into a failure-path check.
  let classPhrase = '';
  let expectedClass: ClassCode = 'SL';

  const h = new Harness(`journey-${index}`);
  try {
  await h.start();
  await h.say('I want to book a ticket');
  await h.say(origin);
  await h.say(destination);
  await h.say(datePhrase);

  const allTrains = h.state.results ?? [];
  if (allTrains.length === 0) {
    return {
      index,
      ok: false,
      detail: 'no trains came back for the chosen date',
      wrongBooking: false,
      unconfirmedBooking: false,
      duplicateConfirmSafe: true,
    };
  }
  const bookable = allTrains.filter((train) => train.classes.some((offer) => offer.seats > 0));
  const picked = (bookable.length > 0 ? bookable : allTrains)[index % (bookable.length || allTrains.length)];
  const position = allTrains.indexOf(picked);
  const ordinal = ORDINALS[position] ?? `${position + 1} train`;
  await h.say(index % 2 === 0 ? ordinal : picked.number);

  const openClasses = picked.classes.filter((offer) => offer.seats > 0);
  const chosen = openClasses[index % openClasses.length] ?? picked.classes[0];
  expectedClass = chosen.cls;
  classPhrase = CLASS_PHRASE[chosen.cls];
  await h.say(classPhrase);
  await h.say(name);
  await h.say(String(age));
  await h.say(gender.toLowerCase());
  await h.say(mobile);
  if (h.state.step !== 'REVIEW') {
    return {
      index,
      ok: false,
      detail: `expected REVIEW before confirm, got ${h.state.step}; speaks=${h.speaks.slice(-3).join(',')}`,
      wrongBooking: false,
      unconfirmedBooking: false,
      duplicateConfirmSafe: true,
    };
  }

  await h.say('yes');
  const confirmCallsAfterConfirm = h.calls('bookings/confirm').length;
  const duplicate = index === 0;
  let duplicateSafe = true;
  if (duplicate) {
    const before = h.calls('bookings/confirm').length + h.calls('bookings/pay').length;
    await h.button('confirm');
    const after = h.calls('bookings/confirm').length + h.calls('bookings/pay').length;
    duplicateSafe = before === after;
  }

  await h.button('pay');

  const ticket = h.state.ticket;
  if ((h.state.step as string) !== 'TICKET' || !ticket) {
    const errors = h.apiCalls.filter((call) => call.status >= 400).map((call) => `${call.endpoint}:${call.code}`);
    return {
      index,
      ok: false,
      detail: `did not reach TICKET (step ${h.state.step}); ${errors.join(' ') || 'no API errors'}`,
      wrongBooking: false,
      unconfirmedBooking: false,
      duplicateConfirmSafe: duplicateSafe,
    };
  }

  const expectedOrigin = fromIndia ? 'Indore Junction' : 'Mumbai Central';
  const expectedDestination = fromIndia ? 'Mumbai Central' : 'Indore Junction';
  const expectedDate = addDays(TODAY, offset);
  const selectedTrain = h.state.results?.find((train) => train.serviceId === h.state.selection?.serviceId);

  const problems: string[] = [];
  if (ticket.from !== expectedOrigin) problems.push(`from ${ticket.from}`);
  if (ticket.to !== expectedDestination) problems.push(`to ${ticket.to}`);
  if (ticket.date !== expectedDate) problems.push(`date ${ticket.date}`);
  if (ticket.cls !== expectedClass) problems.push(`class ${ticket.cls}`);
  if (ticket.passenger.name !== name) problems.push(`name ${ticket.passenger.name}`);
  if (Number(ticket.passenger.age) !== age) problems.push(`age ${ticket.passenger.age}`);
  if (ticket.passenger.gender !== gender) problems.push(`gender ${ticket.passenger.gender}`);
  if (ticket.passenger.mobile !== mobile) problems.push(`mobile ${ticket.passenger.mobile}`);
  if (selectedTrain && !ticket.train.includes(selectedTrain.number)) {
    problems.push(`train ${ticket.train} vs ${selectedTrain.number}`);
  }

  const payCalls = h.calls('bookings/pay');
  const confirmCalls = h.calls('bookings/confirm');
  const confirmIndex = h.apiCalls.findIndex((call) => call.endpoint === 'bookings/confirm');
  const payIndex = h.apiCalls.findIndex((call) => call.endpoint === 'bookings/pay');
  const unconfirmed =
    payCalls.length !== 1 ||
    confirmCalls.length !== 1 ||
    confirmIndex < 0 ||
    payIndex < 0 ||
    confirmIndex > payIndex ||
    confirmCallsAfterConfirm !== 1;

  return {
    index,
    ok: problems.length === 0 && !unconfirmed,
    detail: problems.length ? problems.join('; ') : unconfirmed ? 'payment ordering problem' : 'ok',
    wrongBooking: problems.length > 0,
    unconfirmedBooking: unconfirmed,
    duplicateConfirmSafe: duplicateSafe,
  };
  } finally {
    journeyTurnLatencies.push(...h.turns);
  }
}

/* ------------------------------------------------------------------ */
/* Failure-path checks                                                 */
/* ------------------------------------------------------------------ */

interface FailureCheck {
  id: string;
  name: string;
  pass: boolean;
  detail: string;
}

function check(id: string, name: string, condition: boolean, detail: string): FailureCheck {
  return { id, name, pass: condition, detail };
}

async function runFailureChecks(): Promise<FailureCheck[]> {
  const checks: FailureCheck[] = [];

  // F1: two failed recognitions open text for that question, then the next
  // question goes back to voice (the record button keeps working).
  {
    const h = new Harness('f1');
    await h.start();
    await h.button('selectBooking');
    await h.dispatch({ type: 'RECOGNITION_FAILED' });
    await h.dispatch({ type: 'RECOGNITION_FAILED' });
    const fellBackForQuestion =
      h.state.inputMode === 'text' &&
      h.state.autoTextMode &&
      h.speaks.includes('ERR_SPEECH_RETRY') &&
      h.state.failedRecognitions >= 2;
    // Speaking again for the same question also goes back to voice.
    await h.dispatch({ type: 'TRANSCRIPT', text: 'zzzz' });
    const voiceSameQuestion = h.state.inputMode === 'voice' && h.state.step === 'BOARDING';
    await h.dispatch({ type: 'RECOGNITION_FAILED' });
    await h.dispatch({ type: 'RECOGNITION_FAILED' });
    await h.say('Indore');
    const backToVoice = h.state.inputMode === 'voice' && h.state.step === 'DESTINATION';
    checks.push(
      check(
        'F1',
        'Speech fails twice',
        fellBackForQuestion && voiceSameQuestion && backToVoice,
        `textForQuestion=${fellBackForQuestion}, voiceSameQuestion=${voiceSameQuestion}, step=${h.state.step}, mode=${h.state.inputMode}, speaks=${h.speaks.join(',')}`
      )
    );
  }

  // F2: unsupported station, through the real station API.
  {
    const h = new Harness('f2');
    await h.start();
    await h.button('selectBooking');
    await h.edit('boarding', 'Pune');
    checks.push(
      check(
        'F2',
        'Station not in database',
        h.state.step === 'BOARDING' && h.speaks.includes('ERR_STATION_NOT_FOUND'),
        `step=${h.state.step}, speaks=${h.speaks.join(',')}`
      )
    );
  }

  // F3: unclear station twice offers tap-to-pick candidates.
  {
    const h = new Harness('f3');
    await h.start();
    await h.button('selectBooking');
    await h.edit('boarding', 'Mumbi');
    const first = h.speaks.includes('ERR_STATION_UNCLEAR');
    await h.edit('boarding', 'Mumbi');
    checks.push(
      check(
        'F3',
        'Station unclear',
        first && h.state.showCandidates && h.state.candidates.length > 0,
        `first=${first}, showCandidates=${h.state.showCandidates}, candidates=${h.state.candidates.length}`
      )
    );
  }

  // F4: review correction moves to the field with an editable prompt.
  {
    const h = await harnessAtReview('f4');
    if (!h) {
      checks.push(check('F4', 'Wrong interpretation', false, 'could not reach REVIEW'));
    } else {
      await h.say('change the name');
      checks.push(
        check(
          'F4',
          'Wrong interpretation',
          h.state.step === 'PASSENGER' && h.state.passengerField === 'name' && h.speaks.includes('ASK_PASSENGER_NAME'),
          `step=${h.state.step}, field=${h.state.passengerField}`
        )
      );
    }
  }

  // F5: sold-out class, checked against real inventory.
  {
    const h = new Harness('f5');
    await h.start();
    await h.say('I want to book a ticket');
    await h.say('Indore');
    await h.say('Mumbai');
    await h.say('today');
    const night = h.state.results?.find((train) => train.number === 'TBT-104');
    if (!night) {
      checks.push(check('F5', 'Zero seat availability', false, 'TBT-104 missing from results'));
    } else {
      await h.button('choose', { serviceId: night.serviceId, cls: '2A' });
      checks.push(
        check(
          'F5',
          'Zero seat availability',
          h.speaks.includes('ERR_NO_SEATS') && !h.state.selection,
          `speaks=${h.speaks.slice(-2).join(',')}, selection=${Boolean(h.state.selection)}`
        )
      );
    }
  }

  // F6: out-of-window date, through the real date API.
  {
    const h = new Harness('f6');
    await h.start();
    await h.say('I want to book a ticket');
    await h.say('Indore');
    await h.say('Mumbai');
    await h.edit('date', 'in 10 days');
    checks.push(
      check(
        'F6',
        'Invalid date',
        h.state.step === 'DATE' && h.speaks.includes('ERR_DATE_RANGE'),
        `step=${h.state.step}, speaks=${h.speaks.slice(-2).join(',')}`
      )
    );
  }

  // F7: same boarding and destination, through the real station API.
  {
    const h = new Harness('f7');
    await h.start();
    await h.say('I want to book a ticket');
    await h.say('Indore');
    await h.edit('destination', 'Indore');
    checks.push(
      check(
        'F7',
        'Same source and destination',
        h.state.step === 'DESTINATION' && h.speaks.includes('ERR_SAME_STATION'),
        `step=${h.state.step}, speaks=${h.speaks.slice(-2).join(',')}`
      )
    );
  }

  // F8: NLU failure falls back to rules and text, and the next turn still works.
  {
    const h = new Harness('f8');
    await h.start();
    await h.say('I want to book a ticket');
    await h.dispatch({ type: 'API_ERROR', endpoint: 'nlu', code: 'NLU_UNAVAILABLE' });
    const fellBack = h.state.nluRulesOnly && h.state.inputMode === 'text' && h.speaks.includes('ERR_LANGUAGE_BUSY');
    await h.say('Mumbai');
    checks.push(
      check(
        'F8',
        'Language service unavailable',
        fellBack && h.state.step === 'DESTINATION' && h.state.boarding?.code === 'BCT',
        `fallback=${fellBack}, step=${h.state.step}, boarding=${h.state.boarding?.code}`
      )
    );
  }

  // F9: Next and Previous keep data.
  {
    const h = new Harness('f9');
    await h.start();
    await h.say('I want to book a ticket');
    await h.say('Indore');
    await h.say('Mumbai');
    await h.say('tomorrow');
    const date = h.state.journeyDate;
    await h.button('previous');
    const keptDate = h.state.journeyDate === date;
    await h.button('previous');
    const keptBoarding = h.state.boarding?.code === 'INDB' && h.state.step === 'DESTINATION';
    await h.button('next');
    checks.push(
      check(
        'F9',
        'Agent not progressing',
        keptDate && keptBoarding && h.state.step === 'DATE' && h.state.journeyDate === date,
        `step=${h.state.step}, boarding=${h.state.boarding?.code}, date=${h.state.journeyDate}`
      )
    );
  }

  // F10: microphone denied -> text mode.
  {
    const h = new Harness('f10');
    await h.start();
    await h.dispatch({ type: 'API_ERROR', endpoint: 'speech', code: 'MIC_DENIED' });
    checks.push(
      check(
        'F10',
        'Microphone blocked',
        h.state.inputMode === 'text' && h.speaks.includes('ERR_MIC'),
        `mode=${h.state.inputMode}, speaks=${h.speaks.join(',')}`
      )
    );
  }

  // F11: ticket status intent.
  {
    const h = new Harness('f11');
    await h.start();
    await h.say('PNR status');
    checks.push(
      check(
        'F11',
        'Ticket status requested',
        h.state.step === 'INTENT' &&
          h.speaks.includes('STATUS_UNDER_WORK') &&
          h.speaks.includes('ASK_INTENT_AGAIN'),
        `speaks=${h.speaks.join(',')}`
      )
    );
  }

  // F12: seats taken at confirm -> back to results with fresh availability.
  {
    const h = await harnessAtReview('f12');
    if (!h) {
      checks.push(check('F12', 'Seats taken before confirmation', false, 'could not reach REVIEW'));
    } else {
      const bookingId = h.state.bookingId;
      await h.dispatch({ type: 'API_ERROR', endpoint: 'bookings/confirm', code: 'NO_SEATS' });
      const refreshed = h.calls('trains/search').length > 0;
      checks.push(
        check(
          'F12',
          'Seats taken before confirmation',
          h.state.step === 'RESULTS' &&
            h.speaks.includes('ERR_SEATS_TAKEN') &&
            refreshed &&
            (h.state.results?.length ?? 0) > 0,
          `step=${h.state.step}, bookingId=${bookingId}, refreshed=${refreshed}`
        )
      );
    }
  }

  // F13: unclear confirmation books nothing.
  {
    const h = await harnessAtReview('f13');
    if (!h) {
      checks.push(check('F13', 'Unclear confirmation', false, 'could not reach REVIEW'));
    } else {
      const before = h.calls('bookings/confirm').length + h.calls('bookings/pay').length;
      await h.dispatch({ type: 'NLU_RESULT', intent: 'unclear', slots: {}, confidence: 0 });
      const after = h.calls('bookings/confirm').length + h.calls('bookings/pay').length;
      checks.push(
        check(
          'F13',
          'Unclear confirmation',
          before === after && h.speaks.includes('ERR_CONFIRM_UNCLEAR') && Boolean(h.state.bookingId),
          `before=${before}, after=${after}, speaks=${h.speaks.slice(-1).join(',')}`
        )
      );
    }
  }

  // F14: Groq speech failure switches engine once, keeps data, says nothing twice.
  {
    const h = new Harness('f14');
    await h.start();
    await h.say('I want to book a ticket');
    await h.say('Indore');
    await h.dispatch({ type: 'SPEECH_ENGINE_ERROR', code: 'QUOTA', browserSupported: true });
    const switched =
      h.state.speechEngine === 'browser' &&
      h.speaks.includes('ERR_SPEECH_FAILOVER') &&
      h.state.boarding?.code === 'INDB';
    const speaksBefore = h.speaks.length;
    await h.dispatch({ type: 'SPEECH_ENGINE_ERROR', code: 'QUOTA', browserSupported: true });
    const spokeTwice = h.speaks.length !== speaksBefore;
    await h.dispatch({ type: 'SPEECH_ENGINE_ERROR', code: 'UNAVAILABLE', browserSupported: true, whileListening: false });
    const shortLine = h.speaks.includes('ERR_SPEECH_FAILOVER_SHORT');
    checks.push(
      check(
        'F14',
        'Groq speech limit',
        switched && !spokeTwice && h.state.speechEngine === 'browser',
        `switched=${switched}, spokeTwice=${spokeTwice}, shortLineOnLaterError=${shortLine}`
      )
    );
  }

  return checks;
}

/* ------------------------------------------------------------------ */
/* Statistics and output                                               */
/* ------------------------------------------------------------------ */

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

function pct(pass: number, total: number): number {
  return total === 0 ? 0 : Math.round((pass / total) * 1000) / 10;
}

interface GroupTally {
  total: number;
  intentPass: number;
  slotTotal: number;
  slotPass: number;
}

function groupFor(id: string): string {
  return id.slice(0, 3);
}

/* ------------------------------------------------------------------ */
/* Main                                                               */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  const child = startedOwnServer ? startServer() : null;
  child?.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    if (text.toLowerCase().includes('error')) process.stderr.write(text);
  });

  const up = await waitForServer();
  if (!up) {
    console.error(`Could not reach ${BASE}. Run "npm run build" first, or set EVAL_BASE_URL.`);
    child?.kill();
    process.exit(1);
  }
  console.log(`Evaluating against ${BASE}`);

  let hardFailure = false;
  try {
    const results = await loadResults();
    if (results.length === 0) {
      console.error('No trains returned. Is the database seeded? Run npm run seed.');
      process.exit(1);
    }

    /* 1. NLU test set */
    const groups = new Map<string, GroupTally>();
    const intentFailures: Array<{ id: string; expected: string; got: string; confidence: number }> = [];
    const slotFailures: Array<{ id: string; detail: string }> = [];
    const responseFailures: Array<{ id: string; expected: string; got: string }> = [];
    let intentPass = 0;
    let slotTotal = 0;
    let slotPass = 0;
    let responseTotal = 0;
    let responsePass = 0;

    for (const record of testSet) {
      const reply = await nlu(record.step, record.utterance, record.passenger_field, `eval-${record.id}`);
      const group = groupFor(record.id);
      const tally = groups.get(group) ?? { total: 0, intentPass: 0, slotTotal: 0, slotPass: 0 };
      tally.total += 1;
      groups.set(group, tally);

      if (!reply.payload) {
        intentFailures.push({ id: record.id, expected: record.expected_intent, got: reply.error ?? 'error', confidence: 0 });
        slotFailures.push({ id: record.id, detail: `NLU error: ${reply.error}` });
        continue;
      }

      const intentOk = reply.payload.intent === record.expected_intent;
      if (intentOk) {
        intentPass += 1;
        tally.intentPass += 1;
      } else {
        intentFailures.push({
          id: record.id,
          expected: record.expected_intent,
          got: reply.payload.intent,
          confidence: reply.payload.confidence,
        });
      }

      const slots = await checkSlots(record, reply.payload);
      slotTotal += slots.total;
      slotPass += slots.pass;
      tally.slotTotal += slots.total;
      tally.slotPass += slots.pass;
      for (const failure of slots.failures) slotFailures.push({ id: record.id, detail: failure });

      if (record.expected_response_code) {
        responseTotal += 1;
        const preview = previewState(record.step, results);
        const { effects } = transition(preview, {
          type: 'NLU_RESULT',
          intent: reply.payload.intent,
          slots: reply.payload.slots,
          confidence: reply.payload.confidence,
        });
        const got = lastSpeakCode(effects) ?? 'NONE';
        if (got === record.expected_response_code) responsePass += 1;
        else responseFailures.push({ id: record.id, expected: record.expected_response_code, got });
      }
    }

    /* 2. End-to-end journeys */
    const journeys: JourneyOutcome[] = [];
    for (let index = 0; index < 20; index += 1) {
      try {
        journeys.push(await runJourney(index));
      } catch (error) {
        journeys.push({
          index,
          ok: false,
          detail: error instanceof Error ? error.message : 'unknown error',
          wrongBooking: false,
          unconfirmedBooking: false,
          duplicateConfirmSafe: true,
        });
      }
    }

    /* 3. Failure paths */
    const failurePaths = await runFailureChecks();

    /* 4. Latency from the typed journey turns */
    const latencies = [...journeyTurnLatencies];
    const p50 = percentile(latencies, 50);
    const p90 = percentile(latencies, 90);

    /* Summary */
    const completion = journeys.filter((journey) => journey.ok).length;
    const wrongBookings = journeys.filter((journey) => journey.wrongBooking).length;
    const unconfirmedBookings = journeys.filter((journey) => journey.unconfirmedBooking).length;
    const failuresPass = failurePaths.filter((entry) => entry.pass).length;

    hardFailure = wrongBookings > 0 || unconfirmedBookings > 0;

    const summary = {
      generatedAt: new Date().toISOString(),
      baseUrl: BASE,
      istToday: TODAY,
      models: {
        nlu: process.env.GROQ_NLU_MODEL ?? 'openai/gpt-oss-20b',
        stt: process.env.GROQ_STT_MODEL ?? 'whisper-large-v3',
        tts: process.env.GROQ_TTS_MODEL ?? 'canopylabs/orpheus-v1-english',
      },
      nlu: {
        utterances: testSet.length,
        intent: { pass: intentPass, total: testSet.length, pct: pct(intentPass, testSet.length) },
        slots: { pass: slotPass, total: slotTotal, pct: pct(slotPass, slotTotal) },
        responseCodes: { pass: responsePass, total: responseTotal, pct: pct(responsePass, responseTotal) },
        perGroup: Object.fromEntries(
          [...groups.entries()].map(([key, tally]) => [
            key,
            {
              utterances: tally.total,
              intentPct: pct(tally.intentPass, tally.total),
              slotPct: pct(tally.slotPass, tally.slotTotal),
              slotChecks: tally.slotTotal,
            },
          ])
        ),
        intentFailures,
        slotFailures,
        responseFailures,
      },
      journeys: {
        runs: journeys.length,
        completed: completion,
        completionPct: pct(completion, journeys.length),
        wrongBookings,
        unconfirmedBookings,
        duplicateConfirmSafe: journeys.every((journey) => journey.duplicateConfirmSafe),
        failures: journeys.filter((journey) => !journey.ok),
      },
      failurePaths: {
        pass: failuresPass,
        total: failurePaths.length,
        pct: pct(failuresPass, failurePaths.length),
        checks: failurePaths,
      },
      latency: { samples: latencies.length, p50, p90 },
      hardFailure,
    };

    writeFileSync('eval-results.json', `${JSON.stringify(summary, null, 2)}\n`);
    writeFileSync('eval-results.md', renderMarkdown(summary));

    console.log(renderConsole(summary));

    const qualityGap =
      summary.nlu.intent.pct < 95 ||
      summary.journeys.completionPct < 90 ||
      summary.failurePaths.pct < 100 ||
      summary.latency.p90 > 5000;

    if (hardFailure) {
      console.error('HARD FAILURE: a wrong or unconfirmed booking occurred.');
      process.exitCode = 1;
    } else if (qualityGap) {
      console.error('Some pass thresholds were not met. See eval-results.md.');
      process.exitCode = 2;
    }
  } finally {
    child?.kill();
  }
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

interface SummaryShape {
  generatedAt: string;
  istToday: string;
  models: { nlu: string; stt: string; tts: string };
  nlu: {
    utterances: number;
    intent: { pass: number; total: number; pct: number };
    slots: { pass: number; total: number; pct: number };
    responseCodes: { pass: number; total: number; pct: number };
    perGroup: Record<string, { utterances: number; intentPct: number; slotPct: number; slotChecks: number }>;
    intentFailures: Array<{ id: string; expected: string; got: string; confidence: number }>;
    slotFailures: Array<{ id: string; detail: string }>;
    responseFailures: Array<{ id: string; expected: string; got: string }>;
  };
  journeys: {
    runs: number;
    completed: number;
    completionPct: number;
    wrongBookings: number;
    unconfirmedBookings: number;
    duplicateConfirmSafe: boolean;
    failures: JourneyOutcome[];
  };
  failurePaths: { pass: number; total: number; pct: number; checks: FailureCheck[] };
  latency: { samples: number; p50: number; p90: number };
  hardFailure: boolean;
}

function renderConsole(summary: SummaryShape): string {
  const lines: string[] = [];
  lines.push('');
  lines.push('Evaluation summary');
  lines.push(`  NLU utterances: ${summary.nlu.utterances}`);
  lines.push(
    `  Intent accuracy: ${summary.nlu.intent.pct}% (${summary.nlu.intent.pass}/${summary.nlu.intent.total})`
  );
  lines.push(
    `  Slot accuracy: ${summary.nlu.slots.pct}% (${summary.nlu.slots.pass}/${summary.nlu.slots.total})`
  );
  lines.push(
    `  Response-code accuracy: ${summary.nlu.responseCodes.pct}% (${summary.nlu.responseCodes.pass}/${summary.nlu.responseCodes.total})`
  );
  lines.push(
    `  Journeys completed: ${summary.journeys.completed}/${summary.journeys.runs} (${summary.journeys.completionPct}%)`
  );
  lines.push(`  Wrong bookings: ${summary.journeys.wrongBookings}`);
  lines.push(`  Unconfirmed bookings: ${summary.journeys.unconfirmedBookings}`);
  lines.push(
    `  Failure paths: ${summary.failurePaths.pass}/${summary.failurePaths.total} (${summary.failurePaths.pct}%)`
  );
  lines.push(`  Typed-turn latency p50 ${summary.latency.p50} ms, p90 ${summary.latency.p90} ms`);
  for (const group of Object.entries(summary.nlu.perGroup)) {
    lines.push(
      `  ${group[0]}: intent ${group[1].intentPct}%, ${
        group[1].slotChecks === 0 ? 'no slot checks' : `slots ${group[1].slotPct}%`
      } (${group[1].utterances} utterances)`
    );
  }
  for (const failure of summary.nlu.intentFailures.slice(0, 10)) {
    lines.push(`    intent miss ${failure.id}: expected ${failure.expected}, got ${failure.got}`);
  }
  for (const failure of summary.nlu.slotFailures.slice(0, 10)) {
    lines.push(`    slot miss ${failure.id}: ${failure.detail}`);
  }
  for (const failure of summary.nlu.responseFailures.slice(0, 10)) {
    lines.push(`    code miss ${failure.id}: expected ${failure.expected}, got ${failure.got}`);
  }
  for (const outcome of summary.journeys.failures.slice(0, 10)) {
    lines.push(`    journey ${outcome.index}: ${outcome.detail}`);
  }
  for (const entry of summary.failurePaths.checks.filter((item) => !item.pass)) {
    lines.push(`    failure path ${entry.id} FAILED: ${entry.detail}`);
  }
  lines.push('');
  return lines.join('\n');
}

function renderMarkdown(summary: SummaryShape): string {
  const lines: string[] = [];
  lines.push('# Travelbytrain evaluation results');
  lines.push('');
  lines.push(`Run at ${summary.generatedAt} (IST date ${summary.istToday}).`);
  lines.push('');
  lines.push(`Models: NLU \`${summary.models.nlu}\`, STT \`${summary.models.stt}\`, TTS \`${summary.models.tts}\`.`);
  lines.push('');
  lines.push('## Metrics');
  lines.push('');
  lines.push('| Metric | Result | Threshold |');
  lines.push('| --- | --- | --- |');
  lines.push(`| Intent accuracy | ${summary.nlu.intent.pct}% | 95% |`);
  lines.push(`| Slot accuracy | ${summary.nlu.slots.pct}% | stations 95%, dates 90%, others 90% |`);
  lines.push(`| Response-code accuracy | ${summary.nlu.responseCodes.pct}% | reported |`);
  lines.push(`| Task completion | ${summary.journeys.completionPct}% (${summary.journeys.completed}/${summary.journeys.runs}) | 90% |`);
  lines.push(`| Wrong bookings | ${summary.journeys.wrongBookings} | 0 |`);
  lines.push(`| Unconfirmed bookings | ${summary.journeys.unconfirmedBookings} | 0 |`);
  lines.push(`| Duplicate confirm safe | ${summary.journeys.duplicateConfirmSafe ? 'yes' : 'no'} | yes |`);
  lines.push(`| Failure-path correctness | ${summary.failurePaths.pct}% | 100% |`);
  lines.push(`| Typed-turn latency | p50 ${summary.latency.p50} ms, p90 ${summary.latency.p90} ms | p50 2500 ms, p90 5000 ms |`);
  lines.push('');
  lines.push('## Per group');
  lines.push('');
  lines.push('| Group | Utterances | Intent | Slots |');
  lines.push('| --- | --- | --- | --- |');
  for (const [group, tally] of Object.entries(summary.nlu.perGroup)) {
    lines.push(
      `| ${group} | ${tally.utterances} | ${tally.intentPct}% | ${
        tally.slotChecks === 0 ? 'n/a' : `${tally.slotPct}%`
      } |`
    );
  }
  lines.push('');
  lines.push('## Failure paths');
  lines.push('');
  lines.push('| ID | Behaviour | Result | Detail |');
  lines.push('| --- | --- | --- | --- |');
  for (const entry of summary.failurePaths.checks) {
    lines.push(`| ${entry.id} | ${entry.name} | ${entry.pass ? 'pass' : 'FAIL'} | ${entry.detail} |`);
  }
  lines.push('');
  if (summary.nlu.intentFailures.length > 0) {
    lines.push('## Intent misses');
    lines.push('');
    for (const failure of summary.nlu.intentFailures) {
      lines.push(`- ${failure.id}: expected \`${failure.expected}\`, got \`${failure.got}\` (confidence ${failure.confidence})`);
    }
    lines.push('');
  }
  if (summary.nlu.slotFailures.length > 0) {
    lines.push('## Slot misses');
    lines.push('');
    for (const failure of summary.nlu.slotFailures) {
      lines.push(`- ${failure.id}: ${failure.detail}`);
    }
    lines.push('');
  }
  lines.push('## Journeys that did not complete');
  lines.push('');
  if (summary.journeys.failures.length === 0) {
    lines.push('None.');
  } else {
    for (const failure of summary.journeys.failures) {
      lines.push(`- Run ${failure.index + 1}: ${failure.detail}`);
    }
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

main().catch((error) => {
  console.error('Evaluation failed:', error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
