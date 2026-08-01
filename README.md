# PDR Logic — Hail Damage Report

A browser form for auto body shops to scope hail damage on a vehicle, panel by panel,
and submit it to PDR Logic for review and estimating.

## Running it

No install, no build, no server:

```bash
open index.html          # macOS
# or just double-click the file
```

Optionally serve it (identical behaviour, but clipboard copy works everywhere):

```bash
python3 -m http.server 8000   # then visit http://localhost:8000
```

## What it does

**Vehicle information** — Year (dropdown, 1981 → next model year), Make, Model, Color, and an
optional VIN that is validated if filled in (17 characters, excluding I/O/Q).

**Panel damage** — all 11 panels from the brief: Hood, Roof, Left/Right Front Door,
Left/Right Rear Door, Trunk/Deck Lid, Left/Right Quarter Panel, Left/Right Fender.
Toggle a panel on to record:

- Number of dents (1–100)
- Average dent size — Small / Medium / Large / Oversized, labelled with the coin sizes
  estimators actually work from (dime, nickel-to-quarter, half dollar, larger)
- Severity — Light / Moderate / Heavy

A running total of panels and dents sits in the sticky footer.

**Submit** — validates everything, then shows a summary: vehicle line, a per-panel table,
totals (panel count, total dents, largest dent size, worst severity), and the exact JSON
payload a real API call would POST.

## Notes on the build

- **No backend.** `onSubmit` in [`app.js`](app.js) builds the payload and logs it to the
  console; the `fetch` call that would replace it is marked with a comment.
- **No framework.** One state object is the source of truth, and the DOM is a reflection of
  it. Rendering is done with template strings, and any user-entered value is escaped
  before it reaches `innerHTML`.
- **Data-driven.** The panel list, dent sizes and severities are arrays at the top of
  `app.js`. Adding a panel is a one-line change — the cards, validation and summary all
  follow automatically.
- **Draft recovery.** The in-progress report is saved to `localStorage` on every keystroke,
  so an accidental refresh doesn't lose a half-finished walkaround.
- Works in light and dark mode, on phone and desktop, and prints to a clean PDF.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page structure — vehicle fields, panel container, summary view |
| `styles.css` | Design tokens, layout, light/dark themes, print styles |
| `app.js` | Reference data, state, rendering, validation, submission |
