// 7Timer! ASTRO client. Free, no key, astronomer-facing. 3-hourly, ~3 days out.
// https://7timer.info/doc.php

const ENDPOINT = 'https://www.7timer.info/bin/astro.php';

// 7Timer returns banded indices, not physical values. These are the official
// band midpoints — keeping the raw index alongside so nothing is silently lost.
const CLOUD_PCT = [null, 3, 12, 25, 37, 50, 62, 75, 87, 97];
const SEEING_ARCSEC = [null, 0.4, 0.6, 0.9, 1.1, 1.4, 1.75, 2.25, 2.75];
const TRANSPARENCY_MAG = [null, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.9, 1.1];

/** "2026080918" -> Date (UTC). */
export function parseInit(init) {
  const s = String(init);
  return new Date(Date.UTC(
    +s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10),
  ));
}

export function normalise(raw) {
  const init = parseInit(raw.init);
  return raw.dataseries.map((d) => ({
    time: new Date(init.getTime() + d.timepoint * 3600000),
    cloudIndex: d.cloudcover,
    cloudPct: CLOUD_PCT[d.cloudcover] ?? null,
    seeingIndex: d.seeing,
    seeingArcsec: SEEING_ARCSEC[d.seeing] ?? null,
    transparencyIndex: d.transparency,
    transparencyMag: TRANSPARENCY_MAG[d.transparency] ?? null,
    liftedIndex: d.lifted_index,
    humidityIndex: d.rh2m,
    windKmh: d.wind10m?.speed ?? null,
    windDir: d.wind10m?.direction ?? null,
    tempC: d.temp2m,
    precipitation: d.prec_type,
  }));
}

export async function fetchForecast(lat, lon, { fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  const url = `${ENDPOINT}?lon=${lon}&lat=${lat}&ac=0&unit=metric&output=json&tzshift=0`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`7Timer returned ${res.status}`);
    // 7Timer serves JSON with tabs and occasional trailing commas; it parses,
    // but read as text first so a HTML error page fails with a legible message.
    const text = await res.text();
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error(`7Timer returned non-JSON (${text.slice(0, 80).trim()}...)`);
    }
    if (!raw?.dataseries?.length) throw new Error('7Timer returned an empty dataseries');
    return normalise(raw);
  } finally {
    clearTimeout(timer);
  }
}
