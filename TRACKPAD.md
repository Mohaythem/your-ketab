# TRACKPAD.md — the touchpad's pinch and pan, measured

Written 2026-12-28 on `exp/deep-upgrade`. What can be measured without a touchpad is here, with numbers; what cannot is
named at the end, for Mohammed's own machine.

## What Esc and the touchpad now have to keep

`node scripts/regress.mjs --only=m3b` (a real Chromium, software WebGL, 1280×800):

- `m3b: Esc closes the panel from a slider, and a key pressed in a control leaves the bars alone` — passes (~40 s).
- `m3b: a pinch is smooth, symmetric and anchored, the wheel keeps its notch, and a pan comes back` — the checks below.

## The numbers (2026-12-28, `exp/deep-upgrade`)

How far one event asks the zoom to go, read from `reader.wheelZoom` itself:

| event | step |
| --- | --- |
| one wheel notch (deltaY 100, no Ctrl) | 0.1200 |
| the wheel at deltaY 4 | 0.0386 |
| a pinch of 4 (deltaY 4, Ctrl) | 0.0560 |
| a pinch of 100 | 0.3500 |

Six small pinches in, at a place off the middle of the page: zoom 1.000 → 1.399, the largest single step 5.76%, and the
same six pinches out come back to 1.000 exactly. The page under the fingers stays the same page at the same place.

A two-finger pan of 40 px at zoom 2 moves the page 0.57731 world units, which is exactly `40 × worldPerPx`; at that
zoom the page has run into its edge, so the clamp decides how far it comes back, and the test says so rather than
claiming a return it cannot make.

## What the checks hold, and why

1. **Symmetric** — a step in is the size of the same step out, for the wheel and for a pinch. Any drift here is what
   makes a page creep when a reader pinches in and back out.
2. **Bounded** — no single event moves the zoom by more than a third, whatever the driver sends.
3. **The mouse keeps its notch** — one notch is 0.12, as it always was. A change to the pinch path may not move it.
4. **A small pinch is smaller than a notch** — a pinch of 4 asks for 0.056, less than half a notch, so a gentle pinch
   is gentle.
5. **Smooth in** — six pinches move the zoom one way only, no single event more than 12%, and the place under the
   fingers stays under them.
6. **Anchored** — the page, and the place on it, under the fingers before the pinch is still under them after it.

## The one thing the numbers say is worth changing (needs his hand)

A pinch of 100 asks for 0.35: 42% of the zoom in one event, where a wheel notch asks for 12%. Ordinary pinches are
small (4–10), so this only shows up when a driver sends a big delta in one go — the jump a reader would feel as the page
lurching. The wheel path cannot lurch: it saturates through `tanh` and stops at NOTCH.

The change, if he wants it, is one line in `gestures.js#wheelZoom`: give the pinch the same saturation the wheel has,
`NOTCH * tanh((d * 0.014) / NOTCH)` in place of `clamp(d * 0.014, -0.35, 0.35)`. By these numbers that leaves a pinch of
4 at 0.056 (unchanged), and holds a pinch of 100 to 0.12 instead of 0.35. It is not applied: the feel of it is his to
judge, and no headless run can tell you whether a pinch feels silky.

## What cannot be measured here

- The real thing: a Windows Precision Touchpad and a Linux two-finger gesture, on his machine, in the built app.
  Chromium here gets synthetic `wheel` events; it has no trackpad, and software rendering makes every frame slow.
- Whether a real pinch arrives as `ctrlKey` wheel events at all on his hardware (Windows sends them; some Linux
  drivers send gestures the browser turns into the same thing, and some do not).
- Anything about inertia, momentum or a two-finger flick.

The honest sequence: he tries the current build, says whether a pinch lurches, and the one line above is applied or not.
