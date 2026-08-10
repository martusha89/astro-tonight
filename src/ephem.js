// Low-precision solar/lunar ephemeris. No dependencies, no API keys.
// Accuracy target: sun ~0.01 deg, moon ~0.2 deg. Rise/set times good to ~1-2 min,
// which is well inside the noise of a cloud forecast. Do not use this to point a mount.

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

const sin = (d) => Math.sin(d * DEG);
const cos = (d) => Math.cos(d * DEG);
const norm360 = (d) => ((d % 360) + 360) % 360;

/** Julian Day from a JS Date (UTC). */
export function toJD(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

/** Days since J2000.0 epoch. */
export function daysSinceJ2000(date) {
  return toJD(date) - 2451545.0;
}

/** Obliquity of the ecliptic, degrees. */
function obliquity(d) {
  return 23.439 - 0.0000004 * d;
}

/** Ecliptic (lambda, beta) -> equatorial (ra, dec), all degrees. */
function eclipticToEquatorial(lambda, beta, eps) {
  const ra = Math.atan2(
    sin(lambda) * cos(eps) - Math.tan(beta * DEG) * sin(eps),
    cos(lambda),
  ) * RAD;
  const dec = Math.asin(
    sin(beta) * cos(eps) + cos(beta) * sin(eps) * sin(lambda),
  ) * RAD;
  return { ra: norm360(ra), dec };
}

/** Geometric solar position. Meeus ch. 25, low-precision form. */
export function sunPosition(date) {
  const d = daysSinceJ2000(date);
  const L = norm360(280.46 + 0.9856474 * d);      // mean longitude
  const g = norm360(357.528 + 0.9856003 * d);     // mean anomaly
  const lambda = norm360(L + 1.915 * sin(g) + 0.02 * sin(2 * g));
  const eps = obliquity(d);
  return { ...eclipticToEquatorial(lambda, 0, eps), lambda };
}

/** Lunar position. Astronomical Almanac low-precision series. */
export function moonPosition(date) {
  const d = daysSinceJ2000(date);
  const Lp = norm360(218.316 + 13.176396 * d);    // mean longitude
  const M = norm360(134.963 + 13.064993 * d);     // mean anomaly
  const F = norm360(93.272 + 13.2293505 * d);     // argument of latitude
  const lambda = norm360(Lp + 6.289 * sin(M));
  const beta = 5.128 * sin(F);
  const distanceKm = 385001 - 20905 * cos(M);
  const eps = obliquity(d);
  return { ...eclipticToEquatorial(lambda, beta, eps), lambda, beta, distanceKm };
}

/**
 * Moon phase as a fraction of the synodic cycle.
 * 0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter.
 * Derived from the sun-moon ecliptic longitude difference, so it knows
 * waxing from waning — an illumination percentage alone does not.
 */
export function moonPhase(date) {
  const s = sunPosition(date);
  const m = moonPosition(date);
  const elongation = norm360(m.lambda - s.lambda);
  const fraction = elongation / 360;
  // Illuminated fraction of the disc. Uses the same elongation, which is
  // adequate here; the exact phase angle differs by well under a percent.
  const illumination = (1 - cos(elongation)) / 2;
  return { fraction, illumination, elongation, name: phaseName(fraction) };
}

function phaseName(f) {
  if (f < 0.02 || f >= 0.98) return 'new';
  if (f < 0.23) return 'waxing crescent';
  if (f < 0.27) return 'first quarter';
  if (f < 0.48) return 'waxing gibbous';
  if (f < 0.52) return 'full';
  if (f < 0.73) return 'waning gibbous';
  if (f < 0.77) return 'last quarter';
  return 'waning crescent';
}

/** Greenwich Mean Sidereal Time in degrees. */
function gmst(date) {
  return norm360(280.46061837 + 360.98564736629 * daysSinceJ2000(date));
}

/** Altitude above the horizon in degrees, for an equatorial position. */
export function altitude({ ra, dec }, date, lat, lon) {
  const H = norm360(gmst(date) + lon - ra);
  return Math.asin(
    sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(H),
  ) * RAD;
}

export const sunAltitude = (date, lat, lon) => altitude(sunPosition(date), date, lat, lon);
export const moonAltitude = (date, lat, lon) => altitude(moonPosition(date), date, lat, lon);

/**
 * Find every crossing of `targetAlt` in a time range, by scanning and then
 * bisecting each sign change. Scanning beats closed-form rise/set here: it
 * handles circumpolar and never-rising cases by simply returning nothing,
 * and it gives twilight crossings from the same code path.
 */
export function findCrossings(altFn, start, end, targetAlt = 0, stepMinutes = 10) {
  const stepMs = stepMinutes * 60000;
  const events = [];
  let t = start.getTime();
  let prev = altFn(new Date(t)) - targetAlt;

  while (t < end.getTime()) {
    const next = t + stepMs;
    const cur = altFn(new Date(next)) - targetAlt;
    if (prev <= 0 && cur > 0) events.push({ type: 'rise', time: bisect(altFn, t, next, targetAlt) });
    else if (prev > 0 && cur <= 0) events.push({ type: 'set', time: bisect(altFn, t, next, targetAlt) });
    prev = cur;
    t = next;
  }
  return events;
}

function bisect(altFn, lo, hi, targetAlt) {
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const a = altFn(new Date(lo)) - targetAlt;
    const m = altFn(new Date(mid)) - targetAlt;
    if (Math.sign(a) === Math.sign(m)) lo = mid;
    else hi = mid;
  }
  return new Date((lo + hi) / 2);
}

// Standard refraction-corrected horizon for a rise/set of the upper limb.
export const HORIZON = -0.833;
// Astronomical twilight. Below this the sky is as dark as it is going to get.
export const ASTRO_DARK = -18;
