'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { sayCode } from '@/lib/copy';
import { addDays, formatDuration, formatLong, istToday } from '@/lib/dates';
import { downloadTicketPdf } from '@/lib/pdf';
import { askForField, canEdit, nextDisabledReason, type EditField } from '@/lib/stateMachine';
import type { Event, SessionState } from '@/lib/stateMachine';
import type { ClassCode, TicketData, TrainResult } from '@/lib/types';
import { CLASS_LABEL, PASSENGER_LABEL } from '@/lib/types';
import {
  ArrowRightIcon,
  CheckIcon,
  DownloadIcon,
  LockIcon,
  StatusIcon,
  TicketIcon,
  TrainIcon,
  WarningIcon,
} from './Icons';
import { Stepper, stepIndex } from './Stepper';

type ButtonName = Extract<Event, { type: 'BUTTON' }>['name'];

export interface ButtonPayload {
  field?: EditField;
  value?: string;
  serviceId?: number;
  cls?: ClassCode;
}

interface Props {
  state: SessionState;
  onButton: (name: ButtonName, payload?: ButtonPayload) => void;
  onEdit: (field: EditField, value: string) => void;
}

/* ------------------------------- pieces -------------------------------- */

function SectionHead({
  eyebrow,
  title,
  aside,
}: {
  eyebrow: string;
  title: string;
  aside?: React.ReactNode;
}) {
  return (
    <div className="section-head">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1 className="h1">{title}</h1>
      </div>
      {aside}
    </div>
  );
}

function Field({
  id,
  label,
  value,
  placeholder,
  type = 'text',
  inputMode,
  min,
  max,
  disabled,
  focus,
  commitOnChange,
  onCommit,
}: {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  type?: string;
  inputMode?: 'numeric' | 'text' | 'tel';
  min?: string;
  max?: string;
  disabled?: boolean;
  focus?: boolean;
  commitOnChange?: boolean;
  onCommit: (value: string) => void;
}) {
  const committed = useRef(value);

  const commit = (raw: string) => {
    const next = raw.trim();
    if (!next || next === committed.current || next === value) return;
    committed.current = next;
    onCommit(next);
  };

  return (
    <div className={`field ${value ? 'filled' : ''} ${focus ? 'focus' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        key={`${id}-${value}`}
        defaultValue={value}
        type={type}
        inputMode={inputMode}
        min={min}
        max={max}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        onBlur={(event) => commit(event.target.value)}
        onChange={(event) => {
          if (commitOnChange) commit(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </div>
  );
}

function TrainCard({
  train,
  selectedCls,
  awaiting,
  interactive,
  onChoose,
}: {
  train: TrainResult;
  selectedCls?: ClassCode;
  awaiting?: boolean;
  interactive: boolean;
  onChoose: (serviceId: number, cls: ClassCode) => void;
}) {
  return (
    <article className={`train-card ${selectedCls ? 'selected' : ''} ${awaiting ? 'awaiting' : ''}`}>
      <div className="train-top">
        <div className="train-id">
          <span className="train-no">{train.number}</span>
          <h3 className="train-name">{train.name}</h3>
        </div>
        <div className="train-times">
          <span className="time">{train.departure}</span>
          <span className="dur">{formatDuration(train.durationMinutes)}</span>
          <span className="time">
            {train.arrival}
            {train.arrivesNextDay && <small> +1</small>}
          </span>
        </div>
      </div>

      <div className="classes">
        {train.classes.map((offer) => {
          const soldOut = offer.seats <= 0;
          return (
            <button
              key={offer.cls}
              type="button"
              className={`class-chip ${selectedCls === offer.cls ? 'selected' : ''} ${
                soldOut ? 'soldout' : ''
              }`}
              disabled={soldOut || !interactive}
              aria-pressed={selectedCls === offer.cls}
              aria-label={`${CLASS_LABEL[offer.cls]}, ${offer.fare} rupees, ${
                soldOut ? 'sold out' : `${offer.seats} seats left`
              }`}
              onClick={() => onChoose(train.serviceId, offer.cls)}
            >
              <span className="cls">{CLASS_LABEL[offer.cls]}</span>
              <span className="fare">₹{offer.fare}</span>
              <span className="seats">{soldOut ? 'Sold out' : `${offer.seats} seats left`}</span>
            </button>
          );
        })}
      </div>
    </article>
  );
}

function TicketView({ ticket }: { ticket: TicketData }) {
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    setDownloading(true);
    try {
      await downloadTicketPdf(ticket);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <div className="ticket">
        <div className="watermark" aria-hidden>
          <span>DEMO TICKET · NOT VALID FOR TRAVEL</span>
        </div>

        <div className="ticket-head">
          <div className="pnr-block">
            <div className="label">PNR</div>
            <div className="pnr">{ticket.pnr}</div>
            <div className="small muted">Confirmed · demo booking</div>
          </div>
          <span className="demo-stamp">NOT VALID FOR TRAVEL</span>
        </div>

        <div className="ticket-grid">
          <div>
            <div className="tk-label">From</div>
            <div className="tk-value">{ticket.from}</div>
          </div>
          <div>
            <div className="tk-label">To</div>
            <div className="tk-value">{ticket.to}</div>
          </div>
          <div>
            <div className="tk-label">Date</div>
            <div className="tk-value">{formatLong(ticket.date)}</div>
          </div>
          <div>
            <div className="tk-label">Train</div>
            <div className="tk-value">{ticket.train}</div>
          </div>
          <div>
            <div className="tk-label">Departure</div>
            <div className="tk-value">{ticket.departure}</div>
          </div>
          <div>
            <div className="tk-label">Arrival</div>
            <div className="tk-value">{ticket.arrival}</div>
          </div>
          <div>
            <div className="tk-label">Class</div>
            <div className="tk-value">{CLASS_LABEL[ticket.cls]}</div>
          </div>
          <div>
            <div className="tk-label">Fare</div>
            <div className="tk-value">₹{ticket.fare}</div>
          </div>
          <div>
            <div className="tk-label">Passenger</div>
            <div className="tk-value">
              {ticket.passenger.name} · {ticket.passenger.age} · {ticket.passenger.gender}
            </div>
          </div>
          <div>
            <div className="tk-label">Mobile</div>
            <div className="tk-value">{ticket.passenger.mobile}</div>
          </div>
        </div>
      </div>

      <div className="btn-row">
        <button type="button" className="btn btn-primary btn-lg" onClick={download} disabled={downloading}>
          <DownloadIcon width={17} height={17} />
          {downloading ? 'Preparing PDF…' : 'Download PDF'}
        </button>
      </div>
    </>
  );
}

/* ------------------------------- screen -------------------------------- */

export function SharedScreen({ state, onButton, onEdit }: Props) {
  const today = useMemo(() => istToday(), []);
  const maxDate = useMemo(() => addDays(today, 7), [today]);
  const focusField = state.step === 'PASSENGER' ? state.passengerField : undefined;
  const editable = canEdit(state);
  const nextReason = nextDisabledReason(state);
  const index = stepIndex(state.step);
  const focusApplied = useRef<string>('');

  useEffect(() => {
    const target = state.editField ?? focusField;
    if (!target) return;
    if (focusApplied.current === `${state.step}-${target}`) return;
    const element = document.getElementById(`field-${target}`);
    if (element instanceof HTMLInputElement) {
      element.focus();
      focusApplied.current = `${state.step}-${target}`;
    }
  }, [state.editField, focusField, state.step]);

  const routeLabel =
    state.boarding && state.destination
      ? `${state.boarding.name} → ${state.destination.name}`
      : 'Your route';

  return (
    <section className="panel screen" aria-label="Booking screen">
      <Stepper state={state} />

      <div className="screen-body">
        {state.speechEngine === 'browser' && (
          <div className="banner">
            <WarningIcon width={15} height={15} />
            <span>
              Browser voice is in use for the rest of this session. Your data is kept.
            </span>
          </div>
        )}

        {state.nluRulesOnly && (
          <div className="banner error">
            <WarningIcon width={15} height={15} />
            <span>
              The language service is busy. Typed answers are being parsed by simple rules until
              it recovers.
            </span>
          </div>
        )}

        {state.step === 'INTENT' && (
          <>
            <SectionHead
              eyebrow="Welcome"
              title="What would you like to do?"
              aside={
                <span className="engine-badge">
                  <span className="dot" aria-hidden /> Demo
                </span>
              }
            />
            <p className="muted" style={{ margin: 0, maxWidth: '52ch' }}>
              Say <strong>ticket booking</strong> or tap a card. The agent asks one question at a
              time and fills this screen as you speak.
            </p>
            <div className="intent-grid">
              <button
                type="button"
                className="intent-card primary"
                onClick={() => onButton('selectBooking')}
              >
                <span className="intent-icon">
                  <TicketIcon width={20} height={20} />
                </span>
                <span className="intent-title">Ticket booking</span>
                <span className="intent-desc">
                  Indore ↔ Mumbai · four sample trains · one passenger
                </span>
              </button>
              <button
                type="button"
                className="intent-card"
                onClick={() => onButton('selectStatus')}
              >
                <span className="intent-icon">
                  <StatusIcon width={20} height={20} />
                </span>
                <span className="intent-title">Ticket status</span>
                <span className="intent-desc">Under work in this prototype</span>
              </button>
            </div>
          </>
        )}

        {(state.step === 'BOARDING' || state.step === 'DESTINATION') && (
          <>
            <SectionHead
              eyebrow="Step 2 · Stations"
              title="Where are you travelling?"
              aside={
                <span className="engine-badge">
                  <TrainIcon width={13} height={13} /> 2 stations supported
                </span>
              }
            />
            <div className="route-grid">
              <Field
                id="field-boarding"
                label="Boarding station"
                value={state.boarding?.name ?? ''}
                placeholder="Say or type a station"
                disabled={!editable}
                focus={state.editField === 'boarding' || state.step === 'BOARDING'}
                onCommit={(value) => onEdit('boarding', value)}
              />
              <div className="swap" aria-hidden>
                <ArrowRightIcon width={16} height={16} />
              </div>
              <Field
                id="field-destination"
                label="Destination"
                value={state.destination?.name ?? ''}
                placeholder="Say or type a station"
                disabled={!editable}
                focus={state.editField === 'destination' || state.step === 'DESTINATION'}
                onCommit={(value) => onEdit('destination', value)}
              />
            </div>

            {state.showCandidates && state.candidates.length > 0 && (
              <div>
                <p className="hint" style={{ marginTop: 0 }}>
                  Did you mean one of these?
                </p>
                <div className="quick-chips">
                  {state.candidates.map((candidate) => (
                    <button
                      key={candidate.code}
                      type="button"
                      className="chip"
                      onClick={() => onButton('pickStation', { value: candidate.code })}
                    >
                      {candidate.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <p className="hint" style={{ margin: 0 }}>
              Supported stations: Indore Junction (INDB) and Mumbai Central (BCT). Try “Bombay” —
              aliases work.
            </p>
          </>
        )}

        {state.step === 'DATE' && (
          <>
            <SectionHead
              eyebrow="Step 3 · Date"
              title="When do you want to travel?"
              aside={<span className="engine-badge">Today to {formatLong(maxDate)}</span>}
            />
            <div className="passenger-grid">
              <Field
                id="field-date"
                label="Journey date"
                type="date"
                value={state.journeyDate ?? ''}
                min={today}
                max={maxDate}
                disabled={!editable}
                focus={state.editField === 'date'}
                commitOnChange
                onCommit={(value) => onEdit('date', value)}
              />
              <div className="field">
                <label>Selected</label>
                <div style={{ paddingTop: 12, fontWeight: 600 }}>
                  {state.journeyDate ? formatLong(state.journeyDate) : 'No date yet'}
                </div>
              </div>
            </div>
            <div className="quick-chips">
              {[0, 1, 2, 3].map((offset) => {
                const date = addDays(today, offset);
                return (
                  <button
                    key={date}
                    type="button"
                    className={`chip ${state.journeyDate === date ? 'active' : ''}`}
                    onClick={() => onEdit('date', date)}
                  >
                    {offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : formatLong(date).split(',')[0]}
                  </button>
                );
              })}
            </div>
            <p className="hint" style={{ margin: 0 }}>
              Say “tomorrow”, “day after tomorrow”, “10 December” or “next Friday”. The window is
              seven days.
            </p>
          </>
        )}

        {(state.step === 'RESULTS' || state.step === 'SELECTION') && (
          <>
            <SectionHead
              eyebrow="Step 4 · Train and class"
              title={state.results?.length ? 'Pick a train and class' : 'Finding trains…'}
              aside={
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => onButton('readOut')}
                  disabled={!state.results?.length}
                >
                  Read these out
                </button>
              }
            />
            <p className="muted small" style={{ margin: 0 }}>
              {routeLabel}
              {state.resultsDate ? ` · ${formatLong(state.resultsDate)}` : ''} · fares and seats
              come straight from the database
            </p>

            {!state.results?.length && <p className="muted">Searching the timetable…</p>}

            <div className="train-list">
              {state.results?.map((train) => (
                <TrainCard
                  key={train.serviceId}
                  train={train}
                  selectedCls={
                    state.selection?.serviceId === train.serviceId
                      ? state.selection.cls
                      : undefined
                  }
                  awaiting={state.selectionTrain === train.serviceId}
                  interactive={editable}
                  onChoose={(serviceId, cls) => onButton('choose', { serviceId, cls })}
                />
              ))}
            </div>

            {state.selection && (
              <div className="banner">
                <CheckIcon width={15} height={15} />
                <span>
                  Selected {CLASS_LABEL[state.selection.cls]} on{' '}
                  {state.results?.find((train) => train.serviceId === state.selection?.serviceId)?.number}.
                  Its seats are held when you reach the review step.
                </span>
              </div>
            )}
          </>
        )}

        {state.step === 'PASSENGER' && (
          <>
            <SectionHead
              eyebrow="Step 5 · Passenger"
              title="Who is travelling?"
              aside={<span className="engine-badge">One passenger</span>}
            />
            <div className="question">
              <TrainIcon width={17} height={17} />
              <span>
                {sayCode(askForField(state.passengerField))}{' '}
                <span className="muted small">Ask the agent, or type it here.</span>
              </span>
            </div>

            <div className="passenger-grid">
              <Field
                id="field-name"
                label={PASSENGER_LABEL.name}
                value={state.passenger.name ?? ''}
                placeholder="Letters, spaces and full stops"
                disabled={!editable}
                focus={state.passengerField === 'name'}
                onCommit={(value) => onEdit('name', value)}
              />
              <Field
                id="field-age"
                label={PASSENGER_LABEL.age}
                value={state.passenger.age !== undefined ? String(state.passenger.age) : ''}
                placeholder="1 to 120"
                inputMode="numeric"
                disabled={!editable}
                focus={state.passengerField === 'age'}
                onCommit={(value) => onEdit('age', value)}
              />
              <div className="field">
                <label>Gender</label>
                <div className="gender-row">
                  {['Male', 'Female', 'Other'].map((gender) => (
                    <button
                      key={gender}
                      type="button"
                      className={`chip ${state.passenger.gender === gender ? 'active' : ''}`}
                      onClick={() => onEdit('gender', gender)}
                      disabled={!editable}
                    >
                      {gender}
                    </button>
                  ))}
                </div>
              </div>
              <Field
                id="field-mobile"
                label={PASSENGER_LABEL.mobile}
                value={state.passenger.mobile ?? ''}
                placeholder="10 digits, starting 6–9"
                inputMode="tel"
                disabled={!editable}
                focus={state.passengerField === 'mobile'}
                onCommit={(value) => onEdit('mobile', value)}
              />
            </div>

            <p className="hint" style={{ margin: 0 }}>
              Use fake details only. Mobile numbers are masked in logs. Say “nine eight seven…”
              or type digits.
            </p>
          </>
        )}

        {state.step === 'REVIEW' && (
          <>
            <SectionHead
              eyebrow="Step 6 · Review"
              title="Check before you confirm"
              aside={<span className="engine-badge">Nothing booked yet</span>}
            />
            {state.summary ? (
              <>
                <div className="card summary">
                  <div className="summary-row">
                    <span className="summary-label">Route</span>
                    <span className="summary-value">
                      {state.summary.from} → {state.summary.to}
                    </span>
                    <button
                      type="button"
                      className="edit-link"
                      onClick={() => onButton('editField', { field: 'boarding' })}
                    >
                      Edit
                    </button>
                  </div>
                  <div className="summary-row">
                    <span className="summary-label">Date</span>
                    <span className="summary-value">{formatLong(state.summary.date)}</span>
                    <button
                      type="button"
                      className="edit-link"
                      onClick={() => onButton('editField', { field: 'date' })}
                    >
                      Edit
                    </button>
                  </div>
                  <div className="summary-row">
                    <span className="summary-label">Train</span>
                    <span className="summary-value">
                      {state.summary.train} · {state.summary.departure} → {state.summary.arrival}
                    </span>
                    <span />
                  </div>
                  <div className="summary-row">
                    <span className="summary-label">Class</span>
                    <span className="summary-value">{CLASS_LABEL[state.summary.cls]}</span>
                    <span />
                  </div>
                  <div className="summary-row">
                    <span className="summary-label">Passenger</span>
                    <span className="summary-value">
                      {state.summary.passenger.name} · {state.summary.passenger.age} ·{' '}
                      {state.summary.passenger.gender}
                    </span>
                    <button
                      type="button"
                      className="edit-link"
                      onClick={() => onButton('editField', { field: 'name' })}
                    >
                      Edit
                    </button>
                  </div>
                  <div className="summary-row">
                    <span className="summary-label">Mobile</span>
                    <span className="summary-value mono">{state.summary.passenger.mobile}</span>
                    <button
                      type="button"
                      className="edit-link"
                      onClick={() => onButton('editField', { field: 'mobile' })}
                    >
                      Edit
                    </button>
                  </div>
                </div>
                <div className="card">
                  <div className="amount-row" style={{ borderTop: 'none' }}>
                    <span className="muted small">Total fare</span>
                    <span className="amount">₹{state.summary.fare}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  onClick={() => onButton('confirm')}
                  disabled={state.busy}
                >
                  {state.busy ? 'Confirming…' : 'Confirm booking'}
                </button>
                <p className="hint" style={{ margin: 0 }}>
                  <LockIcon width={12} height={12} style={{ verticalAlign: '-2px' }} /> Confirmation
                  needs this button or a clear “confirm” with high confidence.
                </p>
              </>
            ) : (
              <p className="muted">Preparing your summary…</p>
            )}
          </>
        )}

        {state.step === 'PAYMENT' && (
          <>
            <SectionHead
              eyebrow="Step 7 · Payment"
              title="Complete the demo payment"
              aside={<span className="engine-badge">Tap only</span>}
            />
            <div className="pay-card">
              <span className="pay-badge">
                <LockIcon width={13} height={13} /> Demo payment. No real money. No card details.
              </span>
              <div>
                <div className="eyebrow">Amount payable</div>
                <div className="amount">₹{state.summary?.fare ?? 0}</div>
              </div>
              <div>
                <div className="pay-line">
                  <span>Route</span>
                  <strong>
                    {state.summary?.from ?? state.boarding?.name} →{' '}
                    {state.summary?.to ?? state.destination?.name}
                  </strong>
                </div>
                <div className="pay-line">
                  <span>Train</span>
                  <strong>{state.summary?.train ?? 'Selected train'}</strong>
                </div>
                <div className="pay-line">
                  <span>Class</span>
                  <strong>{state.summary ? CLASS_LABEL[state.summary.cls] : ''}</strong>
                </div>
                <div className="pay-line">
                  <span>Passenger</span>
                  <strong>{state.summary?.passenger.name ?? ''}</strong>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={() => onButton('pay')}
                disabled={state.busy}
              >
                {state.busy ? 'Processing…' : 'Pay (demo)'}
              </button>
              <p className="hint" style={{ margin: 0 }}>
                There are no card, UPI or bank fields in this app. Payment cannot be triggered by
                voice.
              </p>
            </div>
          </>
        )}

        {state.step === 'TICKET' && (
          <>
            <SectionHead
              eyebrow="Step 8 · Ticket"
              title="Your demo ticket is ready"
              aside={
                state.ticket ? (
                  <span className="engine-badge">
                    <CheckIcon width={13} height={13} /> PNR {state.ticket.pnr}
                  </span>
                ) : undefined
              }
            />
            {state.ticket ? (
              <>
                <TicketView ticket={state.ticket} />
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-ghost btn-lg"
                    onClick={() => onButton('restart')}
                  >
                    Book another journey
                  </button>
                </div>
                <p className="hint" style={{ margin: 0 }}>
                  This ticket is simulated and not valid for travel. The PDF carries the same
                  watermark.
                </p>
              </>
            ) : (
              <p className="muted">Rendering your ticket…</p>
            )}
          </>
        )}
      </div>

      {state.step !== 'LOGIN' && state.step !== 'TICKET' && (
        <footer className="navbar">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => onButton('previous')}
            disabled={state.step === 'INTENT' || state.step === 'PAYMENT'}
          >
            Previous
          </button>
          <span className="step-text">
            Step {index + 1} of 8
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {nextReason && (
              <span className="nav-reason" title={sayCode(nextReason)}>
                {sayCode(nextReason)}
              </span>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onButton('next')}
              disabled={nextReason !== null || state.busy}
              title={nextReason ? sayCode(nextReason) : 'Continue'}
            >
              Next
            </button>
          </div>
        </footer>
      )}
    </section>
  );
}
