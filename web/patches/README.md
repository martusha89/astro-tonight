# Port-back: GO threshold should count usable dark *hours*, not slots

Nothing in this directory has been applied. `src/` and `test/` are untouched on
this branch — these are proposals waiting for your hands.

## The bug

`assessNight` gated GO on `usable.length >= 2` — two 7Timer slots scoring at or
above MAYBE. But a "slot" is a 3-hour block on 7Timer's fixed grid, so that
condition is really asking *"does the dark window straddle a 3-hourly
boundary?"*, which has nothing to do with whether the night is good. When the
whole astronomical-dark window falls inside one block, `slots.length === 1` and
GO is arithmetically unreachable no matter how perfect the sky is.

## Reproduction

Synthetic perfect forecast — clear, best seeing/transparency, dry, calm, every
slot scoring 100:

    lat=47.5 lon=-165  2026-06-13  dark=1.96h  slots=1  best=100  -> MAYBE
       "Narrow window near 11:00Z. Moon 1% waning crescent."
    lat=51.0 lon=-165  2026-05-18  dark=1.97h  slots=1  best=100  -> MAYBE
    lat=51.5 lon=-165  2026-05-15  dark=2.11h  slots=1  best=100  -> MAYBE

A cloudless new-moon night, every scoreable minute at 100/100, reported as a
"narrow window". Fifteen such cases turned up in a lat 46–52 × lon sweep over
May–Aug 2026 before I stopped counting. Same class of bug as the one hit while
building the web version at London (39 min of dark, sky flawless, verdict
MAYBE) — `web/index.html` already ships the fixed rule, so this is the
port-back that keeps the two in agreement.

Peterborough itself mostly escapes it because UK summer dark windows tend to
cross a 3h UTC boundary. Latent at the default location, not absent — it would
bite on travel or on a slightly different grid alignment.

## The fix

Require most of whatever dark actually exists, instead of a fixed slot count:

    usableHours >= min(3, 0.8 × totalDarkHours)

Full nights still need a real 3 hours of usable dark. Short nights need 80% of
what they have. Plus a headline case for sub-90-minute GO nights, so the output
says "Only 47 min of dark and it's clean — go now" rather than under-selling it.

## Verification (run 2026-08-12, in a throwaway copy — repo never touched)

- clean clone, no patches: **17/17 pass** — baseline
- `0002` alone (tests only): **17/18, the Warsaw case fails** — which is the
  point. A real regression test: red before the fix, not decoration.
- `0001` + `0002`: **18/18 pass**, no collateral damage to the other 16
- 15/15 reproduced single-slot cases flip MAYBE → GO with correct headlines
- Differential test, patched vs original, 36 scenarios (cloud index 1–9 ×
  London / Tenerife / Tromsø / Cape Town): **0 verdict changes**. Nothing that
  was WAIT became GO; nothing that was GO became MAYBE.
- Tromsø still correctly returns WAIT (never astronomically dark).

One thing was broken and is fixed: `0001` originally shipped with absolute paths
in its headers, so `git apply` died with `No such file or directory` at any `-p`
level. It now carries a proper `diff --git a/src/verdict.js b/src/verdict.js`
header and applies from the repo root. Diff body unchanged.

## `0002` — the test that was protecting the bug

`test/ephem.test.js` had a test literally named **"GO requires more than one
usable slot"**. It encoded the defect as intended behaviour, and only passed
because its fixture (a long December night at Peterborough) is one where slot
count and usable dark hours happen to agree. Left alone it contradicts
`verdict.test.js`. The patch renames it to *"GO tracks usable dark hours, not
the number of 3-hourly grid slots"* with assertions intact, and adds the case
the old rule got wrong: Warsaw (52.23N, 21.01E) on 2026-07-28, ~1.8h of dark
entirely inside one block, flawless conditions.

## `web/proposed-tests/verdict.test.js`

The test file `verdict.js` never had — `test/` only covered `ephem.js`. 16
tests, all passing on the patched tree; **3 fail on the unpatched tree**, which
is the regression:

- `a short clean window is a GO, not a MAYBE`
- `the headline for a sub-90-minute clean night says go now, not "narrow"`
- `the fix does not turn bad nights into GO at any cloud level` (monotonicity —
  the guard against the fix creating false positives)

It's a plain file rather than a patch because there's nothing upstream to diff
against.

## How to apply, in order

```sh
git checkout -b fix/go-threshold-usable-dark-hours
git apply web/patches/0001-go-threshold-usable-dark-hours.patch
git apply web/patches/0002-retire-slot-count-test.patch
cp web/proposed-tests/verdict.test.js test/verdict.test.js
node --test test/ephem.test.js test/verdict.test.js
# expect 18/18 in ephem.test.js, 16/16 in verdict.test.js
```

Order matters in one direction only: `0002` and `verdict.test.js` both assert
the fixed behaviour, so applying either before `0001` gives red tests that are
correctly red. If you want to watch the bug reproduce first, that's how.

## Still open

- Hosting for `web/index.html`: Pages off this repo, or a separate one. Your
  call — I didn't want to create a repo you'd have to clean up.
- The web score and the CLI score are deliberately different (Open-Meteo vs
  7Timer — no seeing/transparency terms, hourly instead of 3-hourly). The page
  says so on itself. Making them agree means running a proxy, and a proxy is a
  service to keep alive, which is a bigger decision than a static file.
