# Performance audit — M2 (deep-upgrade)

Scope: `HANDOFF.md` mission 2 — leaks and bottlenecks in the page-render path and the frame loop, fixed without
lowering DPR or changing anything that is seen (`DESIGN.md`). The fixes below were made in the earlier M2 session
(2026-12-27, uncommitted on `exp/deep-upgrade` over M1 `69b8af8`) and reviewed the same day; this file closes the
mission. The one change added at closing time is the `forgetPixels` guard in §3.

**No before/after numbers are claimed in this file.** The long verification chain that would have produced them
(`regress` → `parity-before` → `measure after` → `parity-after` → `compare`, ~35 minutes) was interrupted before it
finished, and the "before" state no longer exists to measure against. `scripts/measure.mjs` and `scripts/parity.mjs`
remain in the tree for the next change that needs them; inventing the missing numbers would be worse than saying so.

## 1. Page renders that are no longer wanted kept the lane

**Found.** Every page render goes through one queue (one lane, two for scans), but a queued job could only be dropped
before it started. A page leafed past while pdf.js was still drawing it held the lane until it finished, so the page
actually in view waited behind work nobody wanted. Closing a book or moving the thumbnail window had the same shape.

**Fixed.** The queue moved to its own module, `web/js/renderqueue.js`, and gained `cancelWhere(pred)`:

- queued jobs matching `pred` are rejected with `cancelled` and removed;
- a job already running is marked `gone`, its `job.stop()` is called, and its promise is rejected at once — the lane
  itself is released as soon as the stopped run lets go, and the next job starts then, not after the unwanted render
  would have finished;
- asking again for the same key after a cancel makes a new job — the cancelled promise is never handed back, and a
  running-but-`gone` job does not satisfy a new push for its key.

`web/js/pdfdoc.js` wires the stop through: `renderPageToCanvas` takes the queue `job`, sets `job.stop = () =>
task.cancel()` on the pdf.js render task, cancels immediately if the job was given up while the page was being
fetched, and clears `job.stop` when done. Callers: `web/js/pages.js` cancels renders outside the kept window
(`ahead`, or more than 4 pages from the spread), `web/js/reader.js` cancels the closing book's renders,
`web/js/thumbs.js` cancels thumbnails outside the kept set.

**Verified.** `tests/renderqueue.test.mjs` (unit): a running unwanted render is stopped, the page in view is made
after it, re-asking the same key runs anew, and a still-wanted render is left alone. The browser test
`m2: a page no longer waited for is let go where it is…` in `scripts/regress.mjs` covers the same path in real
pdf.js — see Verification below for whether it ran at closing time.

## 2. The frame loop ran at full rate over a still room

**Found.** `requestAnimationFrame` re-armed itself unconditionally: a shelf where nothing moves was still gone over
frame by frame, sixty times a second, for as long as the app sat open — pure battery and fan cost, worst exactly
during a long sitting with a book lying open.

**Fixed.** `web/js/main.js`: `tick()` now returns whether the next frame is wanted straight away — something in
motion (`busy`), something left to draw (`dirty`), a light that is never still (`lightFps`, `candleLit`), the window
settling (`_resizing`), a peek to hold in place, a book waiting to open once the shelf settles (`pending`), or a
press not long past (`_awakeUntil`, 600 ms past `pointerdown`). When nothing wants the next frame, the loop sleeps:
no rAF is armed, and a 250 ms timer (`_nap`) looks round four times a second. Anything that moves calls
`invalidate()`/`wake()`, and `pointerdown`/`pointermove`/`wheel`/`keydown`/`touchstart` wake it immediately
(capture, passive), so a touch never waits for the timer. `wake()` also resets `lastT` so nothing leaps when the
loop restarts. Light-only frames keep their existing reduced rate (30/s, or 15/s where the device strains).

**Verified.** The browser tests `m2: a room where nothing happens is not gone over frame by frame…` and
`m2: nothing starts moving while the loop sleeps…` in `scripts/regress.mjs` count frames at rest (on the shelf and
in an open book) and run a full interaction tour — see Verification below for whether they ran at closing time.
There is no unit test for the nap: it is inseparable from the live loop, and the browser test is the honest level.

## 3. The cover canvas was read back from the GPU four times over

**Found.** Judging whether page 1 is a cover (`web/js/cover.js`) looks at the same canvas repeatedly —
`analyseCover`, `groundOf`, `printLines`, `lettered`, `pictured` each shrink it afresh, and each shrink called
`getImageData` on the full canvas. Reading back a canvas the GPU drew stalls on it (the browser warns about
exactly this), so one cover judgement paid that stall several times.

**Fixed.** `pixels(canvas)` reads the canvas once and holds the result in a `WeakMap` keyed by the canvas, so the
entry dies with the canvas; a size change re-reads. The context is asked for with `willReadFrequently: true`.

**Guard added at closing time (2026-12-28).** The cache cannot see a redraw: if the same canvas were drawn on again
at the same size, the old cover's pixels would be judged again. No caller does this today — `library.js` and
`main.js` each hand over a canvas rendered for the one cover and shrink it to 1×1 afterwards (a new size, which
re-reads) — and detecting a redraw by sampling pixels would reintroduce the very readback stall this fix removes.
So the guard is cooperative and explicit: a contract comment at `pixels()` states the rule, and the exported
`forgetPixels(canvas)` is what a future same-size redraw must call. `tests/cover-pixels.test.mjs` pins all three
behaviours with a fake canvas: read once however often looked at; same-size redraw judged by its new cover after
`forgetPixels`; resize re-reads without being told.

## Verification actually run

Closing run, 2026-12-28, on this copy (Linux, Node, no GPU):

- Unit tests: `node --test tests/*.test.mjs` — **53/53 pass, 0 fail** (17.8 s). That is the 50 verified on
  2026-12-27 plus the 3 new cover-pixels tests. (pdf.js prints `@napi-rs/canvas`/polyfill warnings under Node;
  they are pre-existing and no test depends on them.)
- Build: `node scripts/build.mjs` — exit 0, *"verified 88 JS modules and copied 457 files from web/ to dist/"*.
  `dist/` was removed afterwards, per `AGENTS.md` disk hygiene.
- Browser regression: **attempted, did not pass in this environment, and the failures were traced.**
  `CHROME=<playwright chromium-1255> node scripts/regress.mjs --only=m2` (no system Chromium here; WebGL is
  SwiftShader on a small shared CPU) hit a 600 s timeout: the at-rest test failed with `draws: 2 !== 0`, the
  interaction tour timed out waiting for `!!folio._nap` (its per-step limit is 120 s), and the render-cancel test
  never finished. Three small diagnostic probes (same Chromium, 640×400, not part of the tree) pinned this down:
  - Empty shelf at rest: the loop sleeps exactly as designed — 0 draws, ~4 look-round frames a second, no
    invalidations over 3 s.
  - Book open at rest: the `2 draws` reproduced, with the invalidate stack captured —
    `Reader.syncFlags (reader.js:719) ← Reader.readNumbers (words.js:125)`. The background page-number read
    finishes *after* the test's `STILL` condition (asleep + render queue empty) is already true, invalidates once,
    and the loop draws its two frames and sleeps again; a second 5 s window immediately after was clean
    (0 draws, 0 invalidations). So the nap works; the test's stillness condition does not wait for that async
    read, and on a fast machine the read simply lands earlier. A harness fix would wait for
    `folio.reader.meta.nums` (set just before `syncFlags`) as part of `STILL` — noted here, not applied, since
    it changes what the test asserts and belongs to whoever approves this closing diff.
  - Drawing here runs at roughly one frame a second (two consecutive draws measured 1.1 s apart), and `tick()`
    caps `dt` at 0.05 s, so every transition stretches ~20× in wall-clock time: toggling the desk lamp on, then
    off, then dark each failed to reach a nap within 30 s in the probe, and light took 16 s. That, not a stuck
    loop, is what the tour's 120 s per-step wait ran into.
  Net: the browser m2 tests remain **unproven in this environment** and need a re-run where Chromium has a GPU
  (or a much faster CPU) — the lab server they were written on, or the owner's machine. Nothing in the failures
  points at the M2 code itself, and the one real finding is the `STILL` timing sensitivity above.

## What remains unverified

- **Before/after measurements and visual parity.** The `measure`/`parity` chain (~35 min) never completed and its
  "before" captures are gone, so there are no frame-time, heap, texture-count, or pixel-parity numbers for M2, in
  either direction. The fixes are behaviour-preserving by construction (cancel only what is no longer waited for;
  sleep only when nothing wants a frame; cache only what was just read) and the tests above pin that behaviour,
  but "no visual change" has not been proven pixel-for-pixel. If that proof is wanted, it has to be taken around a
  future change, not reconstructed for this one.
- **Rust.** `cargo check --all-targets` / `cargo test` were not run: the toolchain was removed from the lab server
  on 2026-12-27 at the owner's request, and M2 touches no Rust. Run them on the owner's machine before release.
- **Windows.** Nothing here ran on Windows or in WebView2; the Tauri shell, the updater, and HKCU file association
  are untouched by M2 but also unexercised by this closing run.
- **Real-GPU frame times.** Headless Chromium here renders WebGL in software (SwiftShader); any frame timing from
  it would be relative at best, which is another reason none is quoted.
- **Light/dark visual pass at 1280×800** (the `AGENTS.md` visual check) was not done at closing time; M2 makes no
  visual change, and the regress `quiet()` checks are the console/WebGL-error guard that exists for it.
