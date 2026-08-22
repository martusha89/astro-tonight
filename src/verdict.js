import {
  sunAltitude, moonAltitude, moonPhase, findCrossings, ASTRO_DARK, HORIZON,
} from './ephem.js';

/**
 * The dark window: sun below astronomical twilight. Returns null in a
 * summer month at Marta's latitude, where the sun never gets that low —
 * which is a real answer, not a bug, and the caller must say so out loud.
 */
export function darkWindow(night, lat, lon) {
  const { start, end } = night;
  const sunAlt = (d) => sunAltitude(d, lat, lon);
  const crossings = findCrossings(sunAlt, start, end, ASTRO_DARK);
  const dusk = crossings.find((c) => c.type === 'set')?.time;
  const dawn = crossings.find((c) => c.type === 'rise' && (!dusk || c.time > dusk))?.time;

  if (!dusk && !dawn) {
    // No crossing at all: either dark the whole time, or never dark.
    const dark = sunAlt(new Date((start.getTime() + end.getTime()) / 2)) < ASTRO_DARK;
    return dark ? { from: start, to: end, truncated: true } : null;
  }
  return { from: dusk ?? start, to: dawn ?? end, truncated: !dusk || !dawn };
}

/** Moon rise/set inside the night, plus phase at local midnight. */
export function moonSummary(night, lat, lon) {
  const events = findCrossings((d) => moonAltitude(d, lat, lon), night.start, night.end, HORIZON);
  const mid = new Date((night.start.getTime() + night.end.getTime()) / 2);
  return {
    phase: moonPhase(mid),
    events,
    altitudeAtMidnight: moonAltitude(mid, lat, lon),
  };
}

/**
 * Score a single 3-hourly forecast slot, 0-100.
 *
 * Weighting is deliberately cloud-dominant. Marta's own answer to the
 * threshold question was "long exposures expose any clouds" — so cloud is
 * not one factor among four, it is a near-veto. Seeing and transparency
 * shape a good night into a better one; they cannot rescue a cloudy one.
 */
export function scoreSlot(slot, { moonAlt, moonIllum, sunAlt }) {
  if (sunAlt > ASTRO_DARK) return { score: 0, blocker: 'not astronomically dark' };

  // Cloud: index 1 (clear) -> 100, index 9 (overcast) -> 0, falling off fast.
  const cloud = Math.max(0, 100 - ((slot.cloudIndex - 1) / 8) ** 0.6 * 100);
  if (slot.cloudIndex >= 7) return { score: Math.round(cloud * 0.2), blocker: 'cloud' };

  const seeing = 100 - ((slot.seeingIndex - 1) / 7) * 100;
  const transparency = 100 - ((slot.transparencyIndex - 1) / 7) * 100;

  // Moonlight only costs you when the moon is actually up, and costs
  // more the brighter it is. Below the horizon it is free.
  const moonPenalty = moonAlt > 0
    ? moonIllum * (10 + 50 * Math.min(1, moonAlt / 40))
    : 0;

  // Dew risk. 7Timer's rh2m index >= 12 is roughly 90%+ relative humidity,
  // which is where a lens starts fogging without a heater.
  const dewPenalty = slot.humidityIndex >= 12 ? 12 : slot.humidityIndex >= 10 ? 5 : 0;
  const precipPenalty = slot.precipitation && slot.precipitation !== 'none' ? 40 : 0;
  const windPenalty = slot.windKmh >= 5 ? 10 : 0; // 7Timer index, ~>32 km/h

  const raw = cloud * 0.55 + seeing * 0.2 + transparency * 0.25
    - moonPenalty - dewPenalty - precipPenalty - windPenalty;

  const score = Math.max(0, Math.min(100, Math.round(raw)));
  const blocker = precipPenalty ? 'precipitation'
    : slot.cloudIndex >= 5 ? 'cloud'
      : moonPenalty > 25 ? 'moonlight'
        : dewPenalty >= 12 ? 'dew risk'
          : null;
  return { score, blocker };
}

const GO = 65;
const MAYBE = 40;
const SLOT_MS = 3 * 3600000; // 7Timer resolution

/**
 * Full verdict for one night at one location.
 * `night` is the window to consider; slots outside it are ignored.
 */
export function assessNight(forecast, night, lat, lon) {
  const dark = darkWindow(night, lat, lon);
  const moon = moonSummary(night, lat, lon);

  if (!dark) {
    return {
      verdict: 'WAIT',
      headline: 'Never gets astronomically dark tonight at this latitude.',
      dark: null, moon, slots: [], best: null,
    };
  }

  // A 7Timer row is a 3-hour block starting at `time`, not an instant. Filtering
  // on the start instant threw away most of a short summer night: a window of
  // 23:15–02:57 local contains exactly one 3-hourly boundary, so a genuinely
  // clear night reported as a single data point. Keep any block that overlaps.
  const slots = forecast
    .filter((s) => s.time < dark.to && new Date(s.time.getTime() + SLOT_MS) > dark.from)
    .map((s) => {
      // Score the part of the block that is actually dark, not its nominal
      // start — otherwise a block beginning in twilight scores zero for a
      // clear midnight it also covers.
      const from = new Date(Math.max(s.time.getTime(), dark.from.getTime()));
      const to = new Date(Math.min(s.time.getTime() + SLOT_MS, dark.to.getTime()));
      const at = new Date((from.getTime() + to.getTime()) / 2);
      const darkHours = (to - from) / 3600000;
      const moonAlt = moonAltitude(at, lat, lon);
      const detail = scoreSlot(s, {
        moonAlt,
        moonIllum: moonPhase(at).illumination,
        sunAlt: sunAltitude(at, lat, lon),
      });
      return { ...s, at, darkHours, moonAlt, ...detail };
    });

  if (!slots.length) {
    return {
      verdict: 'WAIT',
      headline: 'No forecast data covers tonight\'s dark window.',
      dark, moon, slots: [], best: null,
    };
  }

  const best = slots.reduce((a, b) => (b.score > a.score ? b : a));
  const usable = slots.filter((s) => s.score >= MAYBE);

  // GO wants *enough usable dark*, not a slot count. Counting slots made the
  // bar depend on where the dark window happened to fall against 7Timer's
  // 3-hourly grid: a short summer night sitting inside one block can never
  // reach two slots, so a flawless 2-hour window scored 100 and still came
  // back MAYBE. Ask for most of whatever dark actually exists instead.
  const totalDarkHours = (dark.to - dark.from) / 3600000;
  const usableHours = usable.reduce((n, s) => n + (s.darkHours ?? 3), 0);
  const enoughDark = usableHours >= Math.min(3, 0.8 * totalDarkHours);
  const verdict = best.score >= GO && enoughDark ? 'GO'
    : best.score >= MAYBE ? 'MAYBE' : 'WAIT';

  return { verdict, headline: headline(verdict, best, usable, moon), dark, moon, slots, best };
}

function headline(verdict, best, usable, moon) {
  const hours = usable.reduce((n, s) => n + (s.darkHours ?? 3), 0);
  const pct = Math.round(moon.phase.illumination * 100);
  if (verdict === 'GO') {
    if (hours < 1.5) {
      return `Only ${Math.round(hours * 60)} min of dark and it's clean — go now. Moon ${pct}% ${moon.phase.name}.`;
    }
    return `~${hours.toFixed(1)}h of usable dark, best around ${hhmm(best.at ?? best.time)}. Moon ${pct}% ${moon.phase.name}.`;
  }
  if (verdict === 'MAYBE') {
    return `Narrow window near ${hhmm(best.at ?? best.time)}${best.blocker ? ` — ${best.blocker}` : ''}. Moon ${pct}% ${moon.phase.name}.`;
  }
  return `Nothing worth carrying gear outside for${best.blocker ? ` — ${best.blocker}` : ''}. Moon ${pct}% ${moon.phase.name}.`;
}

const hhmm = (d) => d.toISOString().slice(11, 16) + 'Z';
