# PDR Logic — Hail Damage Report

### ▶ [Open the live app](https://yanalayashwanthreddy.github.io/PDR-logic-report/)

Tap the damaged panels on a top-down diagram of the car, record the dents, size and severity
on each, and submit. The diagram doubles as the report: every selected panel carries its dent
count and is tinted by severity, so the shape of the storm reads at a glance — on screen and
on the printed PDF.

Runs in the browser. No install, no build step, no dependencies, no backend.

| Scoping a car | The submitted report |
| --- | --- |
| <img src="docs/screenshot-form.png" alt="The form on a phone: vehicle fields two-up, and a top-down car diagram with the hood, roof and left front door selected and tinted by severity, each showing its dent count" width="380"> | <img src="docs/screenshot-summary.png" alt="The submitted report: vehicle line, the damage map with a severity legend, headline totals of 211 dents across 5 panels, and a per-panel detail table" width="380"> |

For the use cases it's built around and the reasoning behind every decision, see
[DESIGN.md](DESIGN.md).

## Running it

Or locally — no install, no build, no server:

```bash
open index.html          # macOS
# or just double-click the file
```

Optionally serve it (identical behaviour):

```bash
python3 -m http.server 8000   # then visit http://localhost:8000
```

## What it does

**Vehicle information** — Year (dropdown, 1981 → next model year), Make, Model, Color, and an
optional VIN that is validated if filled in (17 characters, excluding I/O/Q).

**Panel damage** — a top-down diagram of the car is the selection surface. Tap a panel to add
it; the dent count you enter is drawn back onto that panel, so the car doubles as a running
summary of the walkaround. All 11 panels from the brief are there: Hood, Roof, Left/Right
Front Door, Left/Right Rear Door, Trunk/Deck Lid, Left/Right Quarter Panel, Left/Right
Fender. Selecting a panel reveals a card to record:

- A dent count per coin size — Dime, Nickel, Quarter, Half Dollar, Oversized, each with its
  diameter in mm underneath. Blank means zero, so two sizes filled and three left alone is
  normal. The panel total is 1–500.
- The average dent size is *derived* from that distribution, as the modal size, rather than
  guessed at. 20 dime dents and 4 half-dollar hits averages Dime, not Quarter.
- Severity — Light / Moderate / Heavy
- Photos — up to 4 per panel, optional. Pictures are downscaled in a canvas (longest edge
  1000px, JPEG) before being stored, so a full report still fits in a draft and prints
  sensibly. Thumbnails can be removed individually.

A running total of panels and dents sits at the end of the form, next to the Submit button.

**Submit** — validates everything, then shows the report, in the order someone reading it
needs: the vehicle line, the damage map with its severity legend, two headline figures (total
dents and panels affected) with worst severity and largest dent size as their qualifiers,
then the per-panel detail table, then the photos grouped and captioned under the panel they
belong to. Photos are kept in the printed PDF. The JSON payload a real API call would POST is
logged to the console.

## Notes on the build

- **No backend.** `onSubmit` in [`app.js`](app.js) builds the payload and logs it to the
  console; the `fetch` call that would replace it is marked with a comment.
- **No framework.** One state object is the source of truth, and the DOM is a reflection of
  it. Rendering is done with template strings, and any user-entered value is escaped
  before it reaches `innerHTML`.
- **Data-driven.** The panel list, dent sizes and severities are arrays at the top of
  `app.js`. Adding a panel is a one-line change — the cards, validation and summary all
  follow automatically.
- **The car is numbers, not artwork.** `PANEL_SHAPES` gives each panel four corner points and
  a corner radius; `roundedPolygon()` turns those into path data at boot. Reshaping the car
  means editing coordinates — there is no hand-authored `d` attribute in the project.
- **Draft recovery.** The in-progress report is saved to `localStorage` on every keystroke,
  so an accidental refresh doesn't lose a half-finished walkaround. Restored drafts are
  re-validated against the reference lists before they touch state. A draft holding the old
  single-count shape converts silently — the count moves into the bucket the tech chose, which
  round-trips exactly. One from before the coin standard can't: its size maps to no bucket, so
  the counts are cleared and a notice names the panels. Guessing a bucket would be inventing
  estimate data.
- **Accessible errors.** Messages are tied to their fields with `aria-describedby`, invalid
  fields are flagged with `aria-invalid`, and submitting with problems moves focus to the
  first one. A single polite live region above the form carries one headline — *Can't submit
  yet — 4 problems to fix* — rather than each of a dozen slots announcing itself. Content
  that is present but malformed — a bad VIN, an out-of-range dent count — is flagged as soon
  as the field is left; fields that are merely still empty aren't nagged about until submit.
- **Three panels minimum.** A report scoping fewer isn't a hail claim. The error belongs to
  the diagram rather than to a field, and it names how many more are needed.
- **The diagram is a heat map.** Each selected panel is tinted by its severity — one hue
  deepening, so it orders by luminance rather than implying good/bad, and survives
  greyscale. A panel tapped but not yet scored is outline-only, so it can't pass for a
  scored one. In print the ramp becomes hatch density. Both diagrams carry a legend.
- **The summary is the artifact.** Vehicle identity, then the damage map, then two headline
  figures, then the per-panel table. Severity is encoded once — on the car — and appears as
  plain text everywhere else, so nothing contradicts the legend.
- **The printed report carries the damage map.** It sits with the vehicle details at the
  top, sized in inches rather than whatever the screen produced, and never splits across a
  page. Selection survives a black-and-white printer through a hatch pattern, a heavier
  stroke and black ink — not fill colour, which greyscale flattens.
- **One self-hosted font.** Inter as a single variable `woff2` in `fonts/`, no CDN, so it
  works with no network. Numbers use tabular figures everywhere they appear, so a dent count
  doesn't change width as it's typed. Ships with its OFL licence.
- Works in light and dark mode, on phone and desktop, and prints to a clean PDF.

## Files

| File | Purpose |
| --- | --- |
| `DESIGN.md` | Use cases, design decisions and their trade-offs |
| `index.html` | Page structure — vehicle fields, panel container, summary view |
| `styles.css` | Design tokens, layout, light/dark themes, print styles |
| `app.js` | Reference data, state, rendering, validation, submission |
| `fonts/` | Inter variable woff2 and its OFL licence |
| `docs/` | README screenshots |
