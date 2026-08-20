// Tests for src/verdict.js — the decision layer.
//
// verdict.js had no test file of its own; the handful of verdict assertions
// living in ephem.test.js all happened to use long December nights, which is
// exactly the case where the GO bug is invisible. These pin the behaviour that
// actually varies: how much dark there is, and how much of it is usable.
//
// Written against the patched rule (usableHours >= min(3, 0.8 * totalDark)).
// Against the original `usable.length >= 2` rule, "a short clean window is a
// GO" and "the headline says go now when the night is under 90 minutes" fail —
// which is the point.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessNight, darkWindow, scoreSlot } from '../src/verdict.js';

const PBORO = { lat: 52.57, lon: -0.24 };
const TROMSO = { lat: 69.65, lon: 18.96 };
const TENERIFE = { lat: 28.3, lon: -16.51 };
// Warsaw: same latitude band as Peterborough, but ~21E, so its whole summer
// dark window falls inside a single 7Timer 3-hour block. That grid alignment
// is what the old `usable.length >= 2` rule was really testing.
const WARSAW = { lat: 52.23, lon: 21.01 };

const slot = (over = {}) => ({
  cloudIndex: 1, seeingIndex: 1, transparencyIndex: 1, humidityIndex: 4,
  windKmh: 2, precipitation: 'none', ...over,
});

/** A 7Timer-shaped forecast: 3-hourly blocks covering the whole night. */
const forecastFor = (night, over = {}) => {
  const out = [];
  const startH = Math.floor(night.start.getTime() / 10800000) * 10800000;
  for (let t = startH; t < night.end.getTime() + 10800000; t += 10800000) {
    out.push({ time: new Date(t), ...slot(over) });
  }
  return out;
};

const nightOf = (isoDate) => ({
  start: new Date(`${isoDate}T15:00:00Z`),
  end: new Date(`${new Date(Date.parse(`${isoDate}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)}T09:00:00Z`),
});

// ---------------------------------------------------------------- dark window

test('a UK late-July night has real but very short astronomical dark', () => {
  const d = darkWindow(nightOf('2026-07-28'), PBORO.lat, PBORO.lon);
  assert.ok(d, 'expected a dark window in late July at 52.57N');
  const mins = (d.to - d.from) / 60000;
  assert.ok(mins > 0 && mins < 120, `dark window was ${mins.toFixed(0)} min`);
});

test('darkness returns gradually — later in the season means a longer window', () => {
  const span = (iso) => { const d = darkWindow(nightOf(iso), PBORO.lat, PBORO.lon); return (d.to - d.from) / 60000; };
  assert.ok(span('2026-08-10') > span('2026-07-28'), 'August window should exceed late July');
});

test('Tromso in August never gets astronomically dark', () => {
  assert.equal(darkWindow(nightOf('2026-08-10'), TROMSO.lat, TROMSO.lon), null);
});

test('Tenerife in August gets several hours of dark', () => {
  const d = darkWindow(nightOf('2026-08-10'), TENERIFE.lat, TENERIFE.lon);
  const hours = (d.to - d.from) / 3600000;
  assert.ok(hours > 4, `Tenerife dark was ${hours.toFixed(1)}h`);
});

// -------------------------------------------------------------- the GO rule

test('a short clean window is a GO, not a MAYBE — this is the regression', () => {
  // ~1.8h of astronomical dark falling entirely inside one 7Timer block, every
  // scoreable minute perfect. The old rule needed two usable *slots*, so it was
  // really asking whether the dark window straddled a 3-hourly grid boundary —
  // nothing to do with the sky. Here it doesn't, so a flawless night was MAYBE.
  const night = nightOf('2026-07-28');
  const r = assessNight(forecastFor(night), night, WARSAW.lat, WARSAW.lon);
  assert.equal(r.slots.length, 1, 'fixture should be the single-block case');
  assert.equal(r.verdict, 'GO', `got ${r.verdict}: ${r.headline}`);
  assert.equal(r.best.score >= 65, true, `best score was ${r.best.score}`);
});

test('the headline for a sub-90-minute clean night says go now, not "narrow"', () => {
  const night = nightOf('2026-07-26');
  const r = assessNight(forecastFor(night), night, WARSAW.lat, WARSAW.lon);
  assert.match(r.headline, /go now/i, r.headline);
  assert.doesNotMatch(r.headline, /narrow/i, r.headline);
});

test('a long clean night is still a GO', () => {
  const night = nightOf('2026-12-21');
  const r = assessNight(forecastFor(night), night, PBORO.lat, PBORO.lon);
  assert.equal(r.verdict, 'GO', r.headline);
});

test('the fix does not turn bad nights into GO at any cloud level', () => {
  // The whole risk of loosening a GO threshold is false positives. Sweep the
  // full cloud range on the short August night: GO must stop where it should.
  const night = nightOf('2026-07-28');
  const verdicts = [];
  for (let cloudIndex = 1; cloudIndex <= 9; cloudIndex++) {
    verdicts.push(assessNight(
      forecastFor(night, { cloudIndex }), night, WARSAW.lat, WARSAW.lon,
    ).verdict);
  }
  assert.equal(verdicts[0], 'GO');
  assert.equal(verdicts[8], 'WAIT', `overcast gave ${verdicts[8]}`);
  // Monotone: once it stops being a GO it never becomes one again.
  const rank = { GO: 2, MAYBE: 1, WAIT: 0 };
  for (let i = 1; i < verdicts.length; i++) {
    assert.ok(rank[verdicts[i]] <= rank[verdicts[i - 1]],
      `cloud ${i + 1} (${verdicts[i]}) outranked cloud ${i} (${verdicts[i - 1]})`);
  }
});

test('no dark at all is WAIT with a latitude explanation, not a cloud verdict', () => {
  const night = nightOf('2026-08-10');
  const r = assessNight(forecastFor(night), night, TROMSO.lat, TROMSO.lon);
  assert.equal(r.verdict, 'WAIT');
  assert.match(r.headline, /never gets astronomically dark/i);
  assert.equal(r.dark, null);
  assert.deepEqual(r.slots, []);
});

test('missing forecast data is reported as missing, never as clear sky', () => {
  const night = nightOf('2026-12-21');
  const r = assessNight([], night, PBORO.lat, PBORO.lon);
  assert.equal(r.verdict, 'WAIT');
  assert.match(r.headline, /no forecast data/i);
});

// ------------------------------------------------------- slot / dark overlap

test('a 3-hour block that only overlaps the dark window is kept and clipped', () => {
  const night = nightOf('2026-08-10');
  const r = assessNight(forecastFor(night), night, PBORO.lat, PBORO.lon);
  assert.ok(r.slots.length >= 1);
  const total = r.slots.reduce((n, s) => n + s.darkHours, 0);
  const window = (r.dark.to - r.dark.from) / 3600000;
  assert.ok(Math.abs(total - window) < 0.02,
    `clipped slot hours ${total.toFixed(3)} should equal dark window ${window.toFixed(3)}`);
  for (const s of r.slots) assert.ok(s.at >= r.dark.from && s.at <= r.dark.to);
});

test('slots wholly outside the dark window are dropped', () => {
  const night = nightOf('2026-12-21');
  const r = assessNight(forecastFor(night), night, PBORO.lat, PBORO.lon);
  assert.ok(r.slots.length < forecastFor(night).length, 'expected daylight-side blocks to be filtered out');
  for (const s of r.slots) {
    assert.ok(s.time < r.dark.to && new Date(s.time.getTime() + 3 * 3600000) > r.dark.from,
      `kept a block at ${s.time.toISOString()} that never overlaps the dark window`);
  }
});

// ------------------------------------------------------------------ scoring

test('precipitation is a blocker even under an otherwise clear index', () => {
  const r = scoreSlot(slot({ precipitation: 'rain' }), { moonAlt: -20, moonIllum: 0, sunAlt: -25 });
  assert.equal(r.blocker, 'precipitation');
});

test('dew risk shows up as a blocker at high humidity', () => {
  const r = scoreSlot(slot({ humidityIndex: 14 }), { moonAlt: -20, moonIllum: 0, sunAlt: -25 });
  assert.equal(r.blocker, 'dew risk');
});

test('a full moon high overhead is called out as the blocker on a clear night', () => {
  const r = scoreSlot(slot(), { moonAlt: 50, moonIllum: 1, sunAlt: -25 });
  assert.equal(r.blocker, 'moonlight');
});

test('scores are always clamped to 0..100', () => {
  const worst = scoreSlot(
    slot({ cloudIndex: 9, seeingIndex: 8, transparencyIndex: 8, humidityIndex: 15, windKmh: 9, precipitation: 'snow' }),
    { moonAlt: 80, moonIllum: 1, sunAlt: -25 },
  );
  const bestCase = scoreSlot(slot(), { moonAlt: -40, moonIllum: 0, sunAlt: -30 });
  assert.ok(worst.score >= 0 && worst.score <= 100, `worst ${worst.score}`);
  assert.ok(bestCase.score >= 0 && bestCase.score <= 100, `best ${bestCase.score}`);
});
