# Port-back: GO threshold should count usable dark *hours*, not slots

`0001-go-threshold-usable-dark-hours.patch` — against `src/verdict.js` in the
`astro-tonight` CLI (`martusha89/astro-tonight`). **Not applied.** Nothing was
pushed or edited in that repo; apply it yourself with:

    git apply patches/0001-go-threshold-usable-dark-hours.patch

(or just hand-copy the two hunks — they're small).

## Verified 2026-08-12 02:40 — both patches applied and tested end to end

Written 11 Aug, never actually run against the CLI until now. I did that in a
throwaway copy at `/tmp/at-verify` (`cp -r` of `/data/home/projects/astro-tonight`
— nothing in the repo was touched, no branch, no push):

- clean clone, no patches: **17/17 pass** — that's the baseline
- `0002` alone (tests only): **17/18, the Warsaw case fails** — which is the
  point. It's a real regression test, red before the fix, not decoration.
- `0001` + `0002`: **18/18 pass**, no collateral damage to the other 16

One thing was broken and is now fixed: `0001` shipped with absolute paths in its
headers (`/tmp/at-patched/src/verdict.js`), so `git apply` died with
`No such file or directory` no matter which `-p` level you gave it. You'd have
hit that as the first thing you tried. The file now carries a proper
`diff --git a/src/verdict.js b/src/verdict.js` header and applies with a plain
`git apply` from the repo root. The diff body is byte-identical to yesterday's —
only the three header lines changed.

## The bug

`assessNight` gated GO on `usable.length >= 2` — two 7Timer slots scoring at
or above MAYBE. But a "slot" is a 3-hour block on 7Timer's fixed grid, so that
condition is really asking *"does the dark window straddle a 3-hourly
boundary?"*, which has nothing to do with whether the night is good. When the
whole astronomical-dark window falls inside one block, `slots.length === 1`
and GO is arithmetically unreachable no matter how perfect the sky is.

## Reproduction (synthetic perfect forecast: clear, best seeing/transparency,
dry, calm — every slot scores 100)

    lat=47.5 lon=-165  2026-06-13  dark=1.96h  slots=1  best=100  -> MAYBE
       "Narrow window near 11:00Z. Moon 1% waning crescent."
    lat=51.0 lon=-165  2026-05-18  dark=1.97h  slots=1  best=100  -> MAYBE
    lat=51.5 lon=-165  2026-05-15  dark=2.11h  slots=1  best=100  -> MAYBE

A cloudless new-moon night, every scoreable minute at 100/100, reported as a
"narrow window". Fifteen such cases turned up in a lat 46–52 × lon sweep over
May–Aug 2026 before I stopped counting. It's the same class of bug I hit
building the web version at London (39 min of dark, sky flawless, verdict
MAYBE) — the web build already ships the fixed rule, so this is the port-back
that keeps the two in agreement.

Peterborough itself mostly escapes it because UK summer dark windows tend to
cross a 3h UTC boundary — so this is latent at your default location and would
bite on travel or on a slightly different grid alignment. Latent, not absent.

## The fix

Require most of whatever dark actually exists, instead of a fixed slot count:

    usableHours >= min(3, 0.8 × totalDarkHours)

Full nights still need a real 3 hours of usable dark. Short nights need 80% of
what they have. Plus a headline case for sub-90-minute GO nights, so the
output says "Only 47 min of dark and it's clean — go now" rather than
under-selling it.

## Verification

- 15/15 reproduced single-slot cases flip MAYBE → GO, with correct headlines.
- Differential test, patched vs. original, 36 scenarios (cloud index 1–9 ×
  London / Tenerife / Tromsø / Cape Town): **0 verdict changes**. Nothing that
  was WAIT became GO; nothing that was GO became MAYBE.
- Tromsø still correctly returns WAIT (never astronomically dark).
- Existing `test/ephem.test.js` — 17 pass, 0 fail, on the patched tree.

## Also worth doing when this lands

There's no test file for `verdict.js` at all — `test/` only covers `ephem.js`.
The single-slot case above is exactly the kind of thing a verdict test would
have caught on day one, and it's cheap to write because `assessNight` is pure:
hand it a synthetic normalised forecast and a night window, assert the verdict.

---

## Follow-up: test coverage for `verdict.js`

`tests/verdict.test.js` (in this deliverable, drop it into `test/` in the repo)
is the test file `verdict.js` never had. 16 tests, all passing on the patched
tree; **3 of them fail on the unpatched tree** — they are the regression:

- `a short clean window is a GO, not a MAYBE`
- `the headline for a sub-90-minute clean night says go now, not "narrow"`
- `the fix does not turn bad nights into GO at any cloud level` (monotonicity —
  the guard against the fix creating false positives)

Fixture note: the reproducing case is **Warsaw (52.23N, 21.01E), 2026-07-28** —
same latitude band as Peterborough, but the longitude puts the entire
astronomical-dark window inside a single 7Timer 3-hour block. Peterborough's
own summer windows tend to straddle a boundary, which is exactly why the bug
was latent at the default location. The fixture makes the grid-alignment
dependency explicit rather than accidental.

**One thing to fix in the existing suite:** `test/ephem.test.js` already has a
test named `GO requires more than one usable slot`. That test *encodes the bug
as intended behaviour* — it passes only because it uses a long December night,
where slot count and usable hours happen to agree. It should be renamed and
rewritten to assert the hours-based rule, or it will contradict the new file
the moment someone reads them side by side.

---

## 0002-retire-slot-count-test.patch — the test that was protecting the bug

`test/ephem.test.js` had a test literally named **"GO requires more than one usable
slot"**. It encoded the defect as intended behaviour, and only passed because its
fixture (a long December night at Peterborough) is one where slot count and usable
dark hours happen to agree. Left alone it will contradict `tests/verdict.test.js`.

This patch does two things:

1. **Renames** it to *"GO tracks usable dark hours, not the number of 3-hourly grid
   slots"* and leaves the assertions intact — the December night is still a
   legitimate GO, and the socked-in variant is still a legitimate WAIT. Only the
   claim in the name changes, from a statement about 7Timer's grid to a statement
   about the sky.
2. **Adds** the case the old rule got wrong: Warsaw (52.23N, 21.01E) on 2026-07-28,
   ~1.8h of astronomical dark falling entirely inside one 3-hour block, flawless
   conditions. Asserts the window really is sub-3h (so the fixture can't silently
   stop reproducing), then that the verdict is GO and the headline does *not* say
   "Narrow window".

Verification: **18/18 pass** on the tree with `0001` applied; on the unpatched tree
the new test **fails** (`not ok 17`) and the other 17 pass. So it is a live
regression test for `0001`, not decoration.

Apply after `0001`. Nothing was pushed to the repo.

---

## How to apply (the whole thing, in order)

Nothing here has been pushed. Everything is a file on disk waiting for you.

```sh
cd /data/home/projects/astro-tonight
git checkout -b fix/go-threshold-usable-dark-hours
git apply /data/work/astro-tonight-web/patches/0001-go-threshold-usable-dark-hours.patch
git apply /data/work/astro-tonight-web/patches/0002-retire-slot-count-test.patch
cp /data/work/astro-tonight-web/tests/verdict.test.js test/verdict.test.js
node --test test/ephem.test.js test/verdict.test.js
# expect 18/18 in ephem.test.js, 16/16 in verdict.test.js
```

Order matters, and only in one direction: `0002` and `tests/verdict.test.js` both
assert the fixed behaviour, so applying either of them *before* `0001` gives you
red tests that are correctly red. If you want to see the bug reproduce before you
fix it, that's the way to do it — apply the tests first, watch the three failures,
then apply `0001` and watch them go green.

`tests/verdict.test.js` is a plain copy rather than a patch because the file
doesn't exist upstream; there's nothing to diff against.

The web build (`../index.html`) already contains the fixed rule and depends on
none of this. It's standalone — open it in a browser and it works.

### Still open

- Hosting for the web build: Pages off the existing repo, or a new one. Your call,
  I didn't want to create a repo you'd have to clean up.
- The web score and the CLI score are deliberately different (Open-Meteo vs
  7Timer — no seeing/transparency terms, hourly instead of 3-hourly). The page
  says so on itself. If you'd rather they agree, that's a proxy, and a proxy is
  a service to keep alive, which is a bigger decision than a static file.
