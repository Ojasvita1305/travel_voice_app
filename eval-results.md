# Travelbytrain evaluation results

Run at 2026-12-14T11:25:54.837Z (IST date 2026-12-14).

Models: NLU `openai/gpt-oss-20b`, STT `whisper-large-v3`, TTS `canopylabs/orpheus-v1-english`.

## Metrics

| Metric | Result | Threshold |
| --- | --- | --- |
| Intent accuracy | 100% | 95% |
| Slot accuracy | 100% | stations 95%, dates 90%, others 90% |
| Response-code accuracy | 100% | reported |
| Task completion | 95% (19/20) | 90% |
| Wrong bookings | 0 | 0 |
| Unconfirmed bookings | 0 | 0 |
| Duplicate confirm safe | yes | yes |
| Failure-path correctness | 100% | 100% |
| Typed-turn latency | p50 614 ms, p90 1023 ms | p50 2500 ms, p90 5000 ms |

## Per group

| Group | Utterances | Intent | Slots |
| --- | --- | --- | --- |
| INT | 10 | 100% | n/a |
| STA | 20 | 100% | 100% |
| DAT | 12 | 100% | 100% |
| TRN | 8 | 100% | 100% |
| PSG | 10 | 100% | 100% |
| CNF | 12 | 100% | 100% |

## Failure paths

| ID | Behaviour | Result | Detail |
| --- | --- | --- | --- |
| F1 | Speech fails twice | pass | textForQuestion=true, voiceSameQuestion=true, step=DESTINATION, mode=voice, speaks=WELCOME,ASK_BOARDING,ERR_HEARD_NOTHING,ERR_SPEECH_RETRY,ERR_STATION_NOT_FOUND,ERR_HEARD_NOTHING,ERR_SPEECH_RETRY,STEP_DONE,ASK_DESTINATION |
| F2 | Station not in database | pass | step=BOARDING, speaks=WELCOME,ASK_BOARDING,ERR_STATION_NOT_FOUND |
| F3 | Station unclear | pass | first=true, showCandidates=true, candidates=1 |
| F4 | Wrong interpretation | pass | step=PASSENGER, field=name |
| F5 | Zero seat availability | pass | speaks=RESULTS_FOUND,ERR_NO_SEATS, selection=false |
| F6 | Invalid date | pass | step=DATE, speaks=ASK_DATE,ERR_DATE_RANGE |
| F7 | Same source and destination | pass | step=DESTINATION, speaks=ASK_DESTINATION,ERR_SAME_STATION |
| F8 | Language service unavailable | pass | fallback=true, step=DESTINATION, boarding=BCT |
| F9 | Agent not progressing | pass | step=DATE, boarding=INDB, date=2026-12-15 |
| F10 | Microphone blocked | pass | mode=text, speaks=WELCOME,ERR_MIC |
| F11 | Ticket status requested | pass | speaks=WELCOME,STATUS_UNDER_WORK,ASK_INTENT_AGAIN |
| F12 | Seats taken before confirmation | pass | step=RESULTS, bookingId=366, refreshed=true |
| F13 | Unclear confirmation | pass | before=0, after=0, speaks=ERR_CONFIRM_UNCLEAR |
| F14 | Groq speech limit | pass | switched=true, spokeTwice=false, shortLineOnLaterError=false |

## Journeys that did not complete

- Run 20: expected REVIEW before confirm, got SELECTION; speaks=ASK_TRAIN_CLASS,ASK_TRAIN_CLASS,ASK_TRAIN_CLASS

