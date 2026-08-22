import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sunPosition, moonPhase, sunAltitude, moonAltitude, findCrossings, ASTRO_DARK, HORIZON,
} from '../src/ephem.js';
import { normalise, parseInit } from '../src/sevenTimer.js';
import { assessNight, darkWindow, scoreSlot } from '../src/verdict.js';

const PBORO = { lat: 52.57, lon: -0.24 };
const WARSAW = { lat: 52.23, lon: 21.01 };

test('sun declination hits +23.4 at June solstice and -23.4 at December', () => {
  const june = sunPosition(new Date('2026-06-21T12:00:00Z')).dec;
  const dec = sunPosition(new Date('2026-12-21T12:00:00Z')).dec;
  assert.ok(Math.abs(june - 23.44) < 0.15, `June dec was ${june}`);
  assert.ok(Math.abs(dec + 23.44) < 0.15, `Dec dec was ${dec}`);
});

test('sun declination is near zero at the equinoxes', () => {
  const mar = sunPosition(new Date('2026-03-20T14:46:00Z')).dec;
  assert.ok(Math.abs(mar) < 0.2, `March equinox dec was ${mar}`);
});

test('solar noon altitude at the equinox equals 90 minus latitude', () => {
  // Solar noon at lon -0.24 is ~12:01 UTC, ignoring the equation of time (~-7 min in March).
  let peak = -90;
  for (let m = 0; m < 24 * 60; m += 2) {
    const t = new Date(Date.UTC(2026, 2, 20, 0, m));
    peak = Math.max(peak, sunAltitude(t, PBORO.lat, PBORO.lon));
  }
  assert.ok(Math.abs(peak - (90 - PBORO.lat)) < 0.6, `peak altitude was ${peak}`);
});

test('new moon at the standard J2000 reference reads as new', () => {
  // 6 Jan 2000 18:14 UTC is a new moon — the reference epoch most phase
  // algorithms are anchored to. If this drifts, the lunar series is wrong.
  const p = moonPhase(new Date('2000-01-06T18:14:00Z'));
  assert.ok(p.illumination < 0.02, `illumination was ${p.illumination}`);
  assert.equal(p.name, 'new');
});

test('phase advances through a full synodic month and returns', () => {
  const t0 = new Date('2026-01-01T00:00:00Z');
  const t1 = new Date(t0.getTime() + 29.530588 * 86400000);
  const d = Math.abs(moonPhase(t0).fraction - moonPhase(t1).fraction);
  assert.ok(d < 0.02 || d > 0.98, `phase drifted by ${d} over one synodic month`);
});

test('phase knows waxing from waning', () => {
  // Illumination alone is ambiguous; the fraction must not be.
  const waxing = moonPhase(new Date('2026-01-20T00:00:00Z'));
  const waning = moonPhase(new Date('2026-01-08T00:00:00Z'));
  assert.ok(waxing.fraction < 0.5, `expected waxing, got ${waxing.name}`);
  assert.ok(waning.fraction > 0.5, `expected waning, got ${waning.name}`);
});

test('moonrise slips roughly 50 minutes later each day', () => {
  const day = (n) => {
    const start = new Date(Date.UTC(2026, 7, 10 + n));
    const rise = findCrossings((d) => moonAltitude(d, PBORO.lat, PBORO.lon), start,
      new Date(start.getTime() + 86400000), HORIZON, 5).find((e) => e.type === 'rise');
    return rise?.time;
  };
  const a = day(0); const b = day(1);
  assert.ok(a && b, 'expected a moonrise on both days');
  const slipMin = (b - a) / 60000 - 1440;
  assert.ok(slipMin > 20 && slipMin < 90, `slip was ${slipMin.toFixed(0)} min`);
});

test('sun rises and sets exactly once across a mid-latitude day', () => {
  const start = new Date(Date.UTC(2026, 7, 10));
  const events = findCrossings((d) => sunAltitude(d, PBORO.lat, PBORO.lon), start,
    new Date(start.getTime() + 86400000), HORIZON, 5);
  assert.equal(events.filter((e) => e.type === 'rise').length, 1);
  assert.equal(events.filter((e) => e.type === 'set').length, 1);
});

test('no astronomical darkness at 52.57N in late June', () => {
  const night = { start: new Date('2026-06-21T15:00:00Z'), end: new Date('2026-06-22T07:00:00Z') };
  assert.equal(darkWindow(night, PBORO.lat, PBORO.lon), null);
  // ...and the verdict must say so rather than crashing or claiming clear skies.
  const r = assessNight([], night, PBORO.lat, PBORO.lon);
  assert.equal(r.verdict, 'WAIT');
  assert.match(r.headline, /never gets astronomically dark/i);
});

test('real astronomical darkness exists in December', () => {
  const night = { start: new Date('2026-12-21T15:00:00Z'), end: new Date('2026-12-22T08:00:00Z') };
  const dark = darkWindow(night, PBORO.lat, PBORO.lon);
  assert.ok(dark, 'expected a dark window in December');
  const hours = (dark.to - dark.from) / 3600000;
  assert.ok(hours > 12 && hours < 16, `December dark window was ${hours.toFixed(1)}h`);
});

test('7Timer indices map to bands and timepoints resolve to absolute times', () => {
  const rows = normalise({
    init: '2026080918',
    dataseries: [{
      timepoint: 3, cloudcover: 1, seeing: 2, transparency: 2, lifted_index: 6,
      rh2m: 4, wind10m: { direction: 'N', speed: 3 }, temp2m: 12, prec_type: 'none',
    }],
  });
  assert.equal(parseInit('2026080918').toISOString(), '2026-08-09T18:00:00.000Z');
  assert.equal(rows[0].time.toISOString(), '2026-08-09T21:00:00.000Z');
  assert.equal(rows[0].cloudPct, 3);
  assert.equal(rows[0].seeingArcsec, 0.6);
});

const slot = (over = {}) => ({
  cloudIndex: 1, seeingIndex: 2, transparencyIndex: 2, humidityIndex: 4,
  windKmh: 2, precipitation: 'none', ...over,
});
const DARK = { moonAlt: -20, moonIllum: 0, sunAlt: -25 };

test('a perfect moonless slot scores high and a cloudy one does not', () => {
  assert.ok(scoreSlot(slot(), DARK).score > 85);
  const overcast = scoreSlot(slot({ cloudIndex: 9 }), DARK);
  assert.ok(overcast.score < 10, `overcast scored ${overcast.score}`);
  assert.equal(overcast.blocker, 'cloud');
});

test('cloud outranks perfect seeing — it is a near-veto, not a factor', () => {
  const cloudyButSteady = scoreSlot(slot({ cloudIndex: 8, seeingIndex: 1, transparencyIndex: 1 }), DARK);
  const clearButPoor = scoreSlot(slot({ cloudIndex: 1, seeingIndex: 8, transparencyIndex: 8 }), DARK);
  assert.ok(clearButPoor.score > cloudyButSteady.score,
    `clear/poor ${clearButPoor.score} should beat cloudy/steady ${cloudyButSteady.score}`);
});

test('a high full moon costs more than a low one, and a set moon costs nothing', () => {
  const high = scoreSlot(slot(), { moonAlt: 45, moonIllum: 1, sunAlt: -25 }).score;
  const low = scoreSlot(slot(), { moonAlt: 5, moonIllum: 1, sunAlt: -25 }).score;
  const down = scoreSlot(slot(), { moonAlt: -5, moonIllum: 1, sunAlt: -25 }).score;
  assert.ok(high < low, `high moon ${high} should score below low moon ${low}`);
  assert.ok(low < down, `moon up ${low} should score below moon down ${down}`);
});

test('daylight scores zero regardless of how clear it is', () => {
  const r = scoreSlot(slot(), { moonAlt: -30, moonIllum: 0, sunAlt: -6 });
  assert.equal(r.score, 0);
  assert.equal(r.blocker, 'not astronomically dark');
});

test('GO tracks usable dark hours, not the number of 3-hourly grid slots', () => {
  // A December night, new moon, clear throughout: plenty of dark, so GO.
  const night = { start: new Date('2026-12-21T15:00:00Z'), end: new Date('2026-12-22T08:00:00Z') };
  const forecast = [];
  for (let h = 0; h < 18; h += 3) {
    forecast.push({ time: new Date(night.start.getTime() + h * 3600000), ...slot(), cloudPct: 3, seeingArcsec: 0.6, transparencyMag: 0.35 });
  }
  const good = assessNight(forecast, night, PBORO.lat, PBORO.lon);
  assert.equal(good.verdict, 'GO');

  const socked = assessNight(
    forecast.map((f) => ({ ...f, cloudIndex: 9 })), night, PBORO.lat, PBORO.lon,
  );
  assert.equal(socked.verdict, 'WAIT');
});

// This is the case the old `usable.length >= 2` rule got wrong, and the reason
// the test above was renamed: slot *count* is a fact about 7Timer's grid, not
// about the sky. Warsaw sits in the same latitude band as Peterborough but far
// enough east that its whole short summer dark window lands inside one 3-hour
// block — so a flawless night could never reach GO, whatever the conditions.
test('a short but flawless dark window is GO even though it spans a single slot', () => {
  const night = { start: new Date('2026-07-28T15:00:00Z'), end: new Date('2026-07-29T09:00:00Z') };
  const forecast = [];
  const startH = Math.floor(night.start.getTime() / 10800000) * 10800000;
  for (let t = startH; t < night.end.getTime() + 10800000; t += 10800000) {
    forecast.push({ time: new Date(t), ...slot() });
  }
  const dark = darkWindow(night, WARSAW.lat, WARSAW.lon);
  assert.ok(dark, 'expected some astronomical dark at Warsaw on this date');
  const darkHours = (dark.to - dark.from) / 3600000;
  assert.ok(darkHours > 0 && darkHours < 3, `expected a sub-3h window, got ${darkHours}h`);

  const r = assessNight(forecast, night, WARSAW.lat, WARSAW.lon);
  assert.equal(r.verdict, 'GO');
  assert.doesNotMatch(r.headline, /narrow window/i);
});

test('an empty forecast is reported as missing data, not as a clear sky', () => {
  const night = { start: new Date('2026-12-21T15:00:00Z'), end: new Date('2026-12-22T08:00:00Z') };
  const r = assessNight([], night, PBORO.lat, PBORO.lon);
  assert.equal(r.verdict, 'WAIT');
  assert.match(r.headline, /no forecast data/i);
});
