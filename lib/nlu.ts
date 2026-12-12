import type { PassengerField, Step } from './types';
import {
  cleanName,
  parseSpokenDigits,
  parseSpokenNumber,
  validateGender,
} from './validators';

/**
 * Understanding service (server side). Rules handle simple replies before any
 * model call (G-10): yes, no, digits, a single station name and dates. The
 * model only turns messy phrasing into fields; it never sees fares or seats
 * and never decides the next step.
 */

export type Intent =
  | 'select_booking'
  | 'select_status'
  | 'provide_stations'
  | 'provide_date'
  | 'select_train'
  | 'provide_passenger_field'
  | 'confirm'
  | 'deny'
  | 'edit_field'
  | 'read_out'
  | 'unclear';

export const INTENTS: Intent[] = [
  'select_booking',
  'select_status',
  'provide_stations',
  'provide_date',
  'select_train',
  'provide_passenger_field',
  'confirm',
  'deny',
  'edit_field',
  'read_out',
  'unclear',
];

export interface NluInput {
  step: Step;
  utterance: string;
  passengerField?: PassengerField;
  stationNames?: string[];
  rulesOnly?: boolean;
}

export interface NluOutput {
  intent: Intent;
  slots: Record<string, unknown>;
  confidence: number;
  source: 'rules' | 'llm';
}

export class NluUnavailable extends Error {
  code: 'NLU_UNAVAILABLE' | 'RATE_LIMITED';

  constructor(code: 'NLU_UNAVAILABLE' | 'RATE_LIMITED', message?: string) {
    super(message ?? code);
    this.code = code;
  }
}

const CONFIRM_WORDS =
  /^(?:yes|yeah|yep|yup|confirm|confirmed|book it|book now|done|ok|okay|sure|correct|proceed|go ahead|pay|i confirm|please confirm|yes please|yes confirm|yes book it)[.! ]*$/;

const DENY_WORDS = /^(?:no|nope|not yet|wait|cancel|stop|wrong|no thanks|no thank you|change it|do not book)[.! ]*$/;

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function tokens(text: string): string[] {
  return normalize(text).split(' ').filter(Boolean);
}

function hasDateSignal(text: string): boolean {
  return /\b(?:today|tonight|tomorrow|tmrw|day after|overmorrow|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december)\b/.test(
    text
  ) || /\b\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?\b/.test(text) || /\bin \d{1,2} days?\b/.test(text);
}

function hasTrainSignal(text: string): boolean {
  return /\b\d{1,2}[:.]\d{2}\b/.test(text)
    || /\b(?:am|pm|morning|afternoon|evening|night)\b/.test(text)
    || /\b(?:first|second|third|fourth|1st|2nd|3rd|4th|one|two|three|four|last)\b/.test(text)
    || /\b(?:sleeper|sl|3a|2a|3 ac|2 ac|third ac|second ac|ac)\b/.test(text)
    || /\btbt\b/i.test(text)
    || /\b(?:express|superfast|malwa|avantika|narmada)\b/.test(text)
    || /\b\d{3}\b/.test(text);
}

type EditTarget = PassengerField | 'boarding' | 'destination' | 'date';

function fieldFromText(text: string): EditTarget | undefined {
  if (/\bname\b/.test(text)) return 'name';
  if (/\bage\b|\byears?\b/.test(text)) return 'age';
  if (/\bgender\b|\bsex\b/.test(text)) return 'gender';
  if (/\bmobile\b|\bphone\b|\bnumber\b/.test(text)) return 'mobile';
  if (/\bdate\b|\bday\b|\bwhen\b/.test(text)) return 'date';
  if (/\bboarding\b|\bfrom\b|\bsource\b|\borigin\b/.test(text)) return 'boarding';
  if (/\bdestination\b|\bto station\b|\barrival\b/.test(text)) return 'destination';
  return undefined;
}

/** Rules-first understanding. Returns null when no rule confidently applies. */
export function understandWithRules(input: NluInput): NluOutput | null {
  const text = normalize(input.utterance);
  if (!text) return null;
  const words = tokens(text);

  switch (input.step) {
    case 'INTENT': {
      if (/\bstatus\b|\bpnr\b|\btrack\b|\bwhere is (?:my )?train\b/.test(text)) {
        return { intent: 'select_status', slots: {}, confidence: 0.96, source: 'rules' };
      }
      if (/\bbook|\bticket|\breserve|\bjourney\b/.test(text)) {
        return { intent: 'select_booking', slots: {}, confidence: 0.96, source: 'rules' };
      }
      return null;
    }

    case 'REVIEW': {
      // A hedge is never a clear confirmation (G-01). Treat it as unclear
      // before any yes/no matching so nothing can be booked by accident.
      if (/\b(?:maybe|perhaps|probably|possibly|might|not sure|i think|i guess)\b/.test(text)) {
        return { intent: 'unclear', slots: {}, confidence: 0.2, source: 'rules' };
      }
      if (DENY_WORDS.test(text) || /^no\b/.test(text)) {
        const field = fieldFromText(text);
        if (field) {
          return { intent: 'edit_field', slots: { field }, confidence: 0.95, source: 'rules' };
        }
        return { intent: 'deny', slots: {}, confidence: 0.95, source: 'rules' };
      }
      if (CONFIRM_WORDS.test(text) || (words.length <= 4 && /\b(?:confirm|book it)\b/.test(text))) {
        return { intent: 'confirm', slots: {}, confidence: 0.97, source: 'rules' };
      }
      if (/\b(?:change|edit|correct|fix|modify)\b/.test(text)) {
        return {
          intent: 'edit_field',
          slots: { field: fieldFromText(text) },
          confidence: 0.9,
          source: 'rules',
        };
      }
      return null;
    }

    case 'PAYMENT':
    case 'TICKET': {
      if (CONFIRM_WORDS.test(text)) {
        // Payment is tap only. This is understood, then refused by the machine.
        return { intent: 'confirm', slots: {}, confidence: 0.9, source: 'rules' };
      }
      return null;
    }

    case 'PASSENGER': {
      const field = input.passengerField;
      if (!field) return null;

      if (field === 'age') {
        const age = parseSpokenNumber(text);
        if (age !== null) {
          return { intent: 'provide_passenger_field', slots: { value: String(age) }, confidence: 0.96, source: 'rules' };
        }
      }

      if (field === 'mobile') {
        const digits = parseSpokenDigits(text);
        if (digits) {
          return {
            intent: 'provide_passenger_field',
            slots: { value: digits },
            confidence: 0.96,
            source: 'rules',
          };
        }
      }

      if (field === 'gender') {
        const gender = validateGender(text);
        if (gender.ok) {
          return {
            intent: 'provide_passenger_field',
            slots: { value: String(gender.value) },
            confidence: 0.96,
            source: 'rules',
          };
        }
      }

      if (field === 'name') {
        // Keep the speaker's capitalisation: names are displayed, not matched.
        const name = cleanName(input.utterance);
        if (name.length >= 2 && /[\p{L}]/u.test(name)) {
          return {
            intent: 'provide_passenger_field',
            slots: { value: name },
            confidence: 0.9,
            source: 'rules',
          };
        }
      }
      return null;
    }

    case 'BOARDING':
    case 'DESTINATION': {
      const cleaned = text
        .replace(/^(?:my boarding station is|my station is|boarding station is|station is|i am at|i'm at|i am in|i'm in|board at)\s+/, '')
        .replace(/^(?:my destination is|destination is|i want to go to|i want to travel to|i need to go to|please take me to|to)\s+/, '')
        .replace(/[.!?]+$/, '')
        .trim();

      const fromTo = text.match(/\bfrom\s+(.+?)\s+to\s+(.+?)[.!?]*$/);
      if (fromTo) {
        return {
          intent: 'provide_stations',
          slots: {
            boarding: fromTo[1].replace(/\bplease\b/g, '').trim(),
            destination: fromTo[2].replace(/\bplease\b/g, '').trim(),
          },
          confidence: 0.95,
          source: 'rules',
        };
      }

      const toFrom = text.match(/\bto\s+(.+?)\s+from\s+(.+?)[.!?]*$/);
      if (toFrom) {
        return {
          intent: 'provide_stations',
          slots: {
            destination: toFrom[1].replace(/\bplease\b/g, '').trim(),
            boarding: toFrom[2].replace(/\bplease\b/g, '').trim(),
          },
          confidence: 0.95,
          source: 'rules',
        };
      }

      if (!cleaned) return null;
      return {
        intent: 'provide_stations',
        slots: input.step === 'BOARDING' ? { boarding: cleaned } : { destination: cleaned },
        confidence: 0.9,
        source: 'rules',
      };
    }

    case 'DATE': {
      if (hasDateSignal(text)) {
        return { intent: 'provide_date', slots: { dateText: text }, confidence: 0.9, source: 'rules' };
      }
      return null;
    }

    case 'RESULTS':
    case 'SELECTION': {
      if (/\b(?:read|hear|tell me|what are|say them|options)\b/.test(text)) {
        return { intent: 'read_out', slots: {}, confidence: 0.9, source: 'rules' };
      }
      if (hasTrainSignal(text)) {
        return { intent: 'select_train', slots: { text }, confidence: 0.9, source: 'rules' };
      }
      return null;
    }

    default:
      return null;
  }
}

function systemPrompt(input: NluInput): string {
  const stationList = (input.stationNames ?? []).join(', ');
  return [
    'You extract structured fields for a train ticket booking app.',
    'Reply with JSON only, no prose.',
    `Current step: ${input.step}.${input.passengerField ? ` Asking for passenger ${input.passengerField}.` : ''}`,
    'Allowed intents: select_booking, select_status, provide_stations, provide_date, select_train, provide_passenger_field, confirm, deny, edit_field, read_out, unclear.',
    'Slots must be objects with plain strings. Never invent a station that is not in the list.',
    stationList ? `Known stations: ${stationList}.` : '',
    'For stations, copy the words the user actually said into boarding or destination; backend code resolves them.',
    'For dates, copy the words the user said into dateText; backend code parses them.',
    'For passenger fields, put the value into "value".',
    'For a train selection, copy the words the user said into "text".',
    'For edit_field, put one of name, age, gender, mobile, boarding, destination, date into "field".',
    'If the user hedges (maybe, perhaps, I think so, not sure), use intent unclear.',
    'Confidence is a number from 0 to 1.',
    'Return shape: {"intent":"...","slots":{},"confidence":0.0}',
  ]
    .filter(Boolean)
    .join('\n');
}

const ALLOWED_SLOT_KEYS = new Set([
  'boarding',
  'destination',
  'dateText',
  'text',
  'value',
  'field',
  'from',
  'to',
  'train',
]);

function coerceSlots(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const slots: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!ALLOWED_SLOT_KEYS.has(key)) continue;
    if (typeof value === 'string' && value.trim()) slots[key] = value.trim();
    if (typeof value === 'number') slots[key] = String(value);
  }
  return slots;
}

function validateLlmOutput(raw: unknown): NluOutput | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const intent = String(data.intent ?? '');
  if (!INTENTS.includes(intent as Intent)) return null;
  const slots = coerceSlots(data.slots);
  let confidence = Number(data.confidence);
  if (!Number.isFinite(confidence)) confidence = 0.6;
  confidence = Math.max(0, Math.min(1, confidence));
  if (intent === 'unclear') confidence = Math.min(confidence, 0.3);
  return { intent: intent as Intent, slots, confidence, source: 'llm' };
}

/** Pull the first JSON object out of a model reply, tolerating prose or fences. */
function extractJson(content: string): unknown {
  const trimmed = content.trim();
  const candidates = [trimmed];
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      /* try the next shape */
    }
  }
  return null;
}

async function askGroq(
  apiKey: string,
  model: string,
  input: NluInput,
  strict: boolean
): Promise<{ status: number; content: string }> {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      // gpt-oss spends tokens on reasoning before it writes the JSON, so a
      // tight budget truncates the answer and Groq rejects it as invalid JSON.
      max_tokens: 900,
      ...(strict ? { response_format: { type: 'json_object' }, reasoning_effort: 'low' } : {}),
      messages: [
        { role: 'system', content: systemPrompt(input) },
        { role: 'user', content: input.utterance },
      ],
    }),
    signal: AbortSignal.timeout(12000),
  });
  const text = await response.text().catch(() => '');
  let content = '';
  try {
    const data = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }> };
    content = data.choices?.[0]?.message?.content ?? '';
  } catch {
    content = '';
  }
  return { status: response.status, content };
}

export async function understand(input: NluInput): Promise<NluOutput> {
  const ruleResult = understandWithRules(input);
  if (ruleResult) return ruleResult;

  if (input.rulesOnly) {
    return { intent: 'unclear', slots: {}, confidence: 0, source: 'rules' };
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new NluUnavailable('NLU_UNAVAILABLE', 'GROQ_API_KEY is not set');

  const model = process.env.GROQ_NLU_MODEL || 'openai/gpt-oss-20b';

  // One strict attempt (JSON mode), then one plain attempt that we parse
  // ourselves. Only a real outage or rate limit reaches the caller, so a
  // single quirky reply cannot knock the whole session into text-only mode.
  let lastStatus = 0;
  let networkFailures = 0;
  let parsed: unknown = null;

  for (const strict of [true, false]) {
    let reply: { status: number; content: string };
    try {
      reply = await askGroq(apiKey, model, input, strict);
    } catch {
      networkFailures += 1;
      continue;
    }
    if (reply.status === 429) throw new NluUnavailable('RATE_LIMITED', 'Language service rate limit');
    if (reply.status >= 500) {
      lastStatus = reply.status;
      continue;
    }
    if (reply.status !== 200) {
      lastStatus = reply.status;
      continue;
    }
    const candidate = extractJson(reply.content);
    if (candidate) {
      parsed = candidate;
      break;
    }
  }

  if (networkFailures === 2) {
    throw new NluUnavailable('NLU_UNAVAILABLE', 'Language service did not answer');
  }

  if (!parsed) {
    // The service answered but produced nothing usable. That is an extractor
    // miss, not an outage: ask the user again instead of degrading the app.
    if (lastStatus >= 400) {
      throw new NluUnavailable('NLU_UNAVAILABLE', `Language service error ${lastStatus}`);
    }
    return { intent: 'unclear', slots: {}, confidence: 0, source: 'llm' };
  }

  const validated = validateLlmOutput(parsed);
  if (!validated) return { intent: 'unclear', slots: {}, confidence: 0, source: 'llm' };

  // Normalise alternate slot names the model may use.
  if (validated.intent === 'provide_stations') {
    if (validated.slots.from && !validated.slots.boarding) validated.slots.boarding = validated.slots.from;
    if (validated.slots.to && !validated.slots.destination) {
      validated.slots.destination = validated.slots.to;
    }
  }
  if (validated.intent === 'select_train') {
    if (validated.slots.train && !validated.slots.text) validated.slots.text = validated.slots.train;
  }
  return validated;
}
