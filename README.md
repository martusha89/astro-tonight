# Astro Tonight

One answer to the only question that matters before you carry a mount outside: **GO / MAYBE / WAIT**.

Marta already has Stellarium for star maps. This is the other half — is it worth going out *tonight*, and if so, between which hours. No API keys, no account, no dependencies.

```
$ node src/cli.js --nights 3

Astro Tonight — 52.57, -0.24 (Europe/London)

 WAIT   Mon 10 Aug  Nothing worth carrying gear outside for — cloud. Moon 4% waning crescent.
  dark  23:15 – 02:57
  moon  sets  20:01
  moon  rises 03:15
  00:07  ··········   0  cloud 97%  see 2.75"  trans 0.45  moon down   ← cloud
  01:58  ··········   0  cloud 97%  see 2.75"  trans 0.55  moon down   ← cloud
```

## Usage

```
node src/cli.js [--lat 52.57] [--lon -0.24] [--tz Europe/London] [--nights 3]
```

Defaults to Peterborough, UK. `--nights` maxes out at 7; 7Timer only forecasts about three days ahead, and nights past that report *no forecast data* rather than inventing a clear sky.

## How the verdict is reached

1. **Darkness.** Sun altitude is computed directly and the night is clipped to astronomical twilight (sun below −18°). At 52.57°N that window does not exist between roughly mid-May and late July — the tool says so instead of returning a cheerful score for a sky that never gets dark.
2. **Moon.** Rise, set and illuminated fraction. Moonlight is only charged against a slot when the moon is actually above the horizon, and charged harder the higher and fuller it is. A set moon is free.
3. **Sky.** Cloud, seeing and transparency from [7Timer! ASTRO](https://7timer.info/), 3-hourly.
4. **Score.** Each 3-hour block that overlaps the dark window scores 0–100, evaluated at the midpoint of the part that is genuinely dark.

Cloud is weighted as a near-veto rather than one factor among four. That is a deliberate calibration to how Marta actually shoots: long exposures expose any cloud, so a steady, transparent, 80%-clouded night is worth less than a clear night with mediocre seeing. There is a test asserting exactly that, so if the weighting ever drifts back to something more "balanced", it fails loudly.

`GO` needs a best block of 65+ **and** at least two usable blocks — one good three-hour slot is not a session worth the setup time.

## Ephemeris

`src/ephem.js` implements solar and lunar position from scratch: Meeus' low-precision solar series and the Astronomical Almanac's lunar series. Rise, set and twilight come from scanning altitude and bisecting sign changes rather than a closed-form solution — which costs a few milliseconds and buys correct behaviour for circumpolar objects, never-rising objects, and nights with no astronomical darkness at all.

Accuracy: sun to ~0.01°, moon to ~0.2°, rise/set to a minute or two. That is far inside the error bars of any cloud forecast. Do not use it to point a mount.

## Tests

```
npm test
```

17 tests, and they are written to be able to fail: solar declination against the solstices and equinoxes, noon altitude against 90° − latitude, the J2000 new-moon reference epoch, phase returning after one synodic month, waxing distinguished from waning, moonrise slipping ~50 minutes a day, no astronomical darkness at 52.57°N in late June, real darkness in December, and the scoring invariants above.

## Licence

MIT.
