/**
 * Shared domain types. These are the contract between the browser state
 * machine, the API routes and the UI. Everything here is plain data so the
 * state machine stays pure and serialisable.
 */

export type ClassCode = 'SL' | '3A' | '2A';

export type Step =
  | 'LOGIN'
  | 'INTENT'
  | 'BOARDING'
  | 'DESTINATION'
  | 'DATE'
  | 'RESULTS'
  | 'SELECTION'
  | 'PASSENGER'
  | 'REVIEW'
  | 'PAYMENT'
  | 'TICKET';

export type PassengerField = 'name' | 'age' | 'gender' | 'mobile';

export interface StationRef {
  code: string;
  name: string;
}

export interface Station {
  id: number;
  code: string;
  name: string;
  city: string;
  aliases: string[];
}

export interface ClassOffer {
  cls: ClassCode;
  fare: number;
  seats: number;
}

export interface TrainResult {
  serviceId: number;
  number: string;
  name: string;
  departure: string;
  arrival: string;
  arrivesNextDay: boolean;
  durationMinutes: number;
  classes: ClassOffer[];
}

export interface Passenger {
  name?: string;
  age?: number;
  gender?: string;
  mobile?: string;
}

export interface BookingSummary {
  bookingId: number;
  from: string;
  to: string;
  date: string;
  train: string;
  cls: ClassCode;
  departure: string;
  arrival: string;
  fare: number;
  passenger: Required<Passenger>;
}

export interface TicketData extends BookingSummary {
  pnr: string;
  status: string;
}

export interface StationResolution {
  status: 'matched' | 'unclear' | 'not_found';
  station?: StationRef;
  candidates: StationRef[];
  confidence: number;
}

export interface ApiError {
  code: string;
  message: string;
  field?: string;
}

export interface EventLogRecord {
  sessionId: string;
  step: string;
  transcript: string;
  extracted: Record<string, unknown>;
  responseCode: string;
  speechEngine: string;
  latencyMs: number;
  outcome: 'success' | 'failure' | 'info';
}

export const CLASS_LABEL: Record<ClassCode, string> = {
  SL: 'Sleeper',
  '3A': '3A',
  '2A': '2A',
};

export const CLASSES: ClassCode[] = ['SL', '3A', '2A'];

export const PASSENGER_FIELDS: PassengerField[] = ['name', 'age', 'gender', 'mobile'];

export const PASSENGER_LABEL: Record<PassengerField, string> = {
  name: 'Passenger name',
  age: 'Age',
  gender: 'Gender',
  mobile: 'Mobile number',
};
