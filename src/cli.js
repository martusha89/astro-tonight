#!/usr/bin/env node
import { fetchForecast } from './sevenTimer.js';
import { assessNight } from './verdict.js';

// Peterborough. Marta's default; overridable on the command line.
const DEFAULT = { lat: 52.57, lon: -0.24, tz: 'Europe/London' };

function parseArgs(argv) {
  const out = { ...DEFAULT, nights: 1 };
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = argv[i].includes('=') ? argv[i].split('=') : [argv[i], argv[++i]];
    if (k === '--lat') out.lat = parseFloat(v);
    else if (k === '--lon') out.lon = parseFloat(v);
    else if (k === '--tz') out.tz = v;
    else if (k === '--nights') out.nights = Math.max(1, Math.min(7, parseInt(v, 10) || 1));
  }
  return out;
}

/** Local-time window from ~16:00 tonight to ~08:00 tomorrow, as UTC instants. */
function nightWindow(offsetDays, tz, now = new Date()) {
  const local = new Date(now.toLocaleString('en-US', { timeZone: tz }));
  const shift = now.getTime() - local.getTime();
  const base = new Date(local);
  base.setDate(base.getDate() + offsetDays);
  const start = new Date(base); start.setHours(16, 0, 0, 0);
  const end = new Date(base); end.setDate(end.getDate() + 1); end.setHours(8, 0, 0, 0);
  return { start: new Date(start.getTime() + shift), end: new Date(end.getTime() + shift) };
}

const BADGE = { GO: '\x1b[42m\x1b[30m GO \x1b[0m', MAYBE: '\x1b[43m\x1b[30m MAYBE \x1b[0m', WAIT: '\x1b[41m\x1b[37m WAIT \x1b[0m' };

function fmt(d, tz) {
  return d.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
}

function bar(score) {
  const n = Math.round(score / 10);
  return '█'.repeat(n).padEnd(10, '·');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let forecast;
  try {
    forecast = await fetchForecast(opts.lat, opts.lon);
  } catch (err) {
    console.error(`Could not reach 7Timer: ${err.message}`);
    process.exit(2);
  }

  console.log(`\nAstro Tonight — ${opts.lat.toFixed(2)}, ${opts.lon.toFixed(2)} (${opts.tz})`);

  for (let i = 0; i < opts.nights; i++) {
    const night = nightWindow(i, opts.tz);
    const r = assessNight(forecast, night, opts.lat, opts.lon);
    const label = night.start.toLocaleDateString('en-GB', { timeZone: opts.tz, weekday: 'short', day: 'numeric', month: 'short' });

    console.log(`\n${BADGE[r.verdict]}  ${label}  ${r.headline}`);

    if (r.dark) {
      console.log(`  dark  ${fmt(r.dark.from, opts.tz)} – ${fmt(r.dark.to, opts.tz)}${r.dark.truncated ? ' (clipped by window)' : ''}`);
    }
    for (const e of r.moon.events) {
      console.log(`  moon  ${e.type === 'rise' ? 'rises' : 'sets '} ${fmt(e.time, opts.tz)}`);
    }
    for (const s of r.slots) {
      console.log(
        `  ${fmt(s.at ?? s.time, opts.tz)}  ${bar(s.score)} ${String(s.score).padStart(3)}`
        + `  cloud ${String(s.cloudPct).padStart(2)}%  see ${s.seeingArcsec}"  trans ${s.transparencyMag}`
        + `  moon ${s.moonAlt > 0 ? `${Math.round(s.moonAlt)}° up` : 'down '}`
        + (s.blocker ? `  ← ${s.blocker}` : ''),
      );
    }
  }
  console.log('');
}

main();
