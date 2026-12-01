import assert from 'node:assert/strict';
import test from 'node:test';
import { formatTargetWithUnit, parseHabitIntent } from '../src/utils/habitIntentParser.ts';

test('walking at 6pm 4 days a week auto-populates time, 4d cadence, and exercise_min', () => {
  const res = parseHabitIntent('i want to start walking at 6pm 4 days a week');
  assert.equal(res.reminderTime, '18:00');
  assert.equal(res.frequencyPerWeek, 4);
  assert.equal(res.scheduleDays.length, 4);
  assert.equal(res.targetMetric, 'exercise_min');
  assert.equal(res.targetOp, '>=');
  assert.equal(res.trackingMode, 'biometric');
  assert.equal(res.targetUnit, 'minutes');
  assert.equal(res.targetValue, 30);
  assert.equal(res.inferredDefaults.target, true);
  assert.ok(res.habitName.toLowerCase().includes('walk'));
});

test('8k steps every morning at 7:30am maps to 8000 steps daily at 07:30', () => {
  const res = parseHabitIntent('Walk 8k steps every morning at 7:30am');
  assert.equal(res.targetValue, 8000);
  assert.equal(res.targetUnit, 'steps');
  assert.equal(res.targetMetric, 'steps');
  assert.equal(res.targetOp, '>=');
  assert.equal(res.trackingMode, 'biometric');
  assert.equal(res.reminderTime, '07:30');
  assert.equal(res.frequencyPerWeek, 7);
  assert.equal(res.scheduleDays.length, 7);
});

test('non-fitness guitar practice parses 25 minutes on mon/wed/fri at 20:00 in check-in mode', () => {
  const res = parseHabitIntent('Practice guitar for 25 mins at 8pm mon wed fri');
  assert.ok(res.habitName.toLowerCase().includes('guitar'));
  assert.equal(res.targetValue, 25);
  assert.equal(res.targetUnit, 'minutes');
  assert.equal(res.targetMetric, null);
  assert.equal(res.targetOp, null);
  assert.equal(res.trackingMode, 'checkin');
  assert.equal(res.reminderTime, '20:00');
  assert.deepEqual(res.scheduleDays, ['mon', 'wed', 'fri']);
  assert.equal(res.frequencyPerWeek, 3);
});

test('reading pages before bed daily extracts pages unit and bedtime cue 22:00', () => {
  const res = parseHabitIntent('Read 15 pages before bed daily');
  assert.equal(res.targetValue, 15);
  assert.equal(res.targetUnit, 'pages');
  assert.equal(res.targetMetric, null);
  assert.equal(res.trackingMode, 'checkin');
  assert.equal(res.reminderTime, '22:00');
  assert.equal(res.frequencyPerWeek, 7);
});

test('supplement habit after breakfast defaults to 1 session daily at 08:30', () => {
  const res = parseHabitIntent('Take vitamin D after breakfast every day');
  assert.equal(res.targetValue, 1);
  assert.equal(res.targetUnit, 'sessions');
  assert.equal(res.targetMetric, null);
  assert.equal(res.reminderTime, '08:30');
  assert.equal(res.frequencyPerWeek, 7);
  assert.ok(res.habitName.toLowerCase().includes('vitamin d'));
});

test('late screen cutoff parses cutoff unit, 22:30 reminder, weekdays, and screen_late_min', () => {
  const res = parseHabitIntent('Stop checking phone after 10:30pm weekdays');
  assert.equal(res.targetUnit, 'cutoff');
  assert.equal(res.targetValue, 1);
  assert.equal(res.reminderTime, '22:30');
  assert.deepEqual(res.scheduleDays, ['mon', 'tue', 'wed', 'thu', 'fri']);
  assert.equal(res.targetMetric, 'screen_late_min');
  assert.equal(res.targetOp, '<=');
  assert.ok(res.habitName.toLowerCase().includes('10:30pm'));
});

test('2.5L water at 10am every other day converts liters to 2500 ml and 4 days', () => {
  const res = parseHabitIntent('Drink 2.5L water at 10am every other day');
  assert.equal(res.targetValue, 2500);
  assert.equal(res.targetUnit, 'ml');
  assert.equal(res.targetMetric, 'water_ml');
  assert.equal(res.reminderTime, '10:00');
  assert.equal(res.frequencyPerWeek, 4);
});

test('pushups normalize to reps with twice-weekly cadence at 07:00', () => {
  const res = parseHabitIntent('Do 50 pushups twice a week at 7am');
  assert.equal(res.targetValue, 50);
  assert.equal(res.targetUnit, 'reps');
  assert.equal(res.reminderTime, '07:00');
  assert.equal(res.frequencyPerWeek, 2);
  assert.equal(res.scheduleDays.length, 2);
});

test('shorthand frequency 3x/wk at night for journaling works in check-in mode', () => {
  const res = parseHabitIntent('Journal 3x/wk at night');
  assert.equal(res.targetMetric, null);
  assert.equal(res.trackingMode, 'checkin');
  assert.equal(res.reminderTime, '22:00');
  assert.equal(res.frequencyPerWeek, 3);
  assert.equal(res.scheduleDays.length, 3);
});

test('caffeine avoidance after dinner maps to caffeine_pm cutoff', () => {
  const res = parseHabitIntent('Avoid caffeine after 2pm daily');
  assert.equal(res.targetUnit, 'cutoff');
  assert.equal(res.targetValue, 1);
  assert.equal(res.reminderTime, '14:00');
  assert.equal(res.targetMetric, 'caffeine_pm');
  assert.equal(res.targetOp, '<=');
  assert.equal(res.frequencyPerWeek, 7);
});

test('arbitrary custom units and weekday ranges are supported cleanly', () => {
  const res = parseHabitIntent('Finish 2 chapters on mon-thu around 9pm');
  assert.equal(res.targetValue, 2);
  assert.equal(res.targetUnit, 'chapters');
  assert.equal(res.reminderTime, '21:00');
  assert.deepEqual(res.scheduleDays, ['mon', 'tue', 'wed', 'thu']);
  assert.equal(res.targetMetric, null);
});

test('cricket with two times, spelled hour, and whole week cadence cleans title & keeps both times', () => {
  const res = parseHabitIntent('I want to play cricket at 4 pm for one hour at 7 pm for the whole week');
  assert.equal(res.habitName, 'Play cricket');
  assert.equal(res.targetValue, 60);
  assert.equal(res.targetUnit, 'minutes');
  assert.equal(res.targetMetric, 'exercise_min');
  assert.equal(res.targetOp, '>=');
  assert.equal(res.reminderTime, '19:00');
  assert.deepEqual(res.detectedTimes, ['16:00', '19:00']);
  assert.equal(res.frequencyPerWeek, 7);
  assert.deepEqual(res.scheduleDays, ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
});

test('Walk at 7 am daily outputs strict 5-char zero-padded HH:MM', () => {
  const res = parseHabitIntent('Walk at 7 am daily');
  assert.equal(res.reminderTime, '07:00');
  assert.equal(res.reminderTime.length, 5);
  assert.equal(res.frequencyPerWeek, 7);
});

test('time range Run from 6 am to 6:45 am weekdays sets start time and calculates 45 min duration', () => {
  const res = parseHabitIntent('Run from 6 am to 6:45 am weekdays');
  assert.equal(res.reminderTime, '06:00');
  assert.equal(res.targetValue, 45);
  assert.equal(res.targetUnit, 'minutes');
  assert.deepEqual(res.scheduleDays, ['mon', 'tue', 'wed', 'thu', 'fri']);
});

test('spelled idioms Meditate for half an hour three days a week before bed', () => {
  const res = parseHabitIntent('Meditate for half an hour three days a week before bed');
  assert.equal(res.habitName, 'Meditate');
  assert.equal(res.targetValue, 30);
  assert.equal(res.targetUnit, 'minutes');
  assert.equal(res.reminderTime, '22:00');
  assert.equal(res.frequencyPerWeek, 3);
  assert.deepEqual(res.scheduleDays, ['mon', 'wed', 'fri']);
});

test('Read a chapter every single day extracts singular article 1 chapter and formats pill cleanly', () => {
  const res = parseHabitIntent('Read a chapter every single day');
  assert.equal(res.targetValue, 1);
  assert.equal(res.frequencyPerWeek, 7);
  assert.equal(formatTargetWithUnit(res.targetValue, res.targetUnit), '1 chapter');
  assert.equal(formatTargetWithUnit(1, 'sessions'), '1 session');
  assert.equal(formatTargetWithUnit(1, 'hours'), '1 hour');
});

test('explicit remind-me cue and natural in-the-morning/evening/at-night times resolve accurately', () => {
  const reminded = parseHabitIntent('Play badminton from 4 pm to 5 pm, remind me at 3:30 pm');
  assert.equal(reminded.reminderTime, '15:30');
  assert.equal(reminded.targetValue, 60);
  assert.equal(reminded.targetMetric, 'exercise_min');

  assert.equal(parseHabitIntent('Stretch 7 in the morning daily').reminderTime, '07:00');
  assert.equal(parseHabitIntent('Read 7 in the evening daily').reminderTime, '19:00');
  assert.equal(parseHabitIntent('Journal 7 at night daily').reminderTime, '19:00');
});

test('empty and unknown minimal strings never throw and satisfy DB constraints', () => {
  for (const input of ['', '   ', 'floss teeth']) {
    const res = parseHabitIntent(input);
    assert.ok(res.targetValue > 0);
    assert.ok(res.targetUnit.trim().length > 0 && res.targetUnit.length <= 32);
    assert.ok(res.scheduleDays.length >= 1);
    assert.match(res.reminderTime, /^([01]\d|2[0-3]):[0-5]\d$/);
  }
});
