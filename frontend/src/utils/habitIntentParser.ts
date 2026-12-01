import type { HabitScheduleDay, HabitTargetOp } from '../types.ts';

export interface ParsedHabitIntent {
  habitName: string;
  targetValue: number;
  targetUnit: string;
  targetMetric: string | null;
  targetOp: HabitTargetOp | null;
  trackingMode: 'biometric' | 'checkin';
  reminderTime: string;
  detectedTimes: string[];
  frequencyPerWeek: number;
  scheduleDays: HabitScheduleDay[];
  monitoredMetrics: string[];
  detectedFields: {
    habitName: boolean;
    target: boolean;
    reminderTime: boolean;
    schedule: boolean;
    biometric: boolean;
  };
  inferredDefaults: {
    target: boolean;
    reminderTime: boolean;
    schedule: boolean;
  };
}

const ALL_WEEKDAYS: HabitScheduleDay[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const FREQUENCY_SPREADS: Record<number, HabitScheduleDay[]> = {
  1: ['mon'],
  2: ['tue', 'fri'],
  3: ['mon', 'wed', 'fri'],
  4: ['mon', 'tue', 'thu', 'sat'],
  5: ['mon', 'tue', 'wed', 'thu', 'fri'],
  6: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
  7: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
};

const HOLISTIC_RECOVERY_METRICS = ['sleep_min', 'resting_hr_bpm', 'hrv_ms'];

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  once: 1,
  twice: 2,
  thrice: 3,
};

const DAY_ALIASES: Record<string, HabitScheduleDay> = {
  mon: 'mon',
  monday: 'mon',
  mondays: 'mon',
  tue: 'tue',
  tues: 'tue',
  tuesday: 'tue',
  tuesdays: 'tue',
  wed: 'wed',
  wednesday: 'wed',
  wednesdays: 'wed',
  thu: 'thu',
  thur: 'thu',
  thurs: 'thu',
  thursday: 'thu',
  thursdays: 'thu',
  fri: 'fri',
  friday: 'fri',
  fridays: 'fri',
  sat: 'sat',
  saturday: 'sat',
  saturdays: 'sat',
  sun: 'sun',
  sunday: 'sun',
  sundays: 'sun',
};

const UNIT_ALIASES: Record<string, { unit: string; factor?: number }> = {
  m: { unit: 'minutes' },
  min: { unit: 'minutes' },
  mins: { unit: 'minutes' },
  minute: { unit: 'minutes' },
  minutes: { unit: 'minutes' },
  h: { unit: 'hours' },
  hr: { unit: 'hours' },
  hrs: { unit: 'hours' },
  hour: { unit: 'hours' },
  hours: { unit: 'hours' },
  step: { unit: 'steps' },
  steps: { unit: 'steps' },
  ml: { unit: 'ml' },
  milliliter: { unit: 'ml' },
  milliliters: { unit: 'ml' },
  millilitre: { unit: 'ml' },
  millilitres: { unit: 'ml' },
  l: { unit: 'ml', factor: 1000 },
  liter: { unit: 'ml', factor: 1000 },
  liters: { unit: 'ml', factor: 1000 },
  litre: { unit: 'ml', factor: 1000 },
  litres: { unit: 'ml', factor: 1000 },
  km: { unit: 'km' },
  kilometer: { unit: 'km' },
  kilometers: { unit: 'km' },
  kilometre: { unit: 'km' },
  kilometres: { unit: 'km' },
  mi: { unit: 'miles' },
  mile: { unit: 'miles' },
  miles: { unit: 'miles' },
  kcal: { unit: 'kcal' },
  cal: { unit: 'kcal' },
  calorie: { unit: 'kcal' },
  calories: { unit: 'kcal' },
  page: { unit: 'pages' },
  pages: { unit: 'pages' },
  chapter: { unit: 'chapters' },
  chapters: { unit: 'chapters' },
  rep: { unit: 'reps' },
  reps: { unit: 'reps' },
  pushup: { unit: 'reps' },
  pushups: { unit: 'reps' },
  squat: { unit: 'reps' },
  squats: { unit: 'reps' },
  pullup: { unit: 'reps' },
  pullups: { unit: 'reps' },
  situp: { unit: 'reps' },
  situps: { unit: 'reps' },
  burpee: { unit: 'reps' },
  burpees: { unit: 'reps' },
  crunch: { unit: 'reps' },
  crunches: { unit: 'reps' },
  set: { unit: 'sets' },
  sets: { unit: 'sets' },
  glass: { unit: 'cups' },
  glasses: { unit: 'cups' },
  cup: { unit: 'cups' },
  cups: { unit: 'cups' },
  pill: { unit: 'doses' },
  pills: { unit: 'doses' },
  tablet: { unit: 'doses' },
  tablets: { unit: 'doses' },
  capsule: { unit: 'doses' },
  capsules: { unit: 'doses' },
  dose: { unit: 'doses' },
  doses: { unit: 'doses' },
  drop: { unit: 'drops' },
  drops: { unit: 'drops' },
  session: { unit: 'sessions' },
  sessions: { unit: 'sessions' },
  time: { unit: 'times' },
  times: { unit: 'times' },
  pomodoro: { unit: 'pomodoros' },
  pomodoros: { unit: 'pomodoros' },
  word: { unit: 'words' },
  words: { unit: 'words' },
  problem: { unit: 'problems' },
  problems: { unit: 'problems' },
  lesson: { unit: 'lessons' },
  lessons: { unit: 'lessons' },
};

const SINGULAR_UNIT_LABELS: Record<string, string> = {
  minutes: 'minute',
  hours: 'hour',
  steps: 'step',
  pages: 'page',
  chapters: 'chapter',
  reps: 'rep',
  sets: 'set',
  cups: 'cup',
  doses: 'dose',
  drops: 'drop',
  sessions: 'session',
  times: 'time',
  miles: 'mile',
  pomodoros: 'pomodoro',
  words: 'word',
  problems: 'problem',
  lessons: 'lesson',
};

const NON_UNIT_WORDS = new Set([
  'a',
  'an',
  'am',
  'pm',
  'at',
  'by',
  'after',
  'before',
  'around',
  'on',
  'in',
  'to',
  'of',
  'for',
  'with',
  'and',
  'or',
  'per',
  'every',
  'each',
  'day',
  'days',
  'week',
  'weeks',
  'wk',
  'x',
  'o',
  'oclock',
  'morning',
  'afternoon',
  'evening',
  'night',
]);

const SPORTS_ACTIVITY_RE =
  /\b(cricket|football|soccer|basketball|badminton|tennis|volleyball|table\s+tennis|pickleball|hiking|boxing|martial\s+arts|cycling|swimming|pilates)\b/i;

const DURATION_SHORT_RE =
  /\b(meditat(?:e|ing|ion)|stretch(?:ing)?|yoga|journal(?:ing)?|read(?:ing)?|practic(?:e|ing|e)|practise|breathwork|mindfulness|guitar|piano|violin|sketch(?:ing)?|draw(?:ing)?)\b/i;

const DURATION_MEDIUM_RE =
  /\b(walk(?:ing)?|run(?:ning)?|jog(?:ging)?|cycl(?:e|ing)|bik(?:e|ing)|swim(?:ming)?|gym|work\s*out|workout|exercis(?:e|ing)|cardio|study(?:ing)?|cod(?:e|ing)|program(?:ming)?|learn(?:ing)?|writ(?:e|ing)|cricket|football|soccer|basketball|badminton|tennis|volleyball|table\s+tennis|pickleball|hiking|boxing|martial\s+arts|pilates)\b/i;

const NEGATIVE_RULE_RE =
  /^(?:(?:i\s+(?:want|need|would\s+like)\s+to|i\s+wanna|i['’]d\s+like\s+to|remind\s+me\s+to|help\s+me(?:\s+to)?|try\s+to|start|begin|habit:\s*)\s+)*(?:stop|no|avoid|quit|limit|cut\s+off|cut\s+out|skip|stay\s+off)\b/i;

const REMINDER_CUE_BEFORE_RE =
  /(?:remind(?:\s+me)?|reminder|nudge(?:\s+me)?|notify(?:\s+me)?|alert(?:\s+me)?)\s+(?:at\s+|around\s+|by\s+)?$/i;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function normalizeStrictHHMM(raw: string | undefined | null, fallback = '18:00'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return fallback;
  }
  return `${pad2(h)}:${pad2(min)}`;
}

export function formatTime12h(hhmm: string): string {
  const strict = normalizeStrictHHMM(hhmm, '');
  if (!strict) return hhmm;
  const [hStr, mStr] = strict.split(':');
  const h = Number(hStr);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${mStr} ${suffix}`;
}

export function formatTargetWithUnit(value: number | string, unit: string): string {
  const num = Number(value);
  const cleanUnit = unit.trim() || 'sessions';
  if (num === 1) {
    const singular = SINGULAR_UNIT_LABELS[cleanUnit.toLowerCase()];
    if (singular) return `1 ${singular}`;
    if (cleanUnit.length > 3 && cleanUnit.endsWith('s') && !['steps', 'ml', 'km', 'kcal'].includes(cleanUnit)) {
      return `1 ${cleanUnit.slice(0, -1)}`;
    }
  }
  return `${Number.isFinite(num) ? num : value || 1} ${cleanUnit}`;
}

function to24hFrom12h(hour12: number, minute: number, meridiem: 'am' | 'pm'): string | null {
  if (hour12 < 1 || hour12 > 12 || minute < 0 || minute > 59) return null;
  const h24 = meridiem === 'pm' ? (hour12 === 12 ? 12 : hour12 + 12) : hour12 === 12 ? 0 : hour12;
  return `${pad2(h24)}:${pad2(minute)}`;
}

function minutesBetween(startHHMM: string, endHHMM: string): number {
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  let diff = eh * 60 + em - (sh * 60 + sm);
  if (diff <= 0) diff += 12 * 60;
  if (diff <= 0 || diff > 12 * 60) return 0;
  return diff;
}

interface TimeToken {
  startIdx: number;
  endIdx: number;
  hhmm: string;
  isReminderCue: boolean;
  isRange: boolean;
  rangeDurationMinutes?: number;
}

function overlaps(intervals: Array<[number, number]>, start: number, end: number): boolean {
  return intervals.some(([a, b]) => start < b && end > a);
}

function extractReminderTime(text: string): {
  value: string;
  detected: boolean;
  detectedTimes: string[];
  rangeDurationMinutes: number | null;
} {
  const tokens: TimeToken[] = [];
  const used: Array<[number, number]> = [];

  const hasCueBefore = (idx: number) => REMINDER_CUE_BEFORE_RE.test(text.slice(Math.max(0, idx - 32), idx));

  // 1. Time ranges ("from 4 pm to 5 pm", "4pm - 5pm", "from 6 am to 6:45 am", "4 to 5:30 pm")
  const rangeRe =
    /\b(?:from\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\s*(?:-|–|to|until|till)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = rangeRe.exec(text)) !== null) {
    const sH = Number(m[1]);
    const sM = m[2] ? Number(m[2]) : 0;
    const sMerRaw = m[3]?.toLowerCase();
    const eH = Number(m[4]);
    const eM = m[5] ? Number(m[5]) : 0;
    const eMer: 'am' | 'pm' = m[6].toLowerCase().startsWith('p') ? 'pm' : 'am';

    let sMer: 'am' | 'pm';
    if (sMerRaw) {
      sMer = sMerRaw.startsWith('p') ? 'pm' : 'am';
    } else if (eMer === 'pm' && sH > eH && eH < 12) {
      sMer = 'am';
    } else {
      sMer = eMer;
    }

    const startHHMM = to24hFrom12h(sH, sM, sMer);
    const endHHMM = to24hFrom12h(eH, eM, eMer);
    if (startHHMM && endHHMM) {
      const start = m.index;
      const end = m.index + m[0].length;
      const dur = minutesBetween(startHHMM, endHHMM);
      used.push([start, end]);
      tokens.push({
        startIdx: start,
        endIdx: end,
        hhmm: startHHMM,
        isReminderCue: hasCueBefore(start),
        isRange: true,
        rangeDurationMinutes: dur > 0 ? dur : undefined,
      });
    }
  }

  // 2. 12-hour clock tokens ("4pm", "4:00 pm", "10:30pm", "4.30 pm")
  const ampmRe = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/gi;
  while ((m = ampmRe.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (overlaps(used, start, end)) continue;
    const h = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    const mer: 'am' | 'pm' = m[3].toLowerCase().startsWith('p') ? 'pm' : 'am';
    const hhmm = to24hFrom12h(h, min, mer);
    if (hhmm) {
      used.push([start, end]);
      tokens.push({
        startIdx: start,
        endIdx: end,
        hhmm,
        isReminderCue: hasCueBefore(start),
        isRange: false,
      });
    }
  }

  // 3. o'clock / daypart-qualified clock times ("7 o'clock", "7 in the morning", "7 in the evening", "7 at night")
  const daypartClockRe =
    /\b(\d{1,2})\s*(?:o['’]?clock(?:\s+(?:in\s+the\s+(morning|afternoon|evening)|at\s+night))?|in\s+the\s+(morning|afternoon|evening)|at\s+night)\b/gi;
  while ((m = daypartClockRe.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (overlaps(used, start, end)) continue;
    const h = Number(m[1]);
    const qualifier = (m[2] || m[3] || '').toLowerCase();
    const isAtNight = /\bat\s+night\b/i.test(m[0]);
    if (h >= 1 && h <= 12) {
      let h24 = h;
      if (qualifier === 'evening' || isAtNight) {
        h24 = h === 12 ? 0 : h + 12;
      } else if (qualifier === 'afternoon') {
        h24 = h === 12 ? 12 : h < 12 ? h + 12 : h;
      } else if (qualifier === 'morning') {
        h24 = h === 12 ? 0 : h;
      } else {
        // Bare "7 o'clock" -> 07:00 (and small numbers 1..5 -> morning unless 12 -> 12:00)
        h24 = h === 12 ? 12 : h;
      }
      const hhmm = `${pad2(h24)}:00`;
      used.push([start, end]);
      tokens.push({
        startIdx: start,
        endIdx: end,
        hhmm,
        isReminderCue: hasCueBefore(start),
        isRange: false,
      });
    }
  }

  // 4. 24-hour colon notation ("16:00", "07:30")
  const h24Re = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;
  while ((m = h24Re.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (overlaps(used, start, end)) continue;
    const hhmm = `${pad2(Number(m[1]))}:${m[2]}`;
    used.push([start, end]);
    tokens.push({
      startIdx: start,
      endIdx: end,
      hhmm,
      isReminderCue: hasCueBefore(start),
      isRange: false,
    });
  }

  // 5. Named noon / midnight
  const namedClockRe = /\b(noon|midnight)\b/gi;
  while ((m = namedClockRe.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (overlaps(used, start, end)) continue;
    const hhmm = m[1].toLowerCase() === 'midnight' ? '23:30' : '12:00';
    used.push([start, end]);
    tokens.push({
      startIdx: start,
      endIdx: end,
      hhmm,
      isReminderCue: hasCueBefore(start),
      isRange: false,
    });
  }

  if (tokens.length > 0) {
    tokens.sort((a, b) => a.startIdx - b.startIdx);
    const detectedTimes: string[] = [];
    for (const tok of tokens) {
      if (!detectedTimes.includes(tok.hhmm)) detectedTimes.push(tok.hhmm);
    }

    const explicitReminderTokens = tokens.filter((t) => t.isReminderCue);
    const rangeToken = tokens.find((t) => t.isRange);

    let chosenHHMM: string;
    if (explicitReminderTokens.length > 0) {
      chosenHHMM = explicitReminderTokens[explicitReminderTokens.length - 1].hhmm;
    } else if (rangeToken && detectedTimes.length === 1) {
      chosenHHMM = rangeToken.hhmm;
    } else {
      // If multiple standalone times ("at 4 pm ... at 7 pm"), prefer the latest explicit clock time
      chosenHHMM = detectedTimes[detectedTimes.length - 1];
    }

    return {
      value: normalizeStrictHHMM(chosenHHMM),
      detected: true,
      detectedTimes,
      rangeDurationMinutes: rangeToken?.rangeDurationMinutes ?? null,
    };
  }

  // Natural daypart / routine cues when no explicit clock time was mentioned
  const cueMap: Array<[RegExp, string]> = [
    [/\b(?:wake\s*up|waking\s*up)\b/i, '07:00'],
    [/\bbreakfast\b/i, '08:30'],
    [/\bmornings?\b/i, '07:30'],
    [/\b(?:lunch(?:time)?|midday)\b/i, '13:00'],
    [/\bafternoons?\b/i, '15:00'],
    [/\b(?:after\s+work|evenings?)\b/i, '18:00'],
    [/\bdinner\b/i, '20:00'],
    [/\b(?:before\s+bed|bedtime|before\s+sleep|nightly|night)\b/i, '22:00'],
  ];
  for (const [pattern, hhmm] of cueMap) {
    if (pattern.test(text)) {
      return { value: hhmm, detected: true, detectedTimes: [], rangeDurationMinutes: null };
    }
  }

  return { value: '18:00', detected: false, detectedTimes: [], rangeDurationMinutes: null };
}

function parseWordOrDigitCount(token: string): number | null {
  const clean = token.trim().toLowerCase();
  if (/^\d+$/.test(clean)) return Number(clean);
  return NUMBER_WORDS[clean] ?? null;
}

function extractSchedule(text: string): {
  scheduleDays: HabitScheduleDay[];
  frequencyPerWeek: number;
  detected: boolean;
} {
  const chosen = new Set<HabitScheduleDay>();

  // Ranges like "mon-fri" or "mon to thu"
  const dayTokenSource =
    '(?:mon(?:day)?s?|tue(?:sday)?s?|tues|wed(?:nesday)?s?|thu(?:rsday)?s?|thurs|thur|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)';
  const rangeRegex = new RegExp(`\\b(${dayTokenSource})\\s*(?:-|to|through)\\s*(${dayTokenSource})\\b`, 'gi');
  let rangeMatch: RegExpExecArray | null;
  while ((rangeMatch = rangeRegex.exec(text)) !== null) {
    const startDay = DAY_ALIASES[rangeMatch[1].toLowerCase()];
    const endDay = DAY_ALIASES[rangeMatch[2].toLowerCase()];
    if (startDay && endDay) {
      const sIdx = ALL_WEEKDAYS.indexOf(startDay);
      const eIdx = ALL_WEEKDAYS.indexOf(endDay);
      if (sIdx <= eIdx) {
        for (let i = sIdx; i <= eIdx; i++) chosen.add(ALL_WEEKDAYS[i]);
      } else {
        for (let i = sIdx; i < ALL_WEEKDAYS.length; i++) chosen.add(ALL_WEEKDAYS[i]);
        for (let i = 0; i <= eIdx; i++) chosen.add(ALL_WEEKDAYS[i]);
      }
    }
  }

  // Individual weekday tokens ("mon wed fri", "on Tuesday and Thursday")
  const singleDayRegex = new RegExp(`\\b(${dayTokenSource})\\b`, 'gi');
  let singleMatch: RegExpExecArray | null;
  while ((singleMatch = singleDayRegex.exec(text)) !== null) {
    const d = DAY_ALIASES[singleMatch[1].toLowerCase()];
    if (d) chosen.add(d);
  }

  if (chosen.size > 0) {
    const ordered = ALL_WEEKDAYS.filter((d) => chosen.has(d));
    return { scheduleDays: ordered, frequencyPerWeek: ordered.length, detected: true };
  }

  // Expanded 7-day cadence phrases ("whole week", "entire week", "full week", "every single day", "all 7 days")
  if (
    /\b(?:every\s+single\s+day|every\s+(?:day|morning|afternoon|evening|night|breakfast|lunch|dinner)|everyday|daily|(?:the\s+)?(?:whole|entire|full|all)\s+week|all\s+(?:7|seven)\s+days)\b/i.test(
      text,
    )
  ) {
    return { scheduleDays: [...FREQUENCY_SPREADS[7]], frequencyPerWeek: 7, detected: true };
  }
  if (/\b(?:weekdays?|workdays?)\b/i.test(text)) {
    return { scheduleDays: [...FREQUENCY_SPREADS[5]], frequencyPerWeek: 5, detected: true };
  }
  if (/\bweekends?\b/i.test(text)) {
    return { scheduleDays: ['sat', 'sun'], frequencyPerWeek: 2, detected: true };
  }
  if (/\b(?:every\s+other\s+day|alternate\s+days?)\b/i.test(text)) {
    return { scheduleDays: ['mon', 'wed', 'fri', 'sun'], frequencyPerWeek: 4, detected: true };
  }
  if (/\bonce\s+(?:a|per)\s+week\b/i.test(text)) {
    return { scheduleDays: [...FREQUENCY_SPREADS[1]], frequencyPerWeek: 1, detected: true };
  }
  if (/\btwice\s+(?:a|per)\s+week\b/i.test(text)) {
    return { scheduleDays: [...FREQUENCY_SPREADS[2]], frequencyPerWeek: 2, detected: true };
  }

  const freqMatch =
    /\b([1-7]|one|two|three|four|five|six|seven)\s*(?:days?\s*(?:a|per|\/)\s*w(?:ee)?k|times?\s*(?:a|per|\/)\s*w(?:ee)?k|x\s*(?:a|per|\/)\s*w(?:ee)?k)\b/i.exec(
      text,
    );
  if (freqMatch) {
    const parsedCount = parseWordOrDigitCount(freqMatch[1]) ?? 5;
    const count = Math.min(7, Math.max(1, parsedCount));
    return {
      scheduleDays: [...(FREQUENCY_SPREADS[count] ?? FREQUENCY_SPREADS[5])],
      frequencyPerWeek: count,
      detected: true,
    };
  }

  return {
    scheduleDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
    frequencyPerWeek: 5,
    detected: false,
  };
}

function maskTimesAndCadences(text: string): string {
  return text
    .replace(
      /\b(?:from\s+)?\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s*(?:-|–|to|until|till)\s*\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/gi,
      ' ',
    )
    .replace(/\b\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/gi, ' ')
    .replace(
      /\b\d{1,2}\s*(?:o['’]?clock(?:\s+(?:in\s+the\s+(?:morning|afternoon|evening)|at\s+night))?|in\s+the\s+(?:morning|afternoon|evening)|at\s+night)\b/gi,
      ' ',
    )
    .replace(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g, ' ')
    .replace(
      /\b(?:[1-7]|one|two|three|four|five|six|seven)\s*(?:days?\s*(?:a|per|\/)\s*w(?:ee)?k|times?\s*(?:a|per|\/)\s*w(?:ee)?k|x\s*(?:a|per|\/)\s*w(?:ee)?k)\b/gi,
      ' ',
    )
    .replace(/\bevery\s+\d+\s+(?:days?|weeks?|hours?)\b/gi, ' ');
}

function replaceNumberWordsForTarget(text: string): string {
  return text
    .replace(/\b(?:one|1)\s+and\s+(?:a|one)\s+half\s+hours?\b/gi, '90 minutes')
    .replace(/\ban\s+hour\s+and\s+(?:a|one)\s+half\b/gi, '90 minutes')
    .replace(/\bhalf\s+(?:an?\s+)?hours?\b/gi, '30 minutes')
    .replace(/\bquarter\s+(?:of\s+an?\s+)?hours?\b/gi, '15 minutes')
    .replace(/\bforty[- ]five\b/gi, '45')
    .replace(/\btwenty[- ]five\b/gi, '25')
    .replace(
      /\b(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty)\b/gi,
      (full) => {
        const mapped = NUMBER_WORDS[full.toLowerCase()];
        return mapped !== undefined ? String(mapped) : full;
      },
    );
}

function extractTarget(
  raw: string,
  hasTimeCue: boolean,
  rangeDurationMinutes: number | null,
): { value: number; unit: string; detected: boolean; inferred: boolean } {
  const masked = replaceNumberWordsForTarget(maskTimesAndCadences(raw));

  // Match explicit quantity + unit (including 8k steps, 2.5L, 25 mins, 15 pages, 50 pushups, one hour, a chapter)
  const qtyRegex =
    /(?:^|[\s(])(\d+(?:\.\d+)?)\s*(k)?(?:\s+|(?=(?:ml|l|liters?|litres?|km|mi|miles?|min|mins|minutes?|hr|hrs|hours?)\b))([a-zA-Z][a-zA-Z_-]{0,28})\b/gi;

  let match: RegExpExecArray | null;
  while ((match = qtyRegex.exec(masked)) !== null) {
    const rawNum = Number(match[1]);
    const hasK = Boolean(match[2]);
    const rawWord = match[3].toLowerCase();
    if (!Number.isFinite(rawNum) || rawNum <= 0 || NON_UNIT_WORDS.has(rawWord)) {
      continue;
    }

    const mapped = UNIT_ALIASES[rawWord];
    let targetValue = hasK ? rawNum * 1000 : rawNum;
    const targetUnit = mapped?.unit ?? rawWord;
    if (mapped?.factor) {
      targetValue *= mapped.factor;
    }
    targetValue = Math.round(targetValue * 100) / 100;
    if (targetValue <= 0) continue;

    return {
      value: targetValue,
      unit: targetUnit.slice(0, 32),
      detected: true,
      inferred: false,
    };
  }

  // Time range fallback duration (e.g., "Run from 6 am to 6:45 am weekdays" -> 45 minutes)
  if (rangeDurationMinutes && rangeDurationMinutes > 0) {
    return { value: rangeDurationMinutes, unit: 'minutes', detected: true, inferred: false };
  }

  // Negative / cutoff rules (e.g. "Stop checking phone after 10:30pm", "No caffeine after 2pm")
  if (
    NEGATIVE_RULE_RE.test(raw) &&
    (hasTimeCue || /\b(?:after|before|cutoff|past|midnight|noon)\b/i.test(raw))
  ) {
    return { value: 1, unit: 'cutoff', detected: true, inferred: false };
  }

  // Smart activity defaults when user didn't supply a number
  if (DURATION_SHORT_RE.test(raw)) {
    return { value: 20, unit: 'minutes', detected: false, inferred: true };
  }
  if (DURATION_MEDIUM_RE.test(raw)) {
    return { value: 30, unit: 'minutes', detected: false, inferred: true };
  }

  return { value: 1, unit: 'sessions', detected: false, inferred: true };
}

function linkOptionalBiometric(
  raw: string,
  targetUnit: string,
): { targetMetric: string | null; targetOp: HabitTargetOp | null; monitoredMetrics: string[]; detected: boolean } {
  const lower = raw.toLowerCase();

  if (/\bsteps?\b/.test(lower) || targetUnit === 'steps') {
    return {
      targetMetric: 'steps',
      targetOp: '>=',
      monitoredMetrics: ['steps', 'exercise_min', 'resting_hr_bpm', 'sleep_min'],
      detected: true,
    };
  }

  if (
    (targetUnit === 'km' || targetUnit === 'miles' || /\bdistance\b/.test(lower)) &&
    /\b(walk|run|jog|cycl|bik|hik|distance)\b/.test(lower)
  ) {
    return {
      targetMetric: 'distance_km',
      targetOp: '>=',
      monitoredMetrics: ['distance_km', 'steps', 'exercise_min', 'resting_hr_bpm'],
      detected: true,
    };
  }

  if (
    /\b(walk(?:ing)?|run(?:ning)?|jog(?:ging)?|workout|work out|gym|cardio|exercis(?:e|ing))\b/.test(lower) ||
    SPORTS_ACTIVITY_RE.test(lower)
  ) {
    return {
      targetMetric: 'exercise_min',
      targetOp: '>=',
      monitoredMetrics: ['steps', 'exercise_min', 'resting_hr_bpm', 'sleep_min'],
      detected: true,
    };
  }

  if (/\b(water|hydrat(?:e|ion))\b/.test(lower) || targetUnit === 'ml') {
    return {
      targetMetric: 'water_ml',
      targetOp: '>=',
      monitoredMetrics: ['water_ml', 'sleep_min', 'resting_hr_bpm'],
      detected: true,
    };
  }

  if (
    /\b(caffeine|coffee|espresso|latte)\b/.test(lower) &&
    (targetUnit === 'cutoff' || /\b(no|avoid|stop|limit|cut|after|before)\b/.test(lower))
  ) {
    return {
      targetMetric: 'caffeine_pm',
      targetOp: '<=',
      monitoredMetrics: ['caffeine_pm', 'sleep_min', 'resting_hr_bpm', 'hrv_ms'],
      detected: true,
    };
  }

  if (
    /\b(screen(?:s|time)?|phone|doomscroll(?:ing)?|social media)\b/.test(lower) &&
    (targetUnit === 'cutoff' || /\b(no|avoid|stop|off|limit|cut|after|before|bed|night)\b/.test(lower))
  ) {
    return {
      targetMetric: 'screen_late_min',
      targetOp: '<=',
      monitoredMetrics: ['screen_late_min', 'sleep_min', 'lights_out'],
      detected: true,
    };
  }

  if (/\bsleep\b/.test(lower) && /\b(hour|hrs?|min|minutes?|more|at least)\b/.test(lower)) {
    return {
      targetMetric: 'sleep_min',
      targetOp: '>=',
      monitoredMetrics: ['sleep_min', 'lights_out', 'hrv_ms', 'resting_hr_bpm'],
      detected: true,
    };
  }

  return {
    targetMetric: null,
    targetOp: null,
    monitoredMetrics: [...HOLISTIC_RECOVERY_METRICS],
    detected: false,
  };
}

function cleanHabitTitle(raw: string): string {
  let title = raw.replace(/\s+/g, ' ').trim();
  if (!title) return '';

  // Strip conversational boilerplate prefixes iteratively
  const prefixPatterns = [
    /^(?:habit\s*:\s*)/i,
    /^(?:create|start|log|add)\s+(?:a\s+)?(?:new\s+)?(?:branch|habit)\s*(?:for|to|about)?\s*/i,
    /^(?:i\s+(?:want|need|would\s+like)\s+to|i\s+wanna|i['’]d\s+like\s+to|remind\s+me\s+to|help\s+me(?:\s+to)?|try\s+to|build\s+(?:a\s+)?habit\s+(?:of|to)|make\s+(?:a\s+)?habit\s+(?:of|to))\s+/i,
    /^(?:start|begin)\s+/i,
  ];
  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of prefixPatterns) {
      const next = title.replace(pattern, '').trim();
      if (next !== title) {
        title = next;
        changed = true;
      }
    }
  }

  // Strip time ranges ("from 6 am to 6:45 am", "4pm - 5pm")
  title = title.replace(
    /\b(?:from\s+)?\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s*(?:-|–|to|until|till)\s*\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/gi,
    ' ',
  );

  // Strip explicit reminder cues & clock phrases (preserving "after 10:30pm" / "after breakfast" cutoff rules)
  title = title
    .replace(
      /\b(?:remind(?:\s+me)?|reminder|nudge(?:\s+me)?|notify(?:\s+me)?|alert(?:\s+me)?)\s+(?:at\s+|around\s+|by\s+)?(?:\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?|[01]?\d:[0-5]\d|noon|midnight)\b/gi,
      ' ',
    )
    .replace(/\bevery\s+(?:morning|afternoon|evening|night)\b/gi, ' ')
    .replace(/\bat\s+\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\b/gi, ' ')
    .replace(
      /\b\d{1,2}\s*(?:o['’]?clock(?:\s+(?:in\s+the\s+(?:morning|afternoon|evening)|at\s+night))?|in\s+the\s+(?:morning|afternoon|evening)|at\s+night)\b/gi,
      ' ',
    )
    .replace(/\bat\s+(?:night|noon|midnight)\b/gi, ' ');

  // Strip "for <duration>" clauses (e.g. "for one hour", "for half an hour", "for 25 mins")
  title = title.replace(
    /\bfor\s+(?:half\s+(?:an?\s+)?hours?|a?\s*quarter\s+(?:of\s+an?\s+)?hours?|(?:one|1)\s+and\s+(?:a|one)\s+half\s+hours?|an\s+hour\s+and\s+(?:a|one)\s+half|(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|twenty[- ]five|thirty|forty|forty[- ]five|fifty|sixty|\d+(?:\.\d+)?)\s*(?:minutes?|mins?|min|hours?|hrs?|hr|seconds?|secs?))\b/gi,
    ' ',
  );

  // Strip cadence / schedule phrases ("for the whole week", "three days a week", "every single day", weekdays)
  title = title
    .replace(
      /\b(?:for\s+)?(?:[1-7]|one|two|three|four|five|six|seven)\s*(?:days?\s*(?:a|per|\/)\s*w(?:ee)?k|times?\s*(?:a|per|\/)\s*w(?:ee)?k|x\s*(?:a|per|\/)\s*w(?:ee)?k)\b/gi,
      ' ',
    )
    .replace(
      /\b(?:for\s+)?(?:every\s+single\s+day|every\s+day|everyday|daily|(?:the\s+)?(?:whole|entire|full)\s+week|all\s+week|all\s+(?:7|seven)\s+days|weekdays?|workdays?|weekends?|every\s+other\s+day|alternate\s+days?|once\s+(?:a|per)\s+week|twice\s+(?:a|per)\s+week)\b/gi,
      ' ',
    )
    .replace(
      /\b(?:on\s+)?(?:(?:mon(?:day)?s?|tue(?:sday)?s?|tues|wed(?:nesday)?s?|thu(?:rsday)?s?|thurs|thur|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)(?:\s*(?:,|and|&|-|to|through)\s*|\s+)){1,7}/gi,
      ' ',
    );

  // Strip dangling trailing cue words (e.g., "... before bed" when preceded by an activity like "Meditate")
  title = title.replace(/\s+\b(?:before\s+bed|bedtime|before\s+sleep)\s*$/i, ' ');

  // Normalize extra connectors/punctuation left at edges
  title = title
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:–-]+|[\s,.;:–-]+$/g, '')
    .replace(/\s+\b(?:for|on|at|from|every|with|to)\s*$/i, '')
    .replace(/^\b(?:for|on|at|from)\s+/i, '')
    .trim();

  if (!title) {
    title = raw.trim();
  }

  // Gentle gerund normalization only when title starts cleanly with common habit gerunds ("Walking" -> "Walk")
  title = title.replace(/^walking\b/i, 'Walk').replace(/^running\b/i, 'Run').replace(/^practicing\b/i, 'Practice');

  return title.charAt(0).toUpperCase() + title.slice(1);
}

export function parseHabitIntent(rawText: string): ParsedHabitIntent {
  const raw = rawText.replace(/\s+/g, ' ').trim();
  if (!raw) {
    return {
      habitName: '',
      targetValue: 1,
      targetUnit: 'sessions',
      targetMetric: null,
      targetOp: null,
      trackingMode: 'checkin',
      reminderTime: '18:00',
      detectedTimes: [],
      frequencyPerWeek: 5,
      scheduleDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
      monitoredMetrics: [...HOLISTIC_RECOVERY_METRICS],
      detectedFields: {
        habitName: false,
        target: false,
        reminderTime: false,
        schedule: false,
        biometric: false,
      },
      inferredDefaults: {
        target: true,
        reminderTime: true,
        schedule: true,
      },
    };
  }

  const time = extractReminderTime(raw);
  const schedule = extractSchedule(raw);
  const rawTarget = extractTarget(raw, time.detected, time.rangeDurationMinutes);
  const biometric = linkOptionalBiometric(raw, rawTarget.unit);

  // Convert hours -> minutes whenever linked to biometric exercise_min ("for one hour" -> 60 minutes)
  let targetValue = rawTarget.value;
  let targetUnit = rawTarget.unit;
  if (biometric.targetMetric === 'exercise_min' && targetUnit === 'hours') {
    targetValue = Math.round(targetValue * 60 * 100) / 100;
    targetUnit = 'minutes';
  }

  const habitName = cleanHabitTitle(raw);

  return {
    habitName,
    targetValue,
    targetUnit,
    targetMetric: biometric.targetMetric,
    targetOp: biometric.targetOp,
    trackingMode: biometric.targetMetric ? 'biometric' : 'checkin',
    reminderTime: time.value,
    detectedTimes: time.detectedTimes,
    frequencyPerWeek: schedule.frequencyPerWeek,
    scheduleDays: schedule.scheduleDays,
    monitoredMetrics: biometric.monitoredMetrics,
    detectedFields: {
      habitName: habitName.length > 0,
      target: rawTarget.detected,
      reminderTime: time.detected,
      schedule: schedule.detected,
      biometric: biometric.detected,
    },
    inferredDefaults: {
      target: rawTarget.inferred,
      reminderTime: !time.detected,
      schedule: !schedule.detected,
    },
  };
}
