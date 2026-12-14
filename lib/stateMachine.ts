import type { ResponseCode } from './copy';
import { formatLong } from './dates';
import type {
  BookingSummary,
  ClassCode,
  ClassOffer,
  Passenger,
  PassengerField,
  StationRef,
  Step,
  TicketData,
  TrainResult,
} from './types';
import { CLASS_LABEL } from './types';

/**
 * The state machine. Pure: it takes state and one event and returns the next
 * state plus a list of effects. No network, no screen, no speech (10.3), so
 * the evaluation script can run it in Node without a browser.
 */

export type InputMode = 'voice' | 'text';
export type SpeechEngineName = 'groq' | 'browser';
export type EditField = PassengerField | 'boarding' | 'destination' | 'date';

export interface SessionState {
  step: Step;
  inputMode: InputMode;
  /**
   * True when the text input was opened automatically because speech was not
   * understood twice on this question. Such a fallback lasts only for that
   * question: the next step goes back to voice input.
   */
  autoTextMode: boolean;
  speechEngine: SpeechEngineName;
  failedRecognitions: number;
  unclearCount: number;
  intentMisses: number;
  boarding?: StationRef;
  destination?: StationRef;
  journeyDate?: string;
  results?: TrainResult[];
  resultsDate?: string;
  selectionTrain?: number;
  selection?: { serviceId: number; cls: ClassCode };
  passenger: Passenger;
  passengerField: PassengerField;
  editing: boolean;
  editField?: EditField;
  bookingId?: number;
  confirmationToken?: string;
  summary?: BookingSummary;
  pnr?: string;
  ticket?: TicketData;
  candidates: StationRef[];
  showCandidates: boolean;
  showIntentButtons: boolean;
  pendingDestinationText?: string;
  speechSwitchTold: boolean;
  nluRulesOnly: boolean;
  busy: boolean;
}

export type Effect =
  | { type: 'CALL_NLU'; utterance: string }
  | {
      type: 'CALL_API';
      endpoint:
        | 'stations/resolve'
        | 'dates/parse'
        | 'trains/search'
        | 'passenger/validate'
        | 'bookings/draft'
        | 'bookings/confirm'
        | 'bookings/pay'
        | 'bookings/ticket';
      method: 'GET' | 'POST';
      body?: Record<string, unknown>;
    }
  | { type: 'SPEAK'; code: ResponseCode; values?: Record<string, string | number> }
  | { type: 'SET_INPUT_MODE'; mode: InputMode }
  | { type: 'SET_SPEECH_ENGINE'; engine: SpeechEngineName }
  | { type: 'FOCUS_FIELD'; field?: string };

export type Event =
  | { type: 'TRANSCRIPT'; text: string; confidence?: number }
  | { type: 'TYPED_TEXT'; text: string }
  | { type: 'RECOGNITION_FAILED' }
  | { type: 'SPEECH_ENGINE_ERROR'; code: 'QUOTA' | 'UNAVAILABLE'; browserSupported?: boolean; whileListening?: boolean }
  | { type: 'NLU_RESULT'; intent: string; slots: Record<string, unknown>; confidence: number }
  | { type: 'API_RESULT'; endpoint: string; data: unknown }
  | { type: 'API_ERROR'; endpoint?: string; code: string; field?: string }
  | {
      type: 'BUTTON';
      name:
        | 'login'
        | 'next'
        | 'previous'
        | 'confirm'
        | 'pay'
        | 'readOut'
        | 'download'
        | 'restart'
        | 'selectBooking'
        | 'selectStatus'
        | 'pickStation'
        | 'choose'
        | 'editField';
      field?: EditField;
      value?: string;
      serviceId?: number;
      cls?: ClassCode;
    }
  | { type: 'EDIT_FIELD'; field: EditField; value: string }
  | { type: 'SET_INPUT_MODE'; mode: InputMode };

export const initialState: SessionState = {
  step: 'LOGIN',
  inputMode: 'voice',
  autoTextMode: false,
  speechEngine: 'groq',
  failedRecognitions: 0,
  unclearCount: 0,
  intentMisses: 0,
  passenger: {},
  passengerField: 'name',
  editing: false,
  candidates: [],
  showCandidates: false,
  showIntentButtons: false,
  speechSwitchTold: false,
  nluRulesOnly: false,
  busy: false,
};

function expected<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('State machine transition is missing data');
  return value;
}

function speak(code: ResponseCode, values?: Record<string, string | number>): Effect {
  return { type: 'SPEAK', code, values };
}

function callApi(
  endpoint: Extract<Effect, { type: 'CALL_API' }>['endpoint'],
  method: 'GET' | 'POST',
  body?: Record<string, unknown>
): Effect {
  return { type: 'CALL_API', endpoint, method, body };
}

function spacedDigits(mobile: string | number | undefined): string {
  return String(mobile ?? '').split('').join(' ');
}

export function trainLabel(train: TrainResult): string {
  return `${train.number} ${train.name}`;
}

export function buildReadout(results: TrainResult[]): string {
  return results
    .map((train) => {
      const classes = train.classes
        .map((offer) =>
          offer.seats > 0
            ? `${CLASS_LABEL[offer.cls]} is ${offer.fare} rupees with ${offer.seats} seats left`
            : `${CLASS_LABEL[offer.cls]} is sold out`
        )
        .join(', ');
      return `Train ${train.number} ${train.name} leaves at ${train.departure} and arrives at ${train.arrival}. ${classes}.`;
    })
    .join(' ');
}

function summaryValues(summary: BookingSummary): Record<string, string | number> {
  return {
    from: summary.from,
    to: summary.to,
    date: formatLong(summary.date),
    train: summary.train,
    class: CLASS_LABEL[summary.cls],
    fare: summary.fare,
    name: summary.passenger.name,
    age: summary.passenger.age,
    digits: spacedDigits(summary.passenger.mobile),
  };
}

function fillPassenger(state: SessionState, field: PassengerField, value: string | number): Passenger {
  const next: Passenger = { ...state.passenger };
  if (field === 'name') next.name = String(value);
  if (field === 'age') next.age = Number(value);
  if (field === 'gender') next.gender = String(value);
  if (field === 'mobile') next.mobile = String(value);
  return next;
}

function nextPassengerField(field: PassengerField): PassengerField | null {
  if (field === 'name') return 'age';
  if (field === 'age') return 'gender';
  if (field === 'gender') return 'mobile';
  return null;
}

export function askForField(field: PassengerField): ResponseCode {
  if (field === 'name') return 'ASK_PASSENGER_NAME';
  if (field === 'age') return 'ASK_PASSENGER_AGE';
  if (field === 'gender') return 'ASK_PASSENGER_GENDER';
  return 'ASK_PASSENGER_MOBILE';
}

function missingField(passenger: Passenger): PassengerField | null {
  if (!passenger.name) return 'name';
  if (passenger.age === undefined) return 'age';
  if (!passenger.gender) return 'gender';
  if (!passenger.mobile) return 'mobile';
  return null;
}

function isComplete(passenger: Passenger): passenger is Required<Passenger> {
  return !missingField(passenger);
}

/** Stop condition for the Next button (FR-12.2) with the reason shown when disabled. */
export function nextDisabledReason(state: SessionState): ResponseCode | null {
  switch (state.step) {
    case 'LOGIN':
      return null;
    case 'INTENT':
      return 'ASK_INTENT_AGAIN';
    case 'BOARDING':
      return state.boarding ? null : 'ASK_BOARDING';
    case 'DESTINATION':
      return state.destination ? null : 'ASK_DESTINATION';
    case 'DATE':
      return state.journeyDate ? null : 'ASK_DATE';
    case 'RESULTS':
    case 'SELECTION':
      return state.selection ? null : 'ASK_TRAIN_CLASS';
    case 'PASSENGER': {
      const field = missingField(state.passenger);
      return field ? askForField(field) : null;
    }
    case 'REVIEW':
      return 'ASK_CONFIRM';
    case 'PAYMENT':
      return 'PAY_TAP_ONLY';
    case 'TICKET':
      return 'TICKET_READY';
    default:
      return 'ERR_GENERIC';
  }
}

export function canEdit(state: SessionState): boolean {
  return state.step !== 'LOGIN' && state.step !== 'PAYMENT' && state.step !== 'TICKET';
}

type Transition = { state: SessionState; effects: Effect[] };

function promptForStep(state: SessionState): ResponseCode {
  switch (state.step) {
    case 'BOARDING':
      return 'ASK_BOARDING';
    case 'DESTINATION':
      return 'ASK_DESTINATION';
    case 'DATE':
      return 'ASK_DATE';
    case 'RESULTS':
    case 'SELECTION':
      return state.selection ? 'ASK_PASSENGER_NAME' : 'ASK_TRAIN_CLASS';
    case 'PASSENGER':
      return askForField(state.passengerField);
    case 'REVIEW':
      return 'ASK_CONFIRM';
    case 'PAYMENT':
      return 'PAYMENT_PROMPT';
    case 'TICKET':
      return 'TICKET_READY';
    default:
      return 'WELCOME';
  }
}

/* ------------------------------------------------------------------ */
/* Train and class selection (deterministic code, never the model)     */
/* ------------------------------------------------------------------ */

const ORDINALS: Record<string, number | 'last'> = {
  first: 0,
  '1st': 0,
  one: 0,
  second: 1,
  '2nd': 1,
  two: 1,
  third: 2,
  '3rd': 2,
  three: 2,
  fourth: 3,
  '4th': 3,
  four: 3,
  last: 'last',
};

const STOP_WORDS = new Set([
  'the',
  'train',
  'please',
  'want',
  'book',
  'with',
  'and',
  'for',
  'one',
  'that',
  'this',
  'class',
  'seat',
  'seats',
  'ticket',
  'would',
  'like',
  'in',
]);

export function parseClass(text: string): ClassCode | undefined {
  const value = text.toLowerCase();
  if (/\b(?:3a|3 ac|third ac|three a)\b/.test(value)) return '3A';
  if (/\b(?:2a|2 ac|second ac|two a)\b/.test(value)) return '2A';
  if (/\b(?:sleeper|sl class|\bsl\b)\b/.test(value)) return 'SL';
  return undefined;
}

type TrainMatch = { kind: 'one'; serviceId: number } | { kind: 'many' } | { kind: 'none' };

function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function matchTrain(text: string, results: TrainResult[]): TrainMatch {
  if (results.length === 0) return { kind: 'none' };
  const value = text.toLowerCase();

  const explicitTime = value.match(/\b(\d{1,2})[:.](\d{2})\b/);
  if (explicitTime) {
    const hour = Number(explicitTime[1]);
    const minute = Number(explicitTime[2]);
    const matches = results.filter(
      (train) => timeToMinutes(train.departure) === hour * 60 + minute || timeToMinutes(train.arrival) === hour * 60 + minute
    );
    if (matches.length === 1) return { kind: 'one', serviceId: matches[0].serviceId };
    return matches.length === 0 ? { kind: 'none' } : { kind: 'many' };
  }

  const ampm = value.match(/\b(\d{1,2})\s*(am|pm)\b/);
  if (ampm) {
    let hour = Number(ampm[1]) % 12;
    if (ampm[2] === 'pm') hour += 12;
    const matches = results.filter((train) => Math.floor(timeToMinutes(train.departure) / 60) === hour);
    if (matches.length === 1) return { kind: 'one', serviceId: matches[0].serviceId };
    return matches.length === 0 ? { kind: 'none' } : { kind: 'many' };
  }

  const numberMatch = value.match(/\b(\d{3})\b/);
  if (numberMatch) {
    const matches = results.filter((train) => train.number.includes(numberMatch[1]));
    if (matches.length === 1) return { kind: 'one', serviceId: matches[0].serviceId };
    return matches.length === 0 ? { kind: 'none' } : { kind: 'many' };
  }

  const ordinalMatch = value.match(
    /\b(first|1st|one|second|2nd|two|third|3rd|three|fourth|4th|four|last)\b/
  );
  if (ordinalMatch) {
    const ordered = [...results].sort((a, b) => timeToMinutes(a.departure) - timeToMinutes(b.departure));
    const index = ORDINALS[ordinalMatch[1]];
    const picked = index === 'last' ? ordered[ordered.length - 1] : ordered[index];
    return picked ? { kind: 'one', serviceId: picked.serviceId } : { kind: 'none' };
  }

  const words = value
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9]/g, ''))
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));

  if (words.length > 0 && !parseClass(value)) {
    const scored = results
      .map((train) => {
        const haystack = `${train.name} ${train.number}`.toLowerCase();
        let score = 0;
        for (const word of words) if (haystack.includes(word)) score += 1;
        return { train, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score);
    if (scored.length > 0) {
      const best = scored[0].score;
      const winners = scored.filter((entry) => entry.score === best);
      if (winners.length === 1) return { kind: 'one', serviceId: winners[0].train.serviceId };
      return { kind: 'many' };
    }
  }

  if (/\bmorning\b/.test(value)) {
    const matches = results.filter((train) => timeToMinutes(train.departure) < 12 * 60);
    if (matches.length === 1) return { kind: 'one', serviceId: matches[0].serviceId };
    return matches.length === 0 ? { kind: 'none' } : { kind: 'many' };
  }
  if (/\bafternoon\b/.test(value)) {
    const matches = results.filter((train) => {
      const minutes = timeToMinutes(train.departure);
      return minutes >= 12 * 60 && minutes < 17 * 60;
    });
    if (matches.length === 1) return { kind: 'one', serviceId: matches[0].serviceId };
    return matches.length === 0 ? { kind: 'none' } : { kind: 'many' };
  }
  if (/\bevening\b/.test(value)) {
    const matches = results.filter((train) => {
      const minutes = timeToMinutes(train.departure);
      return minutes >= 17 * 60 && minutes < 21 * 60;
    });
    if (matches.length === 1) return { kind: 'one', serviceId: matches[0].serviceId };
    return matches.length === 0 ? { kind: 'none' } : { kind: 'many' };
  }
  if (/\bnight\b/.test(value)) {
    const matches = results.filter((train) => {
      const minutes = timeToMinutes(train.departure);
      return minutes >= 21 * 60 || minutes < 5 * 60;
    });
    if (matches.length === 1) return { kind: 'one', serviceId: matches[0].serviceId };
    return matches.length === 0 ? { kind: 'none' } : { kind: 'many' };
  }

  return { kind: 'none' };
}

function classOffer(results: TrainResult[], serviceId: number, cls: ClassCode): ClassOffer | undefined {
  return results.find((train) => train.serviceId === serviceId)?.classes.find((offer) => offer.cls === cls);
}

/* ------------------------------------------------------------------ */
/* Transitions                                                         */
/* ------------------------------------------------------------------ */

export function transition(state: SessionState, event: Event): Transition {
  const result = reduce(state, event);

  // An automatic text fallback only covers the question that failed. As soon
  // as the machine moves to another question it goes back to voice input, so
  // the recording button keeps working for every later field.
  if (state.autoTextMode && result.state.step !== state.step) {
    return {
      state: {
        ...result.state,
        inputMode: 'voice',
        autoTextMode: false,
        failedRecognitions: 0,
      },
      effects: result.effects,
    };
  }

  return result;
}

function reduce(state: SessionState, event: Event): Transition {
  switch (event.type) {
    case 'BUTTON':
      return onButton(state, event);
    case 'EDIT_FIELD':
      return onEditField(state, event);
    case 'TRANSCRIPT':
    case 'TYPED_TEXT':
      return onUtterance(state, event);
    case 'RECOGNITION_FAILED':
      return onRecognitionFailed(state);
    case 'SPEECH_ENGINE_ERROR':
      return onSpeechEngineError(state, event);
    case 'NLU_RESULT':
      return onNluResult(state, event);
    case 'API_RESULT':
      return onApiResult(state, event);
    case 'API_ERROR':
      return onApiError(state, event);
    case 'SET_INPUT_MODE':
      return { state: { ...state, inputMode: event.mode, autoTextMode: false }, effects: [] };
    default:
      return { state, effects: [] };
  }
}

function onUtterance(state: SessionState, event: { type: 'TRANSCRIPT' | 'TYPED_TEXT'; text: string }): Transition {
  const text = event.text.trim();
  if (!text) return onRecognitionFailed(state);

  // Speech worked, so drop an automatic text fallback straight away.
  const base: SessionState =
    event.type === 'TRANSCRIPT' && state.autoTextMode
      ? { ...state, inputMode: 'voice', autoTextMode: false, failedRecognitions: 0 }
      : state;

  if (base.step === 'LOGIN' || base.step === 'PAYMENT' || base.step === 'TICKET') {
    if (base.step === 'PAYMENT') {
      return { state: base, effects: [speak('PAY_TAP_ONLY')] };
    }
    return { state: base, effects: [] };
  }
  return {
    state: { ...base, busy: true },
    effects: [{ type: 'CALL_NLU', utterance: text }],
  };
}

function onRecognitionFailed(state: SessionState): Transition {
  const failures = state.failedRecognitions + 1;
  if (failures >= 2) {
    return {
      state: { ...state, failedRecognitions: failures, inputMode: 'text', autoTextMode: true },
      effects: [speak('ERR_SPEECH_RETRY'), { type: 'SET_INPUT_MODE', mode: 'text' }, { type: 'FOCUS_FIELD' }],
    };
  }
  return {
    state: { ...state, failedRecognitions: failures },
    effects: [speak('ERR_HEARD_NOTHING')],
  };
}

function onSpeechEngineError(
  state: SessionState,
  event: { code: 'QUOTA' | 'UNAVAILABLE'; browserSupported?: boolean; whileListening?: boolean }
): Transition {
  if (state.speechEngine === 'browser') {
    return { state, effects: [] };
  }
  const browserSupported = event.browserSupported !== false;
  if (!browserSupported) {
    return {
      state: { ...state, speechEngine: 'browser', inputMode: 'text', autoTextMode: false, speechSwitchTold: true },
      effects: [
        { type: 'SET_SPEECH_ENGINE', engine: 'browser' },
        { type: 'SET_INPUT_MODE', mode: 'text' },
        speak('ERR_MIC'),
      ],
    };
  }
  return {
    state: { ...state, speechEngine: 'browser', speechSwitchTold: true },
    effects: [
      { type: 'SET_SPEECH_ENGINE', engine: 'browser' },
      speak(event.whileListening === false ? 'ERR_SPEECH_FAILOVER_SHORT' : 'ERR_SPEECH_FAILOVER'),
    ],
  };
}

function onButton(state: SessionState, event: Extract<Event, { type: 'BUTTON' }>): Transition {
  switch (event.name) {
    case 'login':
      return {
        state: {
          ...initialState,
          step: 'INTENT',
          speechEngine: state.speechEngine,
          inputMode: state.inputMode,
        },
        effects: [speak('WELCOME')],
      };

    case 'selectBooking':
      if (state.step !== 'INTENT') return { state, effects: [] };
      return {
        state: { ...state, step: 'BOARDING', failedRecognitions: 0, unclearCount: 0 },
        effects: [speak('ASK_BOARDING')],
      };

    case 'selectStatus':
      if (state.step !== 'INTENT') return { state, effects: [] };
      return {
        state: { ...state, intentMisses: state.intentMisses + 1, showIntentButtons: true },
        effects: [speak('STATUS_UNDER_WORK'), speak('ASK_INTENT_AGAIN')],
      };

    case 'next':
      return onNext(state);

    case 'previous':
      return onPrevious(state);

    case 'confirm':
      return onConfirm(state);

    case 'pay':
      return onPay(state);

    case 'readOut':
      if (state.step !== 'RESULTS' && state.step !== 'SELECTION') return { state, effects: [] };
      return {
        state,
        effects: [speak('RESULTS_READOUT', { readout: buildReadout(state.results ?? []) })],
      };

    case 'pickStation': {
      if (!event.value) return { state, effects: [] };
      const station = state.candidates.find((candidate) => candidate.code === event.value);
      if (!station) return { state, effects: [] };
      return applyStation(state, station);
    }

    case 'choose': {
      if (!event.serviceId || !event.cls) return { state, effects: [] };
      return selectTrainAndClass(state, event.serviceId, event.cls);
    }

    case 'editField': {
      if (!canEdit(state) || !event.field) return { state, effects: [] };
      if (event.field === 'boarding' || event.field === 'destination' || event.field === 'date') {
        return {
          state: { ...state, editField: event.field, inputMode: 'text', autoTextMode: false },
          effects: [{ type: 'FOCUS_FIELD', field: event.field }],
        };
      }
      return {
        state: {
          ...state,
          step: 'PASSENGER',
          passengerField: event.field,
          editing: true,
          editField: event.field,
        },
        effects: [{ type: 'FOCUS_FIELD', field: event.field }, speak(askForField(event.field))],
      };
    }

    case 'restart':
      return {
        state: {
          ...initialState,
          step: 'INTENT',
          speechEngine: state.speechEngine,
          inputMode: state.autoTextMode ? 'voice' : state.inputMode,
        },
        effects: [speak('WELCOME')],
      };

    default:
      return { state, effects: [] };
  }
}

function onNext(state: SessionState): Transition {
  const reason = nextDisabledReason(state);
  if (reason) {
    return { state, effects: [speak(reason)] };
  }

  switch (state.step) {
    case 'BOARDING':
      return {
        state: { ...state, step: 'DESTINATION', failedRecognitions: 0, unclearCount: 0 },
        effects: [speak('ASK_DESTINATION')],
      };
    case 'DESTINATION':
      return {
        state: { ...state, step: 'DATE', failedRecognitions: 0, unclearCount: 0 },
        effects: [speak('ASK_DATE')],
      };
    case 'DATE':
      return searchTrains(state);
    case 'RESULTS':
    case 'SELECTION':
      return startPassenger(state);
    case 'PASSENGER':
      if (!isComplete(state.passenger)) {
        const field = missingField(state.passenger) ?? 'name';
        return {
          state: { ...state, passengerField: field },
          effects: [speak(askForField(field))],
        };
      }
      return withDraft(state);
    default:
      return { state, effects: [] };
  }
}

function onPrevious(state: SessionState): Transition {
  if (state.step === 'PAYMENT' || state.step === 'TICKET') {
    return { state, effects: [] };
  }
  const order: Step[] = [
    'LOGIN',
    'INTENT',
    'BOARDING',
    'DESTINATION',
    'DATE',
    'RESULTS',
    'PASSENGER',
    'REVIEW',
  ];
  const current = order.indexOf(state.step === 'SELECTION' ? 'RESULTS' : state.step);
  if (current <= 1) return { state, effects: [] };
  const target = order[current - 1];
  const nextState: SessionState = {
    ...state,
    step: target,
    unclearCount: 0,
    failedRecognitions: 0,
    showCandidates: false,
    candidates: [],
  };
  return { state: nextState, effects: [speak(promptForStep(nextState))] };
}

function onConfirm(state: SessionState): Transition {
  if (state.step !== 'REVIEW' || !state.bookingId || !state.confirmationToken) {
    return { state, effects: [speak('ERR_CONFIRM_UNCLEAR')] };
  }
  if (state.busy) return { state, effects: [] };
  return {
    state: { ...state, busy: true },
    effects: [
      callApi('bookings/confirm', 'POST', {
        bookingId: state.bookingId,
        token: state.confirmationToken,
        explicit: true,
      }),
    ],
  };
}

function onPay(state: SessionState): Transition {
  if (state.step !== 'PAYMENT' || !state.bookingId) return { state, effects: [] };
  if (state.busy) return { state, effects: [] };
  return {
    state: { ...state, busy: true },
    effects: [callApi('bookings/pay', 'POST', { bookingId: state.bookingId })],
  };
}

function onEditField(state: SessionState, event: Extract<Event, { type: 'EDIT_FIELD' }>): Transition {
  if (!canEdit(state)) return { state, effects: [] };
  const value = event.value.trim();
  if (!value) return { state, effects: [] };

  if (event.field === 'boarding' || event.field === 'destination') {
    return {
      state: { ...state, editField: event.field, inputMode: 'text', autoTextMode: false },
      effects: [callApi('stations/resolve', 'GET', { q: value, field: event.field })],
    };
  }
  if (event.field === 'date') {
    return {
      state: { ...state, editField: 'date', inputMode: 'text', autoTextMode: false },
      effects: [callApi('dates/parse', 'GET', { q: value, field: 'date' })],
    };
  }
  return {
    state: {
      ...state,
      passengerField: event.field,
      editing: state.step === 'REVIEW' ? true : state.editing,
      editField: event.field,
    },
    effects: [callApi('passenger/validate', 'POST', { field: event.field, value })],
  };
}

function onNluResult(
  state: SessionState,
  event: { intent: string; slots: Record<string, unknown>; confidence: number }
): Transition {
  const { intent, slots, confidence } = event;
  const base: SessionState = {
    ...state,
    busy: false,
    failedRecognitions: 0,
  };

  if (confidence < 0.5 || intent === 'unclear') {
    return handleUnclear(base);
  }

  switch (base.step) {
    case 'INTENT': {
      if (intent === 'select_booking') {
        return {
          state: { ...base, step: 'BOARDING', unclearCount: 0, showIntentButtons: false },
          effects: [speak('ASK_BOARDING')],
        };
      }
      if (intent === 'select_status') {
        return {
          state: {
            ...base,
            intentMisses: base.intentMisses + 1,
            showIntentButtons: base.intentMisses + 1 >= 2,
          },
          effects: [speak('STATUS_UNDER_WORK'), speak('ASK_INTENT_AGAIN')],
        };
      }
      return handleUnclear(base);
    }

    case 'BOARDING':
    case 'DESTINATION': {
      if (intent !== 'provide_stations') return handleUnclear(base);
      const boardingText = typeof slots.boarding === 'string' ? slots.boarding : undefined;
      const destinationText = typeof slots.destination === 'string' ? slots.destination : undefined;
      const primary = base.step === 'BOARDING' ? boardingText ?? destinationText : destinationText ?? boardingText;
      if (!primary) return handleUnclear(base);

      const pendingDestination =
        base.step === 'BOARDING' && boardingText && destinationText ? destinationText : undefined;

      return {
        state: {
          ...base,
          pendingDestinationText: pendingDestination,
          showCandidates: false,
          candidates: [],
        },
        effects: [callApi('stations/resolve', 'GET', { q: primary, field: base.step === 'BOARDING' ? 'boarding' : 'destination' })],
      };
    }

    case 'DATE': {
      if (intent !== 'provide_date') return handleUnclear(base);
      const dateText = typeof slots.dateText === 'string' ? slots.dateText : '';
      if (!dateText) return handleUnclear(base);
      return {
        state: base,
        effects: [callApi('dates/parse', 'GET', { q: dateText, field: 'date' })],
      };
    }

    case 'RESULTS':
    case 'SELECTION': {
      if (intent === 'read_out') {
        return {
          state: base,
          effects: [speak('RESULTS_READOUT', { readout: buildReadout(base.results ?? []) })],
        };
      }
      if (intent !== 'select_train') return handleUnclear(base);
      const text = typeof slots.text === 'string' ? slots.text : '';
      return interpretSelection(base, text);
    }

    case 'PASSENGER': {
      if (intent !== 'provide_passenger_field') {
        return { state: base, effects: [speak(askForField(base.passengerField))] };
      }
      const value = slots.value === undefined ? '' : String(slots.value);
      if (!value) return { state: base, effects: [speak(askForField(base.passengerField))] };
      return {
        state: base,
        effects: [callApi('passenger/validate', 'POST', { field: base.passengerField, value })],
      };
    }

    case 'REVIEW': {
      if (intent === 'confirm') {
        // Voice confirmation needs high confidence; otherwise ask again (FR-09.4).
        if (confidence < 0.9) {
          return { state: base, effects: [speak('ERR_CONFIRM_UNCLEAR')] };
        }
        return onConfirm(base);
      }
      if (intent === 'deny') {
        return { state: base, effects: [speak('ERR_CHANGE_WHAT')] };
      }
      if (intent === 'edit_field') {
        const field = slots.field;
        if (
          field === 'name' ||
          field === 'age' ||
          field === 'gender' ||
          field === 'mobile' ||
          field === 'boarding' ||
          field === 'destination' ||
          field === 'date'
        ) {
          return onButton(base, { type: 'BUTTON', name: 'editField', field });
        }
        return { state: base, effects: [speak('ERR_CHANGE_WHAT')] };
      }
      return { state: base, effects: [speak('ERR_CONFIRM_UNCLEAR')] };
    }

    default:
      return { state: base, effects: [] };
  }
}

function handleUnclear(state: SessionState): Transition {
  const unclearCount = state.unclearCount + 1;

  switch (state.step) {
    case 'INTENT':
      return {
        state: {
          ...state,
          intentMisses: state.intentMisses + 1,
          showIntentButtons: state.intentMisses + 1 >= 2,
        },
        effects: [speak('ASK_INTENT_AGAIN')],
      };

    case 'BOARDING':
    case 'DESTINATION':
      return {
        state: {
          ...state,
          unclearCount,
          showCandidates: state.candidates.length > 0,
        },
        effects: [speak('ERR_STATION_UNCLEAR')],
      };

    case 'DATE':
      return { state: { ...state, unclearCount }, effects: [speak('ASK_DATE')] };

    case 'RESULTS':
    case 'SELECTION':
      return { state: { ...state, unclearCount }, effects: [speak('ASK_TRAIN_CLASS')] };

    case 'PASSENGER':
      return {
        state: { ...state, unclearCount },
        effects: [speak(askForField(state.passengerField))],
      };

    case 'REVIEW':
      return { state: { ...state, unclearCount }, effects: [speak('ERR_CONFIRM_UNCLEAR')] };

    default:
      return { state: { ...state, unclearCount }, effects: [] };
  }
}

function applyStation(state: SessionState, station: StationRef): Transition {
  const editField = state.editField;

  if (editField === 'boarding' || editField === 'destination') {
    const boarding = editField === 'boarding' ? station : state.boarding;
    const destination = editField === 'destination' ? station : state.destination;
    if (boarding && destination && boarding.code === destination.code) {
      return { state: { ...state, editField: undefined }, effects: [speak('ERR_SAME_STATION')] };
    }
    if (boarding && destination && state.journeyDate) {
      return {
        state: {
          ...state,
          boarding,
          destination,
          editField: undefined,
          selection: undefined,
          selectionTrain: undefined,
          results: undefined,
          step: 'RESULTS',
        },
        effects: [
          speak('STEP_DONE'),
          callApi('trains/search', 'GET', { from: boarding.code, to: destination.code, date: state.journeyDate }),
        ],
      };
    }
    if (!boarding) {
      return {
        state: { ...state, boarding, editField: undefined, step: 'BOARDING' },
        effects: [speak('STEP_DONE'), speak('ASK_BOARDING')],
      };
    }
    if (!destination) {
      return {
        state: { ...state, boarding, destination: undefined, editField: undefined, step: 'DESTINATION' },
        effects: [speak('STEP_DONE'), speak('ASK_DESTINATION')],
      };
    }
    return {
      state: { ...state, boarding, destination, editField: undefined, step: 'DATE' },
      effects: [speak('STEP_DONE'), speak('ASK_DATE')],
    };
  }

  if (state.step === 'BOARDING') {
    if (state.pendingDestinationText) {
      return {
        state: {
          ...state,
          boarding: station,
          step: 'DESTINATION',
          pendingDestinationText: undefined,
          failedRecognitions: 0,
          unclearCount: 0,
        },
        effects: [
          speak('STEP_DONE'),
          speak('ASK_DESTINATION'),
          callApi('stations/resolve', 'GET', {
            q: state.pendingDestinationText,
            field: 'destination',
          }),
        ],
      };
    }
    return {
      state: {
        ...state,
        boarding: station,
        step: 'DESTINATION',
        candidates: [],
        showCandidates: false,
        failedRecognitions: 0,
        unclearCount: 0,
      },
      effects: [speak('STEP_DONE'), speak('ASK_DESTINATION')],
    };
  }

  if (state.step === 'DESTINATION') {
    if (state.boarding && state.boarding.code === station.code) {
      return { state, effects: [speak('ERR_SAME_STATION'), speak('ASK_DESTINATION')] };
    }
    return {
      state: { ...state, destination: station, step: 'DATE' },
      effects: [speak('STEP_DONE'), speak('ASK_DATE')],
    };
  }

  return { state, effects: [] };
}

function searchTrains(state: SessionState): Transition {
  if (!state.boarding || !state.destination || !state.journeyDate) {
    return { state, effects: [speak('ERR_GENERIC')] };
  }
  return {
    state: { ...state, selection: undefined, selectionTrain: undefined },
    effects: [
      callApi('trains/search', 'GET', {
        from: state.boarding.code,
        to: state.destination.code,
        date: state.journeyDate,
      }),
    ],
  };
}

function startPassenger(state: SessionState): Transition {
  return {
    state: {
      ...state,
      step: 'PASSENGER',
      passengerField: 'name',
      editing: false,
      editField: undefined,
      failedRecognitions: 0,
      unclearCount: 0,
    },
    effects: [speak('ASK_PASSENGER_NAME')],
  };
}

function withDraft(state: SessionState): Transition {
  if (!state.selection || !state.journeyDate || !isComplete(state.passenger)) {
    return { state, effects: [speak('ERR_GENERIC')] };
  }
  return {
    state: { ...state, step: 'REVIEW', editing: false, editField: undefined, failedRecognitions: 0 },
    effects: [
      callApi('bookings/draft', 'POST', {
        serviceId: state.selection.serviceId,
        date: state.journeyDate,
        cls: state.selection.cls,
        passenger: state.passenger,
        draftId: state.bookingId,
      }),
    ],
  };
}

function interpretSelection(state: SessionState, text: string): Transition {
  const results = state.results ?? [];
  const cls = parseClass(text);
  const trainMatch = matchTrain(text, results);

  let serviceId: number | undefined;
  if (trainMatch.kind === 'many') {
    return { state, effects: [speak('ERR_TRAIN_AMBIGUOUS')] };
  }
  if (trainMatch.kind === 'one') {
    serviceId = trainMatch.serviceId;
  } else if (state.selectionTrain) {
    serviceId = state.selectionTrain;
  }

  if (!serviceId) {
    if (cls) {
      // Class without a train: ask which train.
      return { state, effects: [speak('ASK_TRAIN_CLASS')] };
    }
    return { state, effects: [speak('ERR_TRAIN_NOT_FOUND')] };
  }

  if (!cls) {
    const train = results.find((entry) => entry.serviceId === serviceId);
    if (!train) return { state, effects: [speak('ERR_TRAIN_NOT_FOUND')] };
    return {
      state: { ...state, step: 'SELECTION', selectionTrain: serviceId },
      effects: [speak('ASK_CLASS')],
    };
  }

  return selectTrainAndClass(state, serviceId, cls);
}

function selectTrainAndClass(state: SessionState, serviceId: number, cls: ClassCode): Transition {
  const results = state.results ?? [];
  const train = results.find((entry) => entry.serviceId === serviceId);
  if (!train) return { state, effects: [speak('ERR_TRAIN_NOT_FOUND')] };

  const offer = classOffer(results, serviceId, cls);
  if (!offer || offer.seats <= 0) {
    return {
      state: { ...state, step: 'SELECTION', selectionTrain: serviceId },
      effects: [
        speak('ERR_NO_SEATS', {
          train: `${train.number} ${train.name}`,
          class: CLASS_LABEL[cls],
        }),
      ],
    };
  }

  return {
    state: {
      ...state,
      selection: { serviceId, cls },
      selectionTrain: undefined,
      step: 'PASSENGER',
      passengerField: 'name',
      editing: false,
      failedRecognitions: 0,
      unclearCount: 0,
      candidates: [],
      showCandidates: false,
    },
    effects: [
      speak('TRAIN_SELECTED', { train: `${train.number} ${train.name}`, class: CLASS_LABEL[cls] }),
      speak('ASK_PASSENGER_NAME'),
    ],
  };
}

function onApiResult(state: SessionState, event: { endpoint: string; data: unknown }): Transition {
  const base: SessionState = { ...state, busy: false };
  const endpoint = event.endpoint;
  const data = (event.data ?? {}) as Record<string, unknown>;

  if (endpoint === 'stations/resolve') {
    const status = String(data.status ?? 'not_found');
    if (status !== 'matched') {
      const candidates = Array.isArray(data.candidates) ? (data.candidates as StationRef[]) : [];
      return {
        state: {
          ...base,
          candidates,
          showCandidates: base.unclearCount + 1 >= 2 && candidates.length > 0,
          unclearCount: base.unclearCount + 1,
          editField: undefined,
        },
        effects: [speak(status === 'not_found' ? 'ERR_STATION_NOT_FOUND' : 'ERR_STATION_UNCLEAR')],
      };
    }
    const station = data.station as StationRef | undefined;
    if (!station) return { state: base, effects: [speak('ERR_STATION_NOT_FOUND')] };
    return applyStation({ ...base, candidates: [], showCandidates: false, unclearCount: 0 }, station);
  }

  if (endpoint === 'dates/parse') {
    if (typeof data.date === 'string') {
      const date = data.date;
      if (base.editField === 'date') {
        return {
          state: {
            ...base,
            journeyDate: date,
            editField: undefined,
            selection: undefined,
            selectionTrain: undefined,
            results: undefined,
            step: 'RESULTS',
          },
          effects: [
            speak('DATE_CONFIRMED', { date: formatLong(date) }),
            ...(base.boarding && base.destination
              ? [
                  callApi('trains/search', 'GET', {
                    from: base.boarding.code,
                    to: base.destination.code,
                    date,
                  }),
                ]
              : []),
          ],
        };
      }
      return {
        state: {
          ...base,
          journeyDate: date,
          step: 'RESULTS',
          selection: undefined,
          selectionTrain: undefined,
          results: undefined,
          failedRecognitions: 0,
          unclearCount: 0,
        },
        effects: [
          speak('DATE_CONFIRMED', { date: formatLong(date) }),
          ...(base.boarding && base.destination
            ? [
                callApi('trains/search', 'GET', {
                  from: base.boarding.code,
                  to: base.destination.code,
                  date,
                }),
              ]
            : []),
        ],
      };
    }
    return { state: base, effects: [speak('ERR_DATE_RANGE')] };
  }

  if (endpoint === 'trains/search') {
    const trains = (Array.isArray(data.trains) ? data.trains : []) as TrainResult[];
    const date = typeof data.date === 'string' ? data.date : base.journeyDate ?? '';
    const hasSeats = trains.some((train) => train.classes.some((offer) => offer.seats > 0));
    if (!hasSeats) {
      return {
        state: { ...base, results: trains, resultsDate: date },
        effects: [speak('ERR_NO_SEATS_ANY')],
      };
    }
    return {
      state: { ...base, results: trains, resultsDate: date, step: 'RESULTS' },
      effects: [
        speak('RESULTS_FOUND', {
          count: trains.length,
          date: formatLong(date),
        }),
      ],
    };
  }

  if (endpoint === 'passenger/validate') {
    const field = String(data.field ?? base.passengerField) as PassengerField;
    const passenger = fillPassenger(base, field, data.value as string | number);

    if (base.editField === field || base.editing) {
      return withDraft({ ...base, passenger, editing: false, editField: undefined });
    }

    const nextField = nextPassengerField(field);
    if (!nextField) {
      const effects: Effect[] = [
        speak('STEP_DONE'),
        speak('MOBILE_READBACK', { digits: spacedDigits(passenger.mobile) }),
      ];
      const transitionResult = withDraft({ ...base, passenger });
      return { state: transitionResult.state, effects: [...effects, ...transitionResult.effects] };
    }

    const effects: Effect[] = [speak('STEP_DONE'), speak(askForField(nextField))];
    return {
      state: { ...base, passenger, passengerField: nextField },
      effects,
    };
  }

  if (endpoint === 'bookings/draft') {
    const summary = data.summary as BookingSummary | undefined;
    const bookingId = Number(data.bookingId);
    const token = String(data.token ?? '');
    if (!summary || !bookingId || !token) {
      return { state: base, effects: [speak('ERR_GENERIC')] };
    }
    return {
      state: {
        ...base,
        bookingId,
        confirmationToken: token,
        summary,
        step: 'REVIEW',
        editing: false,
        editField: undefined,
      },
      effects: [speak('REVIEW_SUMMARY', summaryValues(summary))],
    };
  }

  if (endpoint === 'bookings/confirm') {
    return {
      state: { ...base, step: 'PAYMENT', failedRecognitions: 0, unclearCount: 0 },
      effects: [speak('PAYMENT_PROMPT')],
    };
  }

  if (endpoint === 'bookings/pay') {
    return {
      state: { ...base, pnr: String(data.pnr ?? ''), step: 'TICKET' },
      effects: [
        speak('TICKET_READY'),
        callApi('bookings/ticket', 'GET', { bookingId: base.bookingId }),
      ],
    };
  }

  if (endpoint === 'bookings/ticket') {
    return { state: { ...base, ticket: data as unknown as TicketData }, effects: [] };
  }

  return { state: base, effects: [] };
}

function onApiError(state: SessionState, event: { endpoint?: string; code: string; field?: string }): Transition {
  const base: SessionState = { ...state, busy: false };
  const code = event.code;
  const endpoint = event.endpoint ?? '';
  const results = state.results ?? [];
  const selection = state.selection;
  const train = selection ? results.find((entry) => entry.serviceId === selection.serviceId) : undefined;

  if (code === 'NLU_UNAVAILABLE' || code === 'RATE_LIMITED') {
    return {
      state: { ...base, inputMode: 'text', autoTextMode: false, nluRulesOnly: true },
      effects: [speak('ERR_LANGUAGE_BUSY'), { type: 'SET_INPUT_MODE', mode: 'text' }],
    };
  }

  if (code === 'MIC_DENIED') {
    return {
      state: { ...base, inputMode: 'text', autoTextMode: false },
      effects: [speak('ERR_MIC'), { type: 'SET_INPUT_MODE', mode: 'text' }],
    };
  }

  if (code === 'DATE_OUT_OF_RANGE') {
    return { state: base, effects: [speak('ERR_DATE_RANGE')] };
  }

  if (code === 'DATE_UNPARSED' || code === 'UNPARSED') {
    return { state: base, effects: [speak('ERR_DATE_UNPARSED')] };
  }

  if (code === 'SAME_STATION') {
    return { state: { ...base, step: 'DESTINATION' }, effects: [speak('ERR_SAME_STATION'), speak('ASK_DESTINATION')] };
  }

  if (code === 'STATION_NOT_FOUND') {
    return { state: base, effects: [speak('ERR_STATION_NOT_FOUND')] };
  }

  if (code === 'NO_SEATS') {
    if (endpoint === 'bookings/confirm') {
      // F12: seats taken between draft and confirm.
      return {
        state: {
          ...base,
          step: 'RESULTS',
          selection: undefined,
          selectionTrain: undefined,
          summary: undefined,
          bookingId: undefined,
          confirmationToken: undefined,
        },
        effects: [speak('ERR_SEATS_TAKEN'), ...(state.boarding && state.destination && state.journeyDate
          ? [
              callApi('trains/search', 'GET', {
                from: state.boarding.code,
                to: state.destination.code,
                date: state.journeyDate,
              }),
            ]
          : [])],
      };
    }
    return {
      state: { ...base, step: 'RESULTS', selection: undefined },
      effects: [
        speak('ERR_NO_SEATS', {
          train: train ? `${train.number} ${train.name}` : 'That train',
          class: selection ? CLASS_LABEL[selection.cls] : 'that class',
        }),
      ],
    };
  }

  if (code === 'VALIDATION_FAILED') {
    const field = (event.field as PassengerField | undefined) ?? state.passengerField;
    const message =
      field === 'name'
        ? 'ERR_INVALID_NAME'
        : field === 'age'
          ? 'ERR_INVALID_AGE'
          : field === 'gender'
            ? 'ERR_INVALID_GENDER'
            : 'ERR_INVALID_MOBILE';
    return {
      state: { ...base, step: 'PASSENGER', passengerField: field, editing: false },
      effects: [speak(message), speak(askForField(field))],
    };
  }

  if (code === 'INVALID_NAME' || code === 'INVALID_AGE' || code === 'INVALID_GENDER' || code === 'INVALID_MOBILE') {
    const field =
      code === 'INVALID_NAME'
        ? 'name'
        : code === 'INVALID_AGE'
          ? 'age'
          : code === 'INVALID_GENDER'
            ? 'gender'
            : 'mobile';
    const message =
      code === 'INVALID_NAME'
        ? 'ERR_INVALID_NAME'
        : code === 'INVALID_AGE'
          ? 'ERR_INVALID_AGE'
          : code === 'INVALID_GENDER'
            ? 'ERR_INVALID_GENDER'
            : 'ERR_INVALID_MOBILE';
    return {
      state: { ...base, step: 'PASSENGER', passengerField: field, editing: false },
      effects: [speak(message), speak(askForField(field))],
    };
  }

  if (code === 'HOLD_EXPIRED') {
    return {
      state: {
        ...base,
        step: 'REVIEW',
        bookingId: undefined,
        confirmationToken: undefined,
        summary: undefined,
      },
      effects: [speak('ERR_HOLD_EXPIRED'), ...(state.selection && state.journeyDate && isComplete(state.passenger)
        ? [
            callApi('bookings/draft', 'POST', {
              serviceId: state.selection.serviceId,
              date: state.journeyDate,
              cls: state.selection.cls,
              passenger: state.passenger,
            }),
          ]
        : [])],
    };
  }

  if (code === 'INVALID_TOKEN' || code === 'NOT_A_DRAFT') {
    return {
      state: { ...base, step: 'REVIEW', bookingId: undefined, confirmationToken: undefined },
      effects: [speak('ERR_GENERIC'), ...(state.selection && state.journeyDate && isComplete(state.passenger)
        ? [
            callApi('bookings/draft', 'POST', {
              serviceId: state.selection.serviceId,
              date: state.journeyDate,
              cls: state.selection.cls,
              passenger: state.passenger,
            }),
          ]
        : [])],
    };
  }

  return { state: base, effects: [speak('ERR_GENERIC')] };
}
