/**
 * The single copy file. Every sentence the agent says lives here, keyed by a
 * response code. Values are filled in from API responses, never typed into
 * sentences by hand. `Done.` is used on success and every failure starts with
 * `Sorry`, per the PRD.
 */

export const COPY = {
  WELCOME:
    'Hi, welcome to Travelbytrain. What may I help you with: ticket booking or ticket status?',
  ASK_INTENT_AGAIN: 'Sorry, I did not get that. Please say ticket booking or ticket status.',
  ASK_INTENT_BUTTONS: 'You can also tap ticket booking or ticket status on the screen.',
  STATUS_UNDER_WORK: 'Sorry, that functionality is under work.',
  ASK_BOARDING: 'Please share your boarding station.',
  ASK_DESTINATION: 'What is your destination station?',
  STEP_DONE: 'Done.',
  ASK_DATE: 'On which date do you want to travel?',
  DATE_CONFIRMED: 'Done. {date}.',
  RESULTS_FOUND:
    'Done. I found {count} trains on {date}. They are on your screen. Would you like me to read them out?',
  RESULTS_READOUT: '{readout}',
  ASK_TRAIN_CLASS: 'Which train and class would you like?',
  ASK_CLASS: 'Which class would you like: sleeper, 3A or 2A?',
  TRAIN_SELECTED: 'Done. {train} in {class}.',
  ASK_PASSENGER_NAME: 'What is the passenger name?',
  ASK_PASSENGER_AGE: 'How old is the passenger?',
  ASK_PASSENGER_GENDER: 'What is the passenger gender: male, female or other?',
  ASK_PASSENGER_MOBILE: 'What is the passenger 10 digit mobile number?',
  MOBILE_READBACK: 'I heard {digits}. Please check it on the screen.',
  REVIEW_SUMMARY:
    'Please check your booking. {from} to {to} on {date}, train {train}, {class}, fare {fare} rupees, passenger {name}, age {age}, mobile {digits}. Say confirm, or tap the Confirm button.',
  ASK_CONFIRM: 'Please say confirm, or tap the Confirm button.',
  PAYMENT_PROMPT: 'Please complete the payment.',
  PAY_TAP_ONLY: 'Payment is by tap only. Please tap Pay on the screen.',
  TICKET_READY: 'Done. Your ticket is ready to download.',

  ERR_HEARD_NOTHING: 'Sorry, I did not catch that. Please say it again.',
  ERR_SPEECH_RETRY: 'Sorry, I am having trouble hearing you. Please type your answer.',
  ERR_STATION_NOT_FOUND: "Sorry, we don't have that station's details currently.",
  ERR_STATION_UNCLEAR:
    'Sorry, I could not tell which station you meant. Please say the station name again.',
  ERR_CHANGE_WHAT: 'Sorry about that. What should I change it to?',
  ERR_NO_SEATS: 'Sorry, {train} has no seats in {class} on that date.',
  ERR_NO_SEATS_ANY: 'Sorry, no seats are available on that date. Please try another date.',
  ERR_DATE_RANGE: 'Sorry, I can only book from today up to 7 days ahead.',
  ERR_DATE_UNPARSED:
    "Sorry, I could not understand that date. Please say it again, for example tomorrow, or a date within the next seven days.",
  ERR_SAME_STATION: 'Sorry, the boarding and destination stations can not be the same.',
  ERR_LANGUAGE_BUSY: 'Sorry, the language service is busy. Please type your answer.',
  ERR_MIC: "Sorry, I can't access the microphone. You can type your answers instead.",
  ERR_SEATS_TAKEN: 'Sorry, those seats were just taken. Here are the latest seats.',
  ERR_CONFIRM_UNCLEAR:
    'Sorry, I did not catch that. Please say confirm, or tap the Confirm button.',
  ERR_SPEECH_FAILOVER:
    "Sorry, the main voice service is at its limit. I'm switching to your browser's voice. Please say your last answer again.",
  ERR_SPEECH_FAILOVER_SHORT:
    "Sorry, the main voice service is at its limit. I'm switching to your browser's voice.",
  ERR_TRAIN_AMBIGUOUS:
    'Sorry, I could not tell which train you meant. Please say the time or the number.',
  ERR_TRAIN_NOT_FOUND:
    'Sorry, I could not find that train. Please say the time, the number, or tap a train.',
  ERR_INVALID_NAME: 'Sorry, the name must be 2 to 50 letters, spaces or full stops.',
  ERR_INVALID_AGE: 'Sorry, the age must be a whole number from 1 to 120.',
  ERR_INVALID_GENDER: 'Sorry, the gender must be male, female or other.',
  ERR_INVALID_MOBILE: 'Sorry, the mobile number must be 10 digits and start with 6, 7, 8 or 9.',
  ERR_HOLD_EXPIRED: 'Sorry, your payment hold expired. Please confirm again.',
  ERR_GENERIC: 'Sorry, something went wrong. Please try again.',
  ASK_REPEAT: 'Please say that again.',
} as const;

export type ResponseCode = keyof typeof COPY;

/**
 * Fill a copy sentence with values from an API response. Unknown placeholders
 * are left alone so a missing value is visible in review instead of silently
 * dropping data.
 */
export function sayCode(code: ResponseCode, values?: Record<string, string | number>): string {
  const template: string = COPY[code] ?? COPY.ERR_GENERIC;
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, key) => {
    const value = values[key];
    return value === undefined || value === null ? match : String(value);
  });
}
