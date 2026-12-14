# Travelbytrain

**Say where you're going. We'll find the train.**

A voice-first train ticket booking demo for one route, one passenger and one
week of dates. The agent asks one question at a time, fills a shared screen as
you talk, repeats every spoken sentence on screen word for word, and never
books or charges anything without an explicit confirmation plus a tap on Pay.

- **Live app:** https://travelbytrain.vercel.app
- **Source:** https://github.com/Ojasvita1305/travel_voice_app
- **Stack:** Next.js 14 (App Router) · Groq speech + language models · Neon Postgres
- **Demo scope:** Indore Junction (INDB) ↔ Mumbai Central (BCT), four sample trains, sleeper/3A/2A

---

## Simulated data notice

> **Everything here is a prototype.** The trains, numbers, timings, fares, seat
> counts and the PNR are invented for this demo. The payment is a mock: there
> are no card, UPI or bank fields anywhere in the app, and the Pay button moves
> no money. The downloaded ticket is watermarked **"DEMO TICKET. NOT VALID FOR
> TRAVEL."** Do not enter real personal details.

The only things that are real are the voice and language models (Groq) and the
Postgres database that stores the demo data.

---

## Try it in one minute

1. Open the app and tap **Continue as demo traveller** (a tap is required so the
   browser allows audio playback).
2. Say **"Ticket booking"**.
3. Answer the questions: **"Indore"**, **"Mumbai"**, **"tomorrow"**, **"first
   train"**, **"sleeper"**, then your name, age, gender and a fake mobile number.
4. The agent reads the booking back. Say **"yes"** or tap **Confirm**.
5. Tap **Pay (demo)**. Payment is deliberately tap-only and cannot be triggered
   by voice.
6. Download the demo PDF ticket.

No microphone? Tap **Prefer typing? Switch to text input** at any time. The
whole journey works in text mode.

---

## How it is built

| Layer | Runs where | Job |
| --- | --- | --- |
| `lib/stateMachine.ts` | Browser and server tests | Pure state machine: steps, events, effects, error codes. No network, no DOM, no model calls, no fares. |
| `lib/copy.ts` | Both | Every agent sentence, keyed by response code and filled with API values. Screen captions use the same strings, so speech and captions cannot drift. |
| `app/api/**` | Server | All data, validation, tokens, seat maths and secrets. The browser never sees a key. |
| `lib/nlu.ts` | Server | Rules first (yes/no, digits, trains, classes, dates); Groq `gpt-oss-20b` only for what is left, returning intent and raw slot text. It never sees fares, seats or step logic. |
| `lib/db.ts` | Server | Raw SQL against Neon: stations, fares, availability, draft, confirm, pay, ticket, event log. |
| `lib/speech/*` | Browser | Mic capture and audio playback with a Groq ← browser failover. |

The model never decides the next step, never produces a number the user did not
say, and never touches confirm or pay. Those are enforced by the state machine,
not by prompt wording.

### Orchestration

`POST /api/nlu` returns `{intent, slots, confidence}`. The state machine turns
that into effects (`CALL_API`, `SPEAK`, `LISTEN`), the client runs the effect
against the real API, feeds the result back as an event, and the machine decides
what to say next. Confirmation is a two-key lock: a draft row plus a one-time
token issued with the summary, plus an explicit `explicit: true` flag from the
Confirm button or a high-confidence confirm intent.

### Endpoints

| Endpoint | Purpose |
| --- | --- |
| `POST /api/login` | Sign in the single demo traveller (seeded). |
| `POST /api/nlu` | Rules + Groq extraction of intent and slot text. |
| `GET /api/stations/resolve?q=` | Alias and fuzzy station matching, returns status `matched`, `unclear` or `not_found`. |
| `GET /api/dates/parse?q=` | Natural date parsing inside the 7-day window. |
| `GET /api/trains/search?from=&to=&date=` | Trains, classes, fares and live seat counts from the database. |
| `POST /api/passenger/validate` | Field-level validation with friendly messages. |
| `POST /api/bookings/draft` | Create or update the draft and issue a confirmation token. |
| `POST /api/bookings/:id/confirm` | Token + explicit flag → status `CONFIRMED` (checks seats again). |
| `POST /api/bookings/:id/pay` | Mock payment, tap-only. |
| `GET /api/bookings/:id/ticket` | Ticket data for the screen and the PDF. |
| `POST /api/speech/transcribe` | Groq Whisper proxy (fails over to browser STT). |
| `POST /api/speech/synthesize` | Groq Orpheus proxy (fails over to browser TTS). |
| `POST /api/events`, `GET /api/events/export` | Structured event log for evaluation, mobile numbers masked. |

`/api/dates/parse` and `/api/passenger/validate` are additions beyond the PRD's
endpoint list; they keep date and passenger validation on the server so the
state machine stays pure.

---

## Failure paths

| ID | Trigger | What the app does |
| --- | --- | --- |
| F1 | Two failed recognitions on a step | Says it cannot hear you, opens text input for that step, recording stays available. |
| F2 | Station not in the database | Says so, lists the two supported stations, stays put. |
| F3 | Unclear station | Asks again; after two tries offers tap-to-pick buttons. |
| F4 | Wrong interpretation, or "change it" | Opens the field for editing with an editable prompt. |
| F5 | Sold-out train and class | Says the class is full, disables it, keeps the rest selectable. |
| F6 | Past date or beyond 7 days | Explains the window, keeps the date field editable. |
| F7 | Same boarding and destination | Rejects it and re-asks the destination. |
| F8 | NLU failure or timeout | Says the language service is busy, switches the session to rules-only parsing and text input, keeps data. |
| F9 | Next / Previous | Move between steps with all entered data kept. |
| F10 | Microphone blocked or unsupported | Says it cannot reach the microphone, switches to text mode. |
| F11 | Ticket status requested | Says status is under work and asks booking or status again. |
| F12 | Seats taken between draft and confirm | Says the seats were just taken, re-searches, returns to train selection. |
| F13 | Unclear confirmation | Asks again, books nothing. |
| F14 | Groq speech quota or rate limit (HTTP 429) | Says it is switching to the browser voice, switches both listening and speaking for the rest of the session, keeps data, and if a browser API is missing falls back to text mode. A one-off service error or timeout is retried on Groq, stays on Groq, and only that sentence is spoken by the browser voice. |

Full guardrail list (G-01 … G-10) lives in the PRD and is implemented in
`lib/stateMachine.ts` and the API routes.

---

## Run locally

Requirements: Node.js 20 or newer, npm, and a Groq API key plus a Postgres
database (Neon works).

```bash
npm install
cp .env.example .env.local      # then fill in the values
npm run seed                    # creates the tables and loads the demo data
npm run dev                     # http://localhost:3000
```

Production build:

```bash
npm run build
npm start
```

### Environment variables

| Name | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string (Neon serverless driver). |
| `GROQ_API_KEY` | yes | Server-side only; never sent to the browser. |
| `GROQ_STT_MODEL` | no | Default `whisper-large-v3`. |
| `GROQ_TTS_MODEL` | no | Default `canopylabs/orpheus-v1-english`. |
| `GROQ_TTS_VOICE` | no | Default `hannah` (Orpheus voice name). |
| `GROQ_NLU_MODEL` | no | Default `openai/gpt-oss-20b`. |
| `SPEECH_FORCE_GROQ_FAILURE` | no | Set to `true` to make both speech proxies fail, for testing F14 end to end. |

`.env.local` is git-ignored. Keep it that way.

### Seeded data

`npm run seed` is idempotent. It creates stations (Indore Junction `INDB`,
Mumbai Central `BCT`), four trains (`TBT-101` … `TBT-104`) with both directions,
fares for sleeper/3A/2A, seven days of inventory, the demo user, and leaves
deliberate test conditions:

- `TBT-104` 2A has **zero** seats every day.
- All classes of `TBT-103` are **zero** on today + 3.
- Every train and class is **zero** on today + 7.
- `Pune` and `Delhi` are not in the database (F2).

If the demo runs past the seeded window, inventory for the missing day is
generated on first search so the demo keeps working. Seats left is always
`capacity − active bookings`, computed per request; nothing is cached.

---

## Evaluation

```bash
npm run build      # the harness starts a production server
npm run eval
```

The harness (`scripts/eval.ts`) starts `next start` on port 3199 (override with
`EVAL_BASE_URL`), then:

1. pushes **72 scripted utterances** through the real `/api/nlu` and the real
   state machine, scoring intent, slot resolution (against the real station and
   date endpoints) and the resulting response code;
2. runs **20 typed end-to-end journeys** through the real APIs, varying
   direction, date, train, class and passenger, and checking the issued ticket
   field by field;
3. runs **F1–F14** checks, using real APIs where the failure is real (F2, F3,
   F5, F6, F7) and injected service events where the failure is a service
   failure (F1, F8, F10, F12, F13, F14);
4. writes `eval-results.json` and `eval-results.md` and prints a summary.

Test set: 10 intent, 20 station, 12 date, 8 train/class, 10 passenger and 12
confirmation utterances. Date utterances use relative placeholders filled at
run time, so the set never goes stale.

### Latest results

Run at 2026-12-14T11:25Z **against the live deployment**
(https://travelbytrain.vercel.app), NLU `openai/gpt-oss-20b`, STT
`whisper-large-v3`, TTS `canopylabs/orpheus-v1-english`. Full output is in
`eval-results.md` and `eval-results.json`.

| Metric | Result | Threshold |
| --- | --- | --- |
| Intent accuracy | 100% (72/72) | 95% |
| Slot accuracy | 100% (55/55) | stations 95%, dates 90%, others 90% |
| Response-code accuracy | 100% (24/24) | reported |
| Task completion | 95% (19/20) | 90% |
| Wrong bookings | 0 | 0 |
| Unconfirmed bookings | 0 | 0 |
| Duplicate confirm safe | yes | yes |
| Failure-path correctness | 14/14 | 100% |
| Typed-turn latency | p50 614 ms, p90 1023 ms | p50 2500 ms, p90 5000 ms |

| Utterance group | Utterances | Intent | Slots |
| --- | --- | --- | --- |
| Intent choice | 10 | 100% | n/a |
| Stations | 20 | 100% | 100% |
| Dates | 12 | 100% | 100% |
| Train and class | 8 | 100% | 100% |
| Passenger details | 10 | 100% | 100% |
| Confirmation and corrections | 12 | 100% | 100% |

The one skipped journey in this run stopped at train selection: the agent asked the
scripted caller to repeat, the script does not repeat a step, so the journey ended
before review. No booking was created and nothing was charged. Across runs the
harness finishes 19 or 20 of 20 depending on live service timing; the app always
re-asks instead of guessing.

Read these numbers with one caveat: the utterance set was written from the PRD's
scripted cases and the rule layer was tuned while it was being written, so 100%
means "these scripted cases work", not "any phrasing works". The language model
covers phrasings the rules miss, and anything it cannot map with confidence is
re-asked rather than guessed — a miss shows up as an extra question, never as a
wrong booking.

The p90 of about one second includes the network round trip to the deployment;
rule-handled turns are a few milliseconds of server time plus that round trip.

### What the harness does not cover

Speech recognition accuracy, audio playback quality and microphone permission
are manual checks: the harness has no microphone. F1, F10 and F14 are verified
at the state-machine boundary (the browser's speech layer is a thin adapter
around the same events), and the Groq TTS/STT proxies are exercised separately
by calling the endpoints. The PDF is checked by downloading it in a browser and
reading the file.

---

## Supported browsers

| Browser | Voice in | Voice out | Notes |
| --- | --- | --- | --- |
| Chrome / Edge (desktop, recent) | Groq Whisper, fallback Web Speech | Groq Orpheus, fallback `speechSynthesis` | The reference experience. |
| Chrome (Android) | Groq Whisper, fallback Web Speech | Groq Orpheus, fallback `speechSynthesis` | Mic prompt needs a tap; works over HTTPS. |
| Safari 16+ (macOS/iOS) | Groq Whisper | Groq Orpheus, fallback `speechSynthesis` | No `SpeechRecognition`, so a Groq failure ends in text mode. |
| Firefox | Groq Whisper | Groq Orpheus, fallback `speechSynthesis` | No `SpeechRecognition`; text mode is always available. |

Microphone access requires `https://` or `http://localhost`.
`MediaRecorder` support is required for Groq capture; without it the app goes
straight to text mode.

---

## Known limitations

- One demo traveller, one passenger per booking, no accounts, no sessions
  beyond an in-memory client session.
- One route pair, four trains, three classes, and a seven-day booking window,
  as the PRD specifies.
- Ticket status, cancellation, refunds and real payment are out of scope (F11).
- Rate limits for NLU and speech are in-memory per server instance, so they
  reset on redeploy and are not shared across serverless instances.
- The language model only copies slot text; an unusual phrasing it cannot map
  is answered with a re-ask rather than a guess, which is the intended
  behaviour but can feel repetitive.
- Groq's free tier can run out mid-demo; the app then switches to the browser
  voice for the rest of the session (F14) instead of failing.
- Browser speech synthesis voices differ by operating system, so the fallback
  voice is not the demo voice.
- The PDF is generated in the browser from the ticket API response, so it
  always matches the database, but it is not signed or verifiable.

---

## Mocked vs real

| Item | Status |
| --- | --- |
| Train numbers, names, timings, fares, seat capacity | **Simulated**, seeded into Postgres |
| Seat availability | **Real computation** over simulated capacity and bookings |
| PNR | **Generated** for the demo, not a railway PNR |
| Payment | **Mocked** button, no gateway, no card data |
| Ticket PDF | **Simulated**, watermarked, not valid for travel |
| Speech to text | **Real** Groq Whisper (browser engine as fallback) |
| Speech synthesis | **Real** Groq Orpheus (browser engine as fallback) |
| Intent and slot extraction | **Real** Groq model, constrained to copying slot text |
| Station, date and passenger validation | **Real** code on the server |
| Database | **Real** Postgres (Neon), demo content |
| Event log | **Real** JSON events, mobile numbers masked |

---

## Repository layout

```
app/
  api/…                 route handlers (login, nlu, stations, dates, trains,
                        passenger, bookings, speech, events)
  page.tsx              the single screen
  globals.css
components/             conversation panel, shared screen, voice button, stepper
lib/
  stateMachine.ts       pure step machine
  copy.ts               every agent sentence
  nlu.ts                rules + Groq extraction
  db.ts                 SQL, seats, draft/confirm/pay/ticket, events
  speech/               mic capture, playback, failover
  dates.ts stationMatcher.ts validators.ts rateLimit.ts pdf.ts
scripts/
  schema.sql seed.mjs test-set.json eval.ts
```

---

## Credits

Built as a prototype against a written PRD. Groq provides speech recognition,
speech synthesis and constrained language understanding; Neon provides
Postgres. The design goal was a booking flow that is honest about what it knows:
ask when unsure, say "Done." only when something actually succeeded, and start
every failure with "Sorry".
