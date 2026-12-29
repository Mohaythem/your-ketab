# Your Ketab — UI/UX & Visual Design System (`DESIGN.md`)

> **Authoritative Design Contract.** This document locks the visual, spatial, typographic, interactive, and 3D rendering specification of **Your Ketab**. Every future feature, refactor, platform integration, keyboard shortcut, or performance optimization **must** obey this specification 1:1. Do not add chrome, alter tokens, introduce modal dialogs, or drift from the physical craft defined below.

---

## 1. Design Philosophy: "The Room Is the Page"

Your Ketab is modeled as a quiet physical gallery and reading desk — a wall, a shelf, and the book in your hands — never as a conventional productivity app or file manager.

1. **Zero Branding Clutter**
   - There is no logo, wordmark, app header, tagline, badge, or welcome copy anywhere in the interface.
   - The application name belongs exclusively to the window title, manifest metadata, and OS desktop shell — never inside `#bar` or `#empty`.
2. **Zero Permanent Chrome While Reading**
   - Controls stand quietly at the screen edges (`#bar`, `#tray`) and step aside completely while you read.
   - Chrome fades away automatically after **3,200 ms** of quiet, or immediately when turning a page or starting an ink stroke. Nothing stays overlaid on the text except the minimal `52 × 52 px` `#tray-mini` indicator when a drawing instrument is actively held.
3. **Physical & Photographic Choices Over Text Labels**
   - Choices are shown as what they actually are: a lit lamp, a strip of wood or glass, a swatch of bookcloth or leather grain, a sheet of paper, a standing pen/pencil/highlighter, a live scribble over printed lines, or a miniature render of *this book's own first page*.
   - Where an action uses an icon (`web/js/icons.js`), it is a single-weight `24 × 24` geometric SVG (`stroke: currentColor`, `stroke-width: 1.75`, `stroke-linecap: round`, `stroke-linejoin: round`) reserved strictly for universally recognizable concepts. Every icon-only button **must** carry both `aria-label` (screen readers) and `title` (mouse tooltip) via `nameIt()`.
4. **Empty-by-Default Gallery Room & Instant Document Opening**
   - First launch opens onto a bright, luminous Plaster gallery room (`#e6e3db`) with **no sample books** and **no empty wooden planks** (`plank: 'none'`).
   - Nine silent, unlabelled neutral volumes (`Shelf.buildGhosts()` in `web/js/shelf.js`, tones `#dcd9d1`, `#d5d1c8`, `#e0ddd5`, `#d2cec4`) stand spine-out on the seamless gallery sweep behind `#empty`, conveying scale and tactility without fake content.
   - Opening a PDF or EPUB directly from the OS (`Open With` / file association) opens straight into the tactile 3D reader without forcing the file onto the shelf. Recently opened external files are remembered lightly in `Recent` (with reading position preserved) and can be explicitly **Saved to Library** (`Pin`) whenever the reader chooses to keep them on the shelf — keeping the exact same quiet gallery identity with zero file-manager clutter.

---

## 2. Color & Adaptive Theme System

All UI colors derive mathematically from **two live root tokens** (`--bg` and `--fg`), eased in JavaScript (`web/js/palette.js`) rather than CSS so the WebGL canvas (`stage.js`, open-book table) and DOM chrome share exact frame-synchronized sRGB values.

### 2.1 Root & Derived CSS Custom Properties (`web/css/app.css`)

| Token | Light Baseline (`data-theme="light"`) | Dark / Color / Night (`dark`, `color`, `data-night`) | Role |
| :--- | :--- | :--- | :--- |
| `--bg` | `#e6e3db` (dynamic via `palette.js`) | `#000000` / book-derived / lamp-dimmed | Page & room wall background |
| `--fg` | `#1a1917` (dynamic via `palette.js`) | `#f4f4f0` / book foil / `#f3e8d3` (night) | Primary ink, icons, focus outlines |
| `--panel` | `color-mix(in srgb, var(--bg) 20%, #fff)` | `color-mix(in srgb, var(--bg) 87%, #fff)` *(Night override below)* | Floating pills, popovers, `#panel`, `#tray`, `#toast` |
| `--raised` | `#fff` | `color-mix(in srgb, var(--fg) 24%, var(--panel))` | Active segmented control thumb (`.seg [aria-checked='true']`) |
| `--fill` | `color-mix(in srgb, var(--fg) 6%, transparent)` | `color-mix(in srgb, var(--fg) 9%, transparent)` | Hover wash, subtle buttons, input cards, `.seg` wells |
| `--fill2` | `color-mix(in srgb, var(--fg) 15%, transparent)` | `color-mix(in srgb, var(--fg) 22%, transparent)` | Active/pressed state, slider tracks, hairline dividers |
| `--text2` | `color-mix(in srgb, var(--fg) 62%, transparent)` | `color-mix(in srgb, var(--fg) 66%, transparent)` | Secondary labels, page totals, quiet hints |
| `--lift` | `0 0 0 0.5px rgba(0,0,0,0.1), 0 12px 36px rgba(0,0,0,0.17), 0 2px 7px rgba(0,0,0,0.09)` | `0 0 0 0.5px rgba(255,255,255,0.09), 0 14px 40px rgba(0,0,0,0.5), 0 2px 8px rgba(0,0,0,0.3)` | Unified elevation shadow for all floating chrome |
| `--flag` | `#d3252e` | `#d3252e` | Bookmark ribbons, active bookmark icon, destructive `.btn.red` |
| `color-scheme` | `light` | `dark` | Native scrollbar & form control harmony |

**Night-mode panel override (`body[data-night]`):**
```css
body[data-night] {
  --panel: color-mix(in srgb, var(--bg) 26%, #15120e);
}
```
This keeps floating chrome in warm dark charcoal when the room is dimmed under a candle, oil lamp, desk lamp, or fireside, preventing bright panels from dazzling the reader.

**Safe-area inset tokens (`:root`):**
- `--t: env(safe-area-inset-top, 0px)`
- `--b: env(safe-area-inset-bottom, 0px)`
- `--l: env(safe-area-inset-left, 0px)`
- `--r: env(safe-area-inset-right, 0px)`

**Permitted semantic / material accents (never invent new arbitrary UI accent colors):**
- `--flag` (`#d3252e`): Bookmark flags, `#rb-bookmark[aria-pressed='true']`, `#goto-flags`, `.chips .strip`, destructive delete confirmation buttons.
- `#34a853`: Active `.switch[aria-checked='true']` toggle background and typesetting progress underline `.styles [aria-busy] .pg::after`.
- `color-mix(in srgb, #ffc45c 85%, transparent)`: Active lamp shade fill on `#light-btn[data-on='true'] path`.
- `color-mix(in srgb, #f3b53c 42%, transparent)`: Search result match highlight (`.finds b`).
- Real data-driven swatches: 16 cloth colors (`CLOTHS` in `web/js/textures.js`), pen/pencil/marker ink colors (`web/js/ink.js`), and Kelvin blackbody / `DAYLONG` slider gradients (`web/js/ui-room.js`).

### 2.2 Wall Themes (`data-theme`) & `data-night` Adaptation (`web/js/palette.js`)

| Attribute | Wall Name | Base `--bg` | Base `--fg` | Derivation |
| :--- | :--- | :--- | :--- | :--- |
| `data-theme="light"` | **Plaster** *(default)* | `#e6e3db` | `#1a1917` | Warm museum plaster; bright daylight baseline |
| `data-theme="dark"` | **Black** | `#000000` | `#f4f4f0` | Pure black gallery; suppresses daytime ground shadow veil (`black = 1`) |
| `data-theme="color"` | **The colour of the book** | Dynamic | Dynamic | Computed by `themePalette(look)` (`web/js/textures.js`): deepens selected book's cloth hue to constant relative luminance `0.046` (blended toward warm grey-brown `hsl(28°, 17%)` when cloth saturation is low), paired with the book's gilt/light accent (`luminance > 0.3`) or lifted hue (`L = 0.78`) as `--fg` |
| `data-night` *(boolean attr)* | **Evening / Lamp Auto-Night** | `paint × lighting.evening` | `#f3e8d3` (warm cream) | Set automatically when target ink is dark (`r+g+b < 0.9`) and linear background luminance drops below `0.20` (with hysteresis releasing above `0.24`). |

- **Easing rates (`Palette.update()`):** Wall paint eases at `1 - exp(-dt * 7)` multiplied by `lighting.evening`; foreground ink eases at `1 - exp(-dt * 12)`. `<meta name="theme-color">` updates in lockstep with `--bg`.
- **Dark pages toggle (`#lp-dark`):** Sets `lighting.dark`, smoothly transitioning `lightUniforms.dusk` (`0 → 1`) as the book opens so pages render dark with light print without altering the physical room chrome rules.

---

## 3. Typography & Fonts

Four type families have **strictly separated, non-interchangeable roles**. All custom fonts are bundled locally in `web/fonts/` (zero external CDN requests) and explicitly pre-loaded in `web/js/main.js` (with `retryFailedFonts()` recovery) before canvas text renders.

| Family / Token | Files (`web/fonts/`) | Strict Permitted Usage | Forbidden Usage |
| :--- | :--- | :--- | :--- |
| **`--ui`** (System UI sans) | System native (`-apple-system, BlinkMacSystemFont, system-ui, 'Segoe UI', Roboto, 'Noto Sans', sans-serif`) | **Chrome controls only:** `body` base (`400 16px/1.3`), buttons, menus, inputs, `#panel` header `h2` (`20px 600`), section headings `h3` (`15px 600`), helper `.quiet` (`14px`), micro captions (`12–13px`), numeric counters (`font-variant-numeric: tabular-nums`) | Book titles, shelf titles, literary snippets, 3D shelf headings |
| **`--serif`** (`Folio Serif`) | `folio-serif.woff2` *(preloaded in `<head>`)*, `folio-serif-italic.woff2` | **Book & shelf titles and printed excerpts only:** `#bar-name` (`18px/38px`), `#find-what span` (`18px`), `.this-book h1` (`25px/1.16`), search snippets `.finds .w` (`16px/1.38`), note excerpts `.notes .w` (`16px/1.42`), ink scribble preview (`ui-ink.js`), stamped book covers & spines (`stamping.js`) | Buttons, form labels, menus, settings switches, popovers |
| **`Folio Display`** | `folio-display.woff2`, `folio-display-italic.woff2` | **Great 3D shelf titles only (`web/js/titles.js`):** Drawn behind the books on WebGL canvas (`34–132 px` responsive `em`). Selected book is upright (`1.0×`, full opacity); neighbours are italic (`0.6×`, `0.42` opacity dark ink / `0.56` light ink), morphing upright letter-by-letter (`smoothstep(-0.7, 0.7, vK)`) as a book moves to center, and parting upward/sideways as a book opens | DOM chrome, side panels, popovers |
| **`Folio Caps`** | `folio-caps.woff2` | **Small-cap lettering only:** Brass shelf/section edge cards (`web/js/shelfdeco.js`, `0.06em` tracking) and stamped spine/cover small-cap runs (`web/js/stamping.js`, `0.085em` tracking) | Body text, DOM chrome |

### 3.1 Arabic & Hebrew RTL Shaping Rules (`web/js/type/rtl.js`)

Offline typesetting (`web/js/type/`, bundled `arabic-r.bin` / `hebrew-r.bin`), spine stamping (`stamping.js`), and RTL books must preserve these exact rules:

1. **Script & Mark Detection:** `RTL` covers Hebrew and Arabic blocks (`/[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/`). Combining vowel/diacritic marks (`MARK`) attach to their preceding letter's `says` string so search and text extraction always yield clean logical Unicode text.
2. **Contextual Arabic Shaping (`seen(text)`):** Maps 42 base Arabic/Persian codepoints (`FORMS`) into Presentation Forms-B (`0xFE80..0xFEFC`, `0xFB56..0xFBFC`) across isolated (`+0`), final (`+1`), initial (`+2`), and medial (`+3`) forms based on adjacent joining capability, with mandatory Lam-Alef ligatures (`LAM` for `آ أ إ ا` → `0xFEF5..0xFEFC`).
3. **BiDi Ordering & Mirrored Punctuation:** Paired delimiters (`()`, `[]`, `{}`, `«»`, `<>`) mirror via `TURNED`. Characters emit right-to-left visually while embedded Latin words and numeric runs (`/[\p{Script=Latin}\d.,:/-]/u`) remain left-to-right.
4. **Whole-Book RTL (`meta.rtl`):** Reverses spread traversal, reverses `#panel` page thumbnail grid order (`ui-book.js`), displays `#goto-of` against `s.first`, and exposes a `"Read right to left"` switch in Details for multi-page non-text PDFs when closed.

---

## 4. Spatial Layout & Chrome Architecture

### 4.1 Z-Index Layering Stack

Every surface occupies a fixed, non-overlapping z-index band (`web/css/app.css`):

| `z-index` | Element | Role |
| :---: | :--- | :--- |
| `0` | `#stage` | Full-viewport fixed WebGL canvas (`inset: 0`, `touch-action: none`) |
| `1` | `.held` | Temporary freeze-frame canvas while re-typesetting an open book |
| `5` | `#empty` | Empty-library centered `+` circle & `Add a folder` pill |
| `10` | `#bar` | Top 3-column floating bar |
| `11` | `#tray`, `#tray-mini` | Bottom reading dock & minimized active-tool pip |
| `12` | `#finder`, `#flag-tip` | Centered search stepper pill & raised-bookmark label tip |
| `13` | `#picked` | Floating word-selection action pill |
| `20` | `.pop` | All anchored popovers (`#add-menu`, `#arrange-pop`, `#light-pop`, `#goto`, `#ink-pop`) |
| `30` | `#panel` | Unified left/right slide-over drawer |
| `40` | `#toast` | Bottom status / progress / file-offer pill |
| `50` | `#drop` | Full-viewport drag-and-drop veil (`inset: 12px; border-radius: 30px`) |

### 4.2 Top Bar (`#bar`) & Search Stepper (`#finder`)

- **Geometry:** `position: fixed; inset: 0 0 auto;` with `display: grid; grid-template-columns: 1fr auto 1fr; align-items: center;` and `padding: calc(var(--t) + 9px) calc(var(--r) + 12px) 0 calc(var(--l) + 12px); pointer-events: none;`.
- **Floating Capsules (`.cap`):** Two flex groups (`justify-self: start` in col 1; `grid-column: 3; justify-self: end` in col 3), `border-radius: 23px; pointer-events: auto`. Each `.ib` button is **`min-width: 46px; height: 46px; border-radius: 23px`** (`42px` min-width at `<= 640px`).
  - **On the shelf (`data-mode="shelf"`):** `.cap` has **no background and no shadow** — icons sit directly on the gallery wall for maximum calm.
  - **While reading (`data-mode="reading"`):** `.cap` receives `background: var(--panel); box-shadow: var(--lift)`.
- **Strict Button Inventory** (`.s` = shelf-only, `.r` = reading-only; `body[data-mode='shelf'] .r, body[data-mode='reading'] .s { display: none; }`):
  - **Left `.cap`:**
    1. `#rb-close` (`.r`, `left`) — Back to the shelf
    2. `#now-btn` (always, `index`) — All books (shelf) / Contents & notes (reading)
    3. `#find-btn` (always, `loupe`) — Search your books (shelf) / Search in this book (reading)
    4. `#sort-btn` (`.s`, `arrange`) — Arrange the shelf (`#arrange-pop`)
  - **Center (`#bar-name`):**
    - `height: 38px; padding: 0 18px; border-radius: 19px; max-width: min(44vw, 520px); font: 400 18px/38px var(--serif);` single-line ellipsis.
    - **On shelf:** Transparent (`background: none; box-shadow: none; color: var(--text2)`), shown only in bookcase mode (`group === 'shelves'`) to display the active shelf name; clicking opens its shelf panel.
    - **While reading:** Elevated `--panel` pill (`box-shadow: var(--lift)`) showing the open book's title; clicking opens `#panel` (`book` mode). Hidden on `<= 640px` while reading to prevent collision with `.cap` capsules.
  - **Right `.cap`:**
    1. `#rb-bookmark` (`.r`, `flag`) — Toggle bookmark (`color: var(--flag)` and solid path fill when `aria-pressed="true"`)
    2. `#type-btn` (`type`, hidden unless `meta.text`) — Open offline typesetter panel (`type` mode)
    3. `#details-btn` (always, `info`) — About this book (`details` mode)
    4. `#light-btn` (always, `lamp` + `#light-time`) — Light and room (`#light-pop`); fills lamp shade `#ffc45c` (85%) when `data-on="true"`, displays tabular minutes (`25′`) when candle burns
    5. `#add-btn` (`.s`, `plus`) — Add books (`#add-menu`)
    6. `#settings-btn` (always, `settings`) — Settings & How-to (`settings` mode)
    7. **Desktop Frameless Window Controls** (`body[data-custom-frame="true"]`, Tauri desktop only; `display: none` in web browsers): a subtle `1 × 18 px` `.win-sep` hairline followed by `#win-min` (`winMin`), `#win-max` (`winMax` / `winRestore`), and `#win-close` (`close`, muted `--flag` hover tint), each `min-width: 40px; height: 46px`. An invisible `#win-drag` strip (`height: calc(var(--t) + 55px)`, `z-index: 0` behind `.cap` and `#bar-name`) handles single-click window dragging and double-click maximize/restore. All window controls and `#win-drag` live inside `#bar`, so they auto-hide together during reading and slide back on top-edge hover.
  - When library count is `0` (and no `Recent` external files exist), `#details-btn`, `#now-btn`, `#find-btn`, and `#sort-btn` are `disabled` (`opacity: 0.3`).
- **Centered Search Stepper (`#finder`):**
  - Fixed top center (`top: calc(var(--t) + 9px)`, dropping to `calc(var(--t) + 62px)` on `<= 640px`), `width: fit-content; max-width: calc(100vw - 20px); border-radius: 23px; background: var(--panel); box-shadow: var(--lift);`.
  - Appears while an open book has an active search and `#panel` (`book` mode) is closed, hiding `#bar-name` while visible.
  - Contains `#find-prev` (`left`), `#find-what` (`46px` tall; `Folio Serif 18px` query + `14px tabular-nums` `i / total`; tapping reopens search panel), `#find-next` (`right`), and `#find-end` (`close`).

### 4.3 Bottom Reading Dock (`#tray`) & Minimized Tool Indicator (`#tray-mini`)

- **Geometry (`#tray`):**
  - Fixed bottom center (`left: 50%; bottom: calc(var(--b) + 10px); transform: translateX(-50%)`), **`height: 62px`**, `padding: 0 8px; border-radius: 24px; background: var(--panel); box-shadow: var(--lift);`. Visible only in `data-mode="reading"`.
- **Three Horizontal Groups:**
  1. **`.tray-pages`:**
     - `#rb-back` *(hidden unless jumped away)*: Return-to-finger pill (`background: var(--fill)`, `open` icon + page number where you were reading).
     - `#rb-prev` (`left`) & `#rb-next` (`right`): Single-page turn buttons.
     - `#rb-pages`: `min-width: 88px; height: 46px; border-radius: 14px; font-size: 17px; tabular-nums;` displaying `<left>–<right>` (or single page); clicking opens `#goto`.
  2. **`.tray-tools` (Standing 3D Physical Instruments):**
     - Container: `height: 62px; margin: 0 8px; clip-path: inset(-50px 0 0 0);` — clips cleanly at the bottom edge of the tray while letting active tips rise freely up to `50px` above the pill.
     - Five `50 × 62 px` buttons: `#rb-pen`, `#rb-pencil`, `#rb-yellow`, `#rb-pink`, `#rb-eraser`.
     - Each holds a `48 × 104 px` `<canvas>` (`left: 1px; top: 0`) dynamically recolored in **linear RGB light** (`drawTool()` in `web/js/ui-pictures.js`) from the dual-row Blender render sprite sheet `assets/ui/tray.webp` (top half: tool body with colored regions black; bottom half: specular/albedo reflectance mask multiplied by linear ink RGB and re-encoded to sRGB).
     - **Lift states & spring curve** (`transition: transform 0.26s cubic-bezier(0.3, 1.35, 0.5, 1)`):
       - **Resting:** `transform: translateY(13px)`
       - **Hover (`@media (hover: hover)`):** `transform: translateY(7px)` *(rises smoothly out of the tray)*
       - **Active (`[aria-pressed='true']`):** `transform: translateY(-17px)` *(drawn firmly upward above the tray lip)*
       - **First-use discovery hint (`.pulse`):** 3-cycle `@keyframes pulse` bobbing to `translateY(-25px)` (`0.7s ease-in-out 3`), played once per browser (`folio.hint.ink`).
       - **Contrast & dark adaptation:** Light mode applies `filter: drop-shadow(0 0 1.5px rgb(40 36 28 / 0.42))` so the white eraser separates from light trays; `data-theme="dark"` and `data-night` apply `filter: brightness(0.8)` to prevent glowing tools in dim rooms.
     - **Interaction:** Tap picks up / puts down tool; **420 ms press-and-hold** (`HOLD = 420`) or right-click picks up tool and opens `#ink-pop`.
  3. **`.tray-more`:**
     - `#rb-undo` (`undo`), `#rb-redo` (`redo`, hidden whenever both undo and redo are empty so `#rb-undo` never shifts sideways under the finger), and `#rb-mag` (`glass`, Reading Glass magnifier toggle).
- **Auto-Hide Chrome & `#tray-mini`:**
  - `#bar`, `#tray`, and `#tray-mini` share `transition: opacity 0.28s ease, transform 0.34s cubic-bezier(0.3, 0.9, 0.3, 1)`.
  - Entering hidden state (`body[data-mode='reading'][data-chrome='hidden']`):
    - `#bar`: `opacity: 0; pointer-events: none; transform: translateY(-14px);`
    - `#tray`: `opacity: 0; pointer-events: none; transform: translate(-50%, 18px) scale(0.94);`
    - Triggers: `3200 ms` idle (`pokeChrome`), `1800 ms` after pointer leaves `#bar`/`#tray`, immediate on page turn (`restChrome`) or stroke start (`writing`). Held visible while `chromeHeld()` is true (open panel/popover, pointer hovering chrome, or book opening/closing). Restored by tapping center of page, touching/hovering top (`< 70–80px`) or bottom (`< 90–110px`) edge, non-reading keys, or tapping `#tray-mini`.
  - **`#tray-mini`:** Fixed bottom center (`52 × 52 px`, `border-radius: 26px`, `bottom: calc(var(--b) + 8px)`), displays the active tool's canvas (`translateY(7px) scale(0.92)`). Normally hidden (`opacity: 0; transform: scale(0.6); pointer-events: none`). Appears **only** under `body[data-mode='reading'][data-chrome='hidden'][data-tool]` at `opacity: 0.92; transform: none; pointer-events: auto`. Tapping calls `pokeChrome(4200)`.
- **Narrow Viewport Adaptation (`@media (max-width: 640px)`):**
  - `#tray` spans `left: 8px; right: 8px; transform: none; justify-content: space-between; padding: 0 4px`.
  - `#rb-prev`, `#rb-next`, and `#rb-mag` hide (replaced by swipe/corner-turn and pinch zoom).
  - Tool buttons narrow to `42px` (or `35px` via `:has(#rb-back:not([hidden]), #rb-redo:not([hidden]))` when return-to-finger or redo appears).

### 4.4 Empty State (`#empty`)

- Centered fixed column (`inset: 0; gap: 22px; z-index: 5; pointer-events: none;`), hidden whenever book count `> 0` or `data-mode="reading"`.
- Contains **exactly two controls** floating over the 9 ghost spines:
  1. `#empty-add`: `104 × 104 px` circular button (`border-radius: 52px`) with `44 × 44 px` `+` icon (`var(--panel)` + `var(--lift)`).
  2. `#empty-folder`: `44px`-tall `.btn` pill (`border-radius: 14px`) reading `Add a folder` (`var(--panel)` + `var(--lift)`).

### 4.5 Floating Feedback Pills (`#toast`, `#flag-tip`, `#drop`)

- **`#toast`:** Centered pill at bottom (`bottom: calc(var(--b) + 26px)`, rising to `calc(var(--b) + 104px)` while reading with visible chrome), `border-radius: 23px; padding: 12px 20px; max-width: min(560px, calc(100vw - 40px))`. Carries a `3px` bottom progress bar (`#toast i`, width `calc(var(--p, 0) * 100%)`) and optional `.offer` inline `Save` button.
- **`#flag-tip`:** `44px`-tall pill (`border-radius: 22px`) positioned beside a tapped red bookmark ribbon (`10px` right of flag box, flipping left near screen edge); displays optional bookmark name + page label + `right` chevron.
- **`#drop`:** Full-screen drag-over target (`inset: 12px; border-radius: 30px; background: color-mix(in srgb, var(--panel) 78%, transparent); box-shadow: inset 0 0 0 3px var(--fill2)`) with a single centered `72 × 72 px` `+` icon.

---

## 5. Popovers & Unified Side Panel (`#panel`)

### 5.1 Popover Surface & `placePop()` Placement Contract

Every popover uses `.pop`: `position: fixed; z-index: 20; border-radius: 22px; padding: 14px;` (`.pop.menu` uses `6px`), `max-width: calc(100vw - 20px); max-height: calc(100vh - 90px); overflow: auto; overscroll-behavior: contain;`, animated in with `pop 0.17s ease-out` from `translateY(var(--from))`.

- **Mutual Exclusion:** Opening any popover in `POPS` closes all other popovers, updates `aria-expanded` on its trigger button, and dismisses on outside pointer-down or `Escape`.
- **Exact `UI.placePop()` Geometry (`web/js/ui.js`):**
  - Determine side by anchor button midpoint (`top = b.top < H / 2`).
  - **Top-bar popovers (`top === true`):**
    - `top = round(b.bottom + 9)px`, `bottom = auto`, `--from = -8px`.
    - `x = (b.left < W / 2) ? b.left - 4 : b.right - w + 4`, clamped to `[10, max(10, W - w - 10)]`.
  - **Bottom-tray popovers (`top === false`):**
    - `bottom = round(H - trayRect.top + (id === 'ink-pop' ? 26 : 10))px`, `top = auto`, `--from = 8px`. *(The `26px` clearance for `#ink-pop` keeps it floating cleanly above the `-17px` raised tool tip.)*
    - `x = b.left + b.width / 2 - w / 2`, clamped to `[10, max(10, W - w - 10)]`.

### 5.2 Anatomy of Every Popover

| ID | Trigger | Width / Layout | Exact Contents & Behavior |
| :--- | :--- | :--- | :--- |
| **`#add-menu`** | `#add-btn` | Auto (`.pop.menu`, `padding: 6px`) | 2 items (`min-height: 44px; border-radius: 14px`): `Files` (`file`) and `A folder, as a shelf` (`folder`). |
| **`#arrange-pop`** | `#sort-btn` | Auto (`padding: 8px`), 2-col `.cols` (1-col `<= 640px`) | **Group** radio menu (`None`, `Author`, `Letter`, `Status`, `My shelves`) + **Order** radio menu (`Added`, `Recently read`, `Title`, `Author`, `Colour`, `Size`, `Progress`, `Most marked`, `My order`; tapping active order reverses direction and swaps checkmark for `up`/`down` arrow). When `group === 'shelves'`, reveals `#ap-shelves` shelf list (counts, `up`/`down` reorder arrows, click to open shelf panel) + inline `New shelf` creation card. |
| **`#light-pop`** | `#light-btn` | `352px` | 1) `#lp-lights`: 3×2 grid of `82px` photographic `.pic` tiles (`assets/ui/lights.webp`: Candle, Oil lamp, Banker's lamp, Fireside, Sunny window, Rainy window; off tiles dimmed `brightness(0.8) saturate(0.7)`).<br>2) `#lp-more`: Only real physical controls for the selected burning source — Brightness (`Brightness`/`Wick`/`Dimmer`/`Fire`/`Sun`/`Daylight`), Kelvin blackbody warmth gradient (or `DAYLONG` sky gradient + clock-follow toggle for Sun), Liveliness (`Flicker`/`Flames`/`Breeze`/`Rain`), Candle sitting timer (`10 / 15 / 25 / 45` seg + live countdown + `+5`), and Left/Right side seg (`lampLeft`/`lampRight`).<br>3) `#lp-page`: Daylight slider (`DIM = [0.2, 1]`, only when no lamp burns) + `#lp-dark` (`moon` dark-pages toggle).<br>4) `.room`: Circular `34px` wall `.dot` swatches (`Plaster`, `Black`, `The colour of the book`) + shelf-only (`.s`) `42 × 34 px` photographic `.pic` board tiles (`assets/ui/boards.webp`: `None`, `Painted`, `Oak`, `Glass`). |
| **`#goto`** | `#rb-pages` | `min(560px, calc(100vw - 24px))` | 1) `.goto-track`: Page range slider overlaid with `#goto-flags` (`3 × 10 px` `--flag` bookmark ticks).<br>2) `.goto-num`: `66 × 40 px` numeric jump input (clears to placeholder on focus) + `/ <total>` label.<br>3) `.goto-own`: `"Printed on this page"` `66 × 36 px` input to calibrate printed folio numbering. |
| **`#ink-pop`** | Hold/right-click `#tray [data-tool]` | `332px` (`26px` above `#tray`) | 1) `#ip-preview`: `72px`-tall live 2D canvas stroke preview drawn with `makeStroke`/`drawStroke` over Greek `Folio Serif` sample lines on `#eeedea` paper (or eraser radius circle).<br>2) `.inks`: Circular `.dot` color swatches (5 pen, 3 pencil, 6 marker) + `reset` (`As it came`) button.<br>3) `.leads` (pencil only): 4-col grid (`2H`, `HB`, `2B`, `4B`), each with a live `40px` graphite scribble canvas.<br>4) Sliders: Thickness (tapered `.tk.wedge` track), Strength (opacity gradient for markers), Pressure (`press`), Steadiness (`steady`).<br>5) Marker footer: Tip seg (`chisel` / `round`) + `lines` snap-to-text toggle. |
| **`#picked`** | Hold & pick words (`z-index: 13`) | Auto flex row (`border-radius: 23px; padding: 0 3px`) | Positioned `22px` above selection box (or `26px` below if cramped), clamped `8px` inside viewport. 4 buttons: Copy (`copy`), Yellow mark (`24px` dot), Pink mark (`24px` dot), Find in this book (`loupe`). |

### 5.3 Unified Side Panel (`#panel`)

One single floating drawer (`<aside id="panel">`) serves all deep browsing, inspection, typesetting, and settings workflows:

- **Geometry:** `position: fixed; top: calc(var(--t) + 9px); bottom: calc(var(--b) + 10px); width: min(392px, calc(100vw - 20px)); border-radius: 26px; z-index: 30; background: var(--panel); box-shadow: var(--lift); overflow: hidden;`.
- **Slide-Over Motion:** `animation: panel 0.24s cubic-bezier(0.2, 0.9, 0.3, 1)` translating from `--from: ±24px`.
- **Strict Left vs. Right Assignment (`data-side`):**
  - **Left Slide-Over (`data-side="left"`, `left: calc(var(--l) + 10px)`) — Navigation & Reading Structure:**
    1. **`index` (All Books & Recent):** Live `.find` search bar in `.panel-head`, disk-backed `Recent` section for external PDF/EPUB files opened from the OS (with quick reopen, remove, or one-tap **Save to Library**), and a collapsible `.rows.books` library list showing proportional real-world mini cloth/leather spines (`spineSize()` scaled by `d.T` & `d.Hc`, `assets/ui/bindings.webp` multiply-blended over `--c`), title + author, `.ring` conic progress rings, and multi-select (`select` / `all` / bulk 2-step delete). External books opened directly also surface a quiet **Save to Library** action in reading details so the reader decides what belongs on the shelf.
    2. **`book` (Open Book):** Live full-text search `.find` with indexing progress bar `#f-way` and lazy `IntersectionObserver`-chunked `.finds` context snippets (`AT_ONCE = 120`); segmented tabs for `Contents` (hierarchical `d0–d3` outline), `Pages` (3-column lazy `.thumbs` with red `.flagged` ribbons), `Your notes` (chronological bookmarks with inline editable names, highlighted word excerpts with copy-all action, and cutout handwriting canvases), plus quick switch to `All books`.
  - **Right Slide-Over (`data-side="right"`, `right: calc(var(--r) + 10px)`) — Inspection, Craft & Settings:**
    3. **`details` (About This Book):** Uses `data-bare` transparent floating header (`.panel-head` solidifies with title and hairline border once `scrollTop > 12` sets `data-scrolled`). Hero `.this-book` cover canvas (`116px` tall) + `25px Folio Serif` title + progress `.meter` + open button. Shelf mode tabs: `Contents and marks` & `The book itself`; reading mode opens directly into `The book itself`: editable Title/Author/Shelf/Section `.card`, 8-column `.cloths` swatch grid (16 bookcloths), Cloth/Leather `.kinds` tiles + `All books` apply action, live `.covers` strip (PDF cover vs Stamped cover + 3 spine styles), Type link (if `meta.text`), RTL toggle (if closed multi-page PDF), per-book Paper editor + `Like the others` reset, file stats, PDF Export (`share`), and 2-step remove.
    4. **`type` (Offline Typesetter — `meta.text` books):** Header `reset` (`The style as it came`), 3-column `.styles` grid rendering live first-page PDF thumbnails of *this book* across 6 modern styles (`Novel`, `Essay`, `Modern`, `Classic`, `Study`, `Antique`) plus `Curiosities` historical sub-pane (`Papyrus roll`, `Minuscule`, `Gutenberg`, `Song print`, `Gold on indigo`, etc.), 3-column `.faces` CSS-masked typeface specimens (`assets/ui/faces.webp`), Size / Line spacing / Margins stepped sliders with default resting dots (`.tk i`), collapsible `Details` `<details>` switches, `New books too` default toggle, and sticky `#ty-sure` confirmation bar when the book already contains handwriting.
    5. **`settings` (Settings & How-To):** Segmented `Settings` / `How to` tabs. Settings houses library-wide Paper editor (7 photographic paper tiles + `Weight` logarithmic `20–300 g/m²`, `Tooth`, `Sheen`, `Shade`, `Age`, `Wear` sliders with paper-default resting ticks `.tk i` and snap-to-default magnetism `< 0.012`), `Wears as you read` & `Strong shine-through` switches, `New books` default binding tiles, Storage usage `.meter` + full ZIP Backup export/import (`keep`/`bring`). `How to` shows illustrated gesture diagrams (`.how`) and keyboard shortcut grid (`.keys`).
    6. **`shelf` (Shelf Editor):** Opened from `#bar-name` (bookcase mode), 3D brass shelf plate, or `#arrange-pop`: rename shelf, rename sections, assign books via `.checks` checkboxes, and 2-step shelf removal (books remain in library).

### 5.4 Mandatory 2-Step Safe Delete (`binRow` / `ask`)

Destructive deletions **never** open native `confirm()` dialogs or centered modal popups. Instead, every destructive action uses the inline `.confirm` row (`web/js/ui-panel.js`):
1. **Resting state:** Single neutral `.btn` showing `ICON.trash`.
2. **Armed state:** Clicking swaps it in place for two side-by-side equal-flex buttons:
   - Confirm: `.btn.red` (`background: var(--flag); color: #fff;`) displaying `ICON.trash` + `ICON.check` (plus selected count in `#bulk-confirm`).
   - Cancel: `.btn` displaying `ICON.close`.

### 5.5 Picture Swatch Tiles (`web/assets/ui/*.webp`)

| Sprite Sheet | Frames | Consumers | Active Ring |
| :--- | :---: | :--- | :--- |
| `assets/ui/lights.webp` | 6 | `#lp-lights` (`82px` tall) | `outline: 2.5px solid var(--fg); outline-offset: 2px` |
| `assets/ui/boards.webp` | 4 | `#lp-board` (`42 × 34 px`) | `2.5px solid var(--fg)`, `2px` offset |
| `assets/ui/papers.webp` | 7 | `.papers` (`4-col`, `aspect-ratio: 1.12`) | `2.5px solid var(--fg)`, `2px` offset |
| `assets/ui/skins.webp` | 5 | `.papers` (historical styles) & `.styles .pg` backdrop | `2.5px solid var(--fg)`, `2–3px` offset |
| `assets/ui/bindings.webp` | 2 | `.cloth` (`.books .sp`, `.cloths`, `.kinds`, live covers) via `mix-blend: multiply` over `--c` | `2.5px solid var(--fg)`, `2px` offset |
| `assets/ui/faces.webp` | 9 | `.faces i` (`44px` tall `currentColor` alpha mask) | `background: var(--fill)` on button |
| `assets/ui/tray.webp` | 4 × 2 | `.tray-tools canvas`, `#tray-mini canvas` (linear-light recolored) | Vertical lift (`-17px`), no border |

---

## 6. 3D Scene, Lighting & Motion Contract

### 6.1 Luminous Daylight Baseline & Camera Framing

- **Bright by Default:** Startup renders full daylight (`daylight = 1`, `room = null`, `dark = false`, `theme = 'light'` Plaster `#e6e3db`, `plank = 'none'`). Never default to a dark room or dim lighting.
- **Daylight Spectral Calibration (`web/js/roomlight.js`):**
  - Cool room dome fill: `DAY.dome = [0.485, 0.506, 0.533]`
  - Warm upper-left window key: `DAY.key = [0.741, 0.7035, 0.643]`, direction `KEY = normalize(-0.6, 0.42, 0.72)` rotated by `READ_PITCH`.
  - Calibrated so a flat white sheet integrates to `1.0`, graded by `EXPO = vec3(1.081, 1.061, 1.056)` + `folioEase()` shoulder rolloff above `0.84` + `folioAdapt()` highlight eye adaptation + `1/255` blue-noise/hash dither (`folioHash`) in `web/js/bookmats.js`.
- **Camera & Renderer (`web/js/main.js`):**
  - `THREE.PerspectiveCamera(18° FOV, aspect, 1, 1200)`, pixel ratio capped at `min(devicePixelRatio, 2)`, `SRGBColorSpace`, antialiasing enabled.
  - Framing sizes closed books to **`64%`** of viewport height with visual center **`51.5%`** from top, guaranteeing neighboring volumes remain visible (`minW = 34` landscape, `27` portrait).
  - Renderer clears directly to `palette.bg` (`alpha = 1`) before scene render so every pixel leaves WebGL finished with zero browser alpha-compositing clipping.
  - Demand-driven render loop (`dirty` counter): `0 fps` at rest; animated flames/rain run at `30 fps` (automatically throttling to `15 fps` when frame strain exceeds `0.5`).

### 6.2 Analytical Soft Shadows & Mirror Sheen (`web/js/stage.js`)

Your Ketab uses **zero traditional shadow maps**. Instead, `Stage` evaluates exact analytical lighting over up to `MAX = 24` upright book/board/lamp bounding boxes in a dual-target `HalfFloatType` quarter-resolution offscreen pass (`fine` at `width / 4`, dynamically halving to `coarse` at `width / 8` when `stage.rushing` during rapid scrolling):

1. **16-Slice Sky Ambient Occlusion (`hide()` / `skyLeft()`):** Divides the hemisphere into 16 azimuth slices (`SLICE = π/16`) so adjacent books never double-occlude the same sky sector; includes contact-line occlusion (`touch`) at book bases.
2. **4-Strip Area-Light Shadows (`covers()`):** Computes smooth analytical penumbrae from the daylight window (`keyDir`), candle (`flameP[0]`), and room light (`flameP[1]`), plus crisp full-resolution analytical lamp-foot occlusion (`underSole`, `pastRims`).
3. **Gallery Cyclorama Sweep:** When `plank === 'none'` and `mode === 'row'`, the ground curves seamlessly upward into the wall (`SWEEP = 17` units behind spine plane, `BEND = 11` smooth normal curve).
4. **Satin Fresnel Mirror Sheen (`outMirror`):** Grazing-angle reflection (`pow(1 - abs(v.y), 5.0)`) mirrors book cloth colors softly onto the gallery sweep (`mirror = 0.6`, tight cone `0.06/0.05`) or wood/painted plank (`mirror = 1.0`, softer cone `0.14/0.10`).
5. **Veil Compositing:** Laid over `palette.bg` with cool shadow shift (`vec3(0.95, 1.0, 1.06)`) using custom premultiplied veil blending (`OneFactor`, `OneMinusSrcAlphaFactor`). Fades smoothly out (`stage.strength: 1 → 0`) as a book opens onto the reading table.

### 6.3 Physical Spring Curves & Curved Turning Leaves

All spatial motion uses physical critically-damped springs (`smoothDamp()` in `web/js/anim.js`), timed cubic/sine envelopes, and real paper dynamics — never linear slides or abrupt snaps:

- **Shelf Motion (`web/js/shelf.js`):**
  - Horizontal shelf tracking: `smoothTime = 0.06s` (dragging), `0.22s` (gliding), `0.12s` (settling); face-out book pulls forward `FACE_PULL = 5` units (`SHELF_Z = -36`, `SPINE_GAP = 0.36`, `FACE_GAP = 0.7`, `SECTION_GAP = 2.6`).
  - Book face-out yaw (`π/2 → 0`): `smoothTime = 0.36s` (gliding), `0.12s` (dragging), `0.20s` (settling).
  - **Spines until chosen:** the shelf opens on its first shelf symmetrically centered (`Math.min((n - 1) / 2, 6)`) with every book a spine (`Shelf.revealed = false`, `selected = -1`); horizontal scrolling or dragging across spines keeps them spine-out without flipping a book face-out. A book turns face-out only when explicitly chosen (`select`), near visible covers (`reach = 4.5`) pre-stamp gently across frames so any clicked spine turns already finished, and `goToRow` turns the shelf left back to spines. A turn in progress keeps the loop awake (`|yaw − target| > 1e-4`), so the idle nap cannot leave a cover half-open.
  - Bookcase vertical row switch (`ROW_SPACING = 24.5`): `smoothTime = 0.26s`.
  - Arrangement reflow glide: exponential decay `exp(-dt * 5.5)`.
- **Open / Close Choreography (`web/js/reader.js`):**
  - **Open:** Lift off shelf `0.42s` (`easeOutCubic`) → travel to reading pose `0.30s..1.45s` (`easeInOutCubic`) → covers open `0.45s..1.45s` (`easeInOutSine`) → shelf neighbors part `0.15s..1.15s` (`easeInOutCubic`). Opens `3` leaves short (`OPEN.short = 3`) so the final leaves turn naturally to your place once covers land.
  - **Close:** Covers shut `0.60s` (`easeInOutCubic`) → return travel `0.24s..1.04s` (`easeInOutCubic`) → settle into slot `0.97s..1.42s` (`easeOutCubic`) → shelf gap closes `0.35s..1.25s`; completes at `1.47s`.
- **Curved Turning Leaves (`web/js/turning.js`, `web/js/bend.js`):**
  - Hinged gutter cross-section chain resting on stack height curves (`tops`) with progressive edge bend (`s^1.6`) and conical corner-peel roll (`PEEL.tilt = 0.55 rad`, `cone = 0.9`, `depth = 2.2 cm`) that unrolls across vertical (`SWAP = 0.16`).
  - Tapped turn duration `TURN = 0.82s` (scaled `0.88×..1.2×` by paper lightness `airy`), up to `MOST = 4` airborne leaves staggered by `APART = 0.055s`. Jumps over `> 3` spreads turn together as a cohesive arched page block (`web/js/jump.js`).
  - **240 Hz Sub-Stepped Free-Edge Spring (`TIP`):** Natural frequency `w0 = 21 rad/s * ring`, damping `zeta = 0.28`, angular-acceleration lag (`inertia = 0.012`), air drag (`0.045`), gravity droop (`0.13 * sag`), stack bounce restitution (`0.25`), plus lightweight sheet flutter (`FLUTTER = 0.045` when `airy > 0.8`).
  - **Tactile Catch & Hover Peel:** Mouse edge hover lifts the corner smoothly (`PEEL.hover = 0.55`, `smoothTime = 0.12s`). Touching an airborne leaf brakes all airborne leaves (`brake = 0.05s` after `60ms` delay) and blends into direct finger control over `0.25s`. Every page turn sends an air gust (`lighting.gust()`) that deflects burning flames.

### 6.4 Micro-Fiber Paper Relief (`web/js/papermaps.js`, `web/js/paper.js`)

- **7 Mill-Calibrated Papers (`PAPER_ORDER`):** `wove` *(Book wove — default baseline: `100 gsm`, bulk `1.64`, caliper `164 µm`, tint `#e9e8e4`, roughness `0.86`, opacity `0.95`)*, `bright`, `antique`, `laid` *(with laid/chain lines & deckled edge)*, `bible` *(36 gsm, translucent, gilt edge)*, `news`, `coated`.
- **5 Historical Skins (`SKINS`):** `papyrus`, `parchment`, `bamboo`, `letter`, `indigo` *(gold print on indigo)* — each paired with a `*-skin.webp` color sheet.
- **GPU Relief Maps (`PaperMaps`):** Synthesizes packed height assets (`web/assets/paper/*.webp`) once per type into three seamless tiled mipmapped targets:
  1. `near` (`1024 × 1024`, `6.4 cm` tile): fine micro-fiber normal tilt (RG) + fiber height (B).
  2. `far` (`512` / `1024` w/ flecks / `2048` skins, `20.5 cm` tile): macro sheet tilt (RG), pulp formation cloudiness (B), shives/flecks (A).
  3. `cockle` (`256 × 256`, `19 cm` grain-aligned multi-octave waves): slow drying undulation scaled by `wear` and `age`.
- **Optical & Mechanical Coupling:** Kubelka-Munk opacity & recto-verso print show-through (`seenThrough()`), ink soak & letterpress deboss (`press`), caliper-driven 3D book thickness (`calRel`), stiffness/mass page-turn physics (`flex`, `sag`, `airy`, `ring`), and progressive handling wear/aging (`web/js/years.js`).

---

## 7. Strict Invariants ("Never Break These")

Every future pull request, agent, feature addition, or optimization **must** verify all ten invariants before merging:

- [ ] **1. No Extra Top-Bar Buttons or Branding:** `#bar` stays strictly a 3-column grid (`1fr auto 1fr`) with two `46px` `.cap` capsules (trailing desktop-only `40px` min/max/close controls on frameless Tauri builds) and `#bar-name`. Never add a logo, app title banner, profile badge, menu bar, or unrequested toolbar icons.
- [ ] **2. No Footers, Status Bars, or Persistent Reading Overlays:** Never add a bottom status bar, permanent page counter, or docked sidebar. Reading chrome (`#bar`, `#tray`) **must** auto-hide (`data-chrome="hidden"`), leaving at most `#tray-mini` when a tool is held.
- [ ] **3. Zero Hardcoded UI Colors Bypassing `--bg` / `--fg`:** Never hardcode white/black/grey backgrounds, borders, or text colors on chrome elements. Always use `--bg`, `--fg`, `--panel`, `--raised`, `--fill`, `--fill2`, `--text2`, `--lift` (and semantic `--flag` / `#34a853`). Verify every new component across `light`, `dark`, `color` (saturated & dark cloth), and `data-night` (candlelit) states.
- [ ] **4. Empty-by-Default Gallery Room on Startup:** Never bundle or seed sample books, never show onboarding modals or empty-state prose, and never default `plank` to wood/painted/glass. Startup with 0 books **must** display the `#e6e3db` Plaster gallery sweep, 9 ghost spines, and only `#empty-add` (`+`) + `#empty-folder` (`Add a folder`).
- [ ] **5. No New Modals, Popups, or Browser Dialogs:** Never use `window.alert`, `window.confirm`, `window.prompt`, or centered modal backdrops. Fit all new UI into `#panel` (left for navigation/reading structure, right for inspection/settings), `.pop` (anchored via `placePop()`), `#toast`, or inline 2-step `.confirm` delete (`trash → trash+✓ / ✕`).
- [ ] **6. Strict Typography & RTL Discipline:** System UI sans (`--ui`) for chrome controls only; `Folio Serif` (`--serif`) for book/shelf titles and text excerpts only; `Folio Display` for 3D shelf titles only; `Folio Caps` for brass shelf labels and spine/cover small caps only. Preserve full Arabic/Hebrew contextual shaping (`web/js/type/rtl.js`) and `meta.rtl` directionality.
- [ ] **7. Physical Specimens Over Text Labels:** Keep photographic sprite tiles (`assets/ui/*.webp`), live canvas tool renders (`tray.webp`), live ink scribbles, and live first-page typeset renders intact. Never degrade physical swatch pickers into plain text `<select>` dropdowns. Keep all SVG icons `24 × 24`, `stroke-width: 1.75`, `currentColor`, with `aria-label` and `title`.
- [ ] **8. Preserve Bright Daylight, Analytical Shadows & Paper Relief:** Never make dark mode the default, never replace `stage.js` analytical shadows/mirror sheen with jagged shadow maps, and never disable or flatten `papermaps.js` micro-fiber paper relief or `wove` default calibration.
- [ ] **9. 100% Visual & Motion Parity Under Shortcuts & Optimizations:** Performance work, desktop/Tauri bridges, and keyboard shortcuts **must** preserve 100% of visual appearance, pixel dimensions, `smoothDamp` spring curves, 240 Hz page-tip physics, and reading ergonomics. Reading navigation keys must stay in `READING_KEYS` so they never flash chrome over text, and `@media (prefers-reduced-motion: reduce)` must remain intact.
- [ ] **10. Fully Offline & Self-Contained Assets:** Never introduce external CDN scripts, remote fonts, or cloud asset URLs. All fonts, UI sprites, paper relief maps, bindings, light textures, and offline typesetter packs must resolve locally from `web/`.
