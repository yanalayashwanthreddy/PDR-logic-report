# PDR Logic — Hail Damage Report

### What this is, who it's for, and why it's built this way

This document covers the reasoning behind the build. For setup and a feature list, see
[README.md](README.md).

---

## 1. The problem

After a hail storm, a body shop has to describe damage to someone who cannot see the car.
That description drives the estimate, the insurance conversation, and how many technician
hours get scheduled. Today that handoff usually happens through some combination of a phone
call, a photo dump, and a handwritten sheet.

Three things go wrong with that:

- **The description is inconsistent.** "Roof is pretty bad" means different things to
  different estimators. Paintless dent repair is priced from *counts and sizes*, not
  adjectives, so a vague report has to be re-done or guessed at.
- **Detail gets lost between the car and the desk.** A walkaround happens outside, on a
  phone, often in a hurry. Anything not captured at the vehicle gets reconstructed from
  memory later — or not at all.
- **Incomplete reports round-trip.** A submission missing a dent count or a severity comes
  back as a phone call the next day, which delays the estimate.

This tool exists to make the structured version of that report the *easy* path: fast enough
to fill in at the car, strict enough that a submitted report is always complete.

## 2. Who uses it, and when

The user is a shop estimator or technician doing a walkaround — usually on a phone or
tablet, standing next to the vehicle, often outdoors with gloves on. The receiving end is
whoever at PDR Logic prices the job.

**Storm intake.** A hail event brings in dozens of vehicles in a few days. Each one needs a
consistent scope, quickly. The form is built around this case: the panel list is fixed and
always visible, so the same eleven panels get considered on every car, in the same order,
and nothing is silently skipped.

**Single-vehicle scoping.** One customer, one car, one report. The running panel and dent
totals at the bottom of the form give a sanity check before submitting — 3 panels and 240
dents is a very different job from 3 panels and 12, and the totals make that obvious before
it reaches an estimator.

**Documenting condition with photos.** Up to four pictures per panel, attached to the panel
they belong to rather than dumped in one pile. The value is in the association: "these four
photos are the roof" survives the handoff in a way that a camera roll does not.

**Producing a paper trail.** The summary prints to a clean PDF — for the customer file, the
insurer, or a physical job jacket. Photos are kept in the print output; the developer-facing
JSON is not.

**Getting interrupted.** A walkaround gets interrupted constantly. The draft saves to
`localStorage` on every keystroke, so a locked phone, a dropped connection, or an accidental
refresh doesn't cost a half-finished report.

## 3. What was built

A single-page browser form in three files, no build step and no dependencies. Open
`index.html` and it runs.

**Step 1 — Vehicle.** Year (dropdown, 1981 → next model year), Make, Model, Color, and an
optional VIN.

**Step 2 — Panel damage.** All eleven panels. Toggling one on reveals dent count (1–500),
average dent size, severity, and an optional photo picker. A badge on each panel row recaps
what's been entered so the state of a long form is readable at a glance.

**Submit.** Validation runs first; if it passes, the report renders as a summary — vehicle
line, per-panel table, totals, a photo gallery grouped by panel, and a report ID. From there:
back to edit, print/save PDF, or start a new report.

| File | Contains |
| --- | --- |
| `index.html` | Page structure — vehicle fields, panel container, summary view |
| `styles.css` | Design tokens, layout, light/dark themes, print rules |
| `app.js` | Reference data, state, rendering, validation, submission, drafts |

`app.js` is organised in seven numbered sections, listed in a header comment at the top of
the file.

## 4. Why it's built this way

### No framework, no build step

The brief is browser-only with no backend. A React/Vite setup would mean a reviewer runs
`npm install` before seeing anything, and would ship a toolchain larger than the app it
builds. Plain HTML, CSS and JS keeps the whole thing readable end to end and makes "open the
file" a real instruction.

**Trade-off:** rendering is manual template strings rather than declarative components. At
this size that's a fair trade; past a few more views it would stop being one.

### One state object is the source of truth

Everything the user types lives in a single `state` object. The DOM only ever *reflects*
that state — nothing reads values back out of inputs to find out what's set.

This is the decision the rest of the file leans on. Validation reads state, not the DOM, so
it's a pure function that could be unit tested without a browser. The submit payload is
built from state, so it can't disagree with what validation just checked. Draft save is
`JSON.stringify(state)`, and draft restore is one function that pushes state back into the
DOM.

### The domain lives in three arrays

`PANELS`, `DENT_SIZES` and `SEVERITIES` at the top of `app.js` generate the panel cards, the
dropdowns, the validation messages and the summary. Adding a twelfth panel is a one-line
change.

Ranking uses those arrays too: "worst severity" and "largest dent size" are computed from
array *order* rather than a separate lookup table, so there's no second copy of the ordering
to drift out of sync. (The ordering is therefore load-bearing — that's noted in the code.)

### Sizes are coins, not adjectives

The sizes *are* the coins — `Dime`, `Nickel`, `Quarter`, `Half Dollar`, `Oversized` — each
labelled with its diameter. PDR estimators size dents against coins and hail matrices are
organised that way, so using the trade's own vocabulary removes a translation step and makes
two different people more likely to record the same dent the same way.

An earlier version kept abstract `Small`/`Medium`/`Large` values and put the coins in the
label text. That was a half-measure: the value that reached the payload still had to be
translated back into a coin by whoever priced the job. The stored value is now the coin
itself, and the millimetre figure in the label is display only.

### Counts by size, and an average that is computed

Hail doesn't fall in one size. A hood with 20 dime dents and 4 half-dollar hits used to be
recorded as "24 dents, average Quarter" — indistinguishable from a hood with 24 genuinely
quarter-sized dents, which is a different repair. The distinction was lost the moment the
tech picked an average. Each panel now carries a count per coin size, and the average is
derived.

**Derived as the mode, not a mean.** The average size is the coin most of the dents actually
are. A count-weighted mean of the positions would call that 20-dime hood a *Nickel* — a size
that isn't on the car at all. The mode says Dime, which is what a tech looking at the panel
would say. Ties go to the larger size, so a 12/12 split is not rounded down into understating
the repair.

**Blank means zero.** Nothing is pre-filled. A tech enters two sizes and leaves three alone,
which is what a real walkaround looks like.

**The grid is five columns because the measurements said it could be.** At 360px a panel card
is 270px inside — not the 328px the diagram gets, which is bled. Five columns at a 4px gap
land on 50.8px each, and dropping the inline padding to 4px leaves 40.8px for a three-digit
count that needs 29. Two of the five coin names don't fit that column, so `DENT_SIZES` carries
an `abbr` for those two only; the full name is still what a screen reader announces. The
millimetre figure sits under its own column rather than in a caption, because a caption
listing all five wraps to two rows at this width and makes the reader match a list to a row.

Removing the average-size select paid for the grid: a panel card is 368px rather than 403px.

**Old drafts convert without a notice.** `{ dentCount: 24, dentSize: "Quarter" }` becomes
`{ Quarter: 24 }` — a faithful reading, since the tech asserted those dents averaged Quarter,
and it round-trips exactly: the mode of the converted shape is the size they picked. Nothing
they recorded changes, so there is nothing to tell them. A draft from *before* the coin
standard is the one case that can't convert: its size maps to no bucket, so the count is
cleared and the existing notice asks for it again. Guessing a bucket is precisely what this
change exists to stop.

### The car is the panel picker

Selection happens on a top-down diagram of the vehicle rather than a list of eleven
checkboxes. Top-down is the domain-correct view: hail falls from above, so the hood, roof and
deck lid — exactly the panels a side profile hides — are the ones that matter most. It also
maps one-to-one onto the panel list with no left/right view to toggle between.

Two consequences worth stating. The card for a panel only exists once that panel is selected,
so the form is as long as the damage rather than always eleven cards deep. And the dent count
is drawn back onto the panel it belongs to, which turns the diagram into a running summary of
the walkaround — a glance says "roof 40, hood 24, both quarters" without scrolling anything.

The geometry is data, not artwork: `PANEL_SHAPES` holds four corner points and a corner radius
per panel, and `roundedPolygon()` generates the path at boot. That keeps the reference-array
rule intact — a panel with no entry simply doesn't appear on the car — and means reshaping the
vehicle is editing coordinates rather than redrawing paths. Glass, wheels and lights come from
the same kind of table and are `pointer-events: none`, so they can never swallow a tap meant
for a panel.

**Trade-off:** the SVG group is now the only control for selection. Keeping a parallel
checkbox would have been a second control for one boolean, which reads to a screen reader as
two separate "Hood" checkboxes. The cost is that the diagram must carry its own keyboard
support and its own focus ring, since a browser outline on an SVG group is usually invisible.

### Validation is strict, but times its complaints

Everything required is required, and a submitted report is always complete. But *when* a
complaint appears matters as much as whether it's correct:

- Content that is **present but malformed** — a 14-character VIN, a dent count of 900 — is
  flagged as soon as you leave the field. That's the moment you can still fix it easily.
- Content that is **merely still empty** waits until submit. Ticking a panel auto-focuses
  the dent count; tabbing straight out of it to tick the next panel shouldn't produce an
  error for a field you were always going to come back to.

The VIN rule is the real one: exactly 17 characters, with I, O and Q excluded because they
would be indistinguishable from 1 and 0 on a stamped plate. VIN is optional overall, since
it often hasn't been pulled at walkaround time — but if it's entered, it has to be a real VIN.

Panel errors accumulate into one message per panel ("Hood needs a dent count and a severity")
rather than three separate complaints.

### Accessibility is part of the validation design, not a coat of paint

Error messages are tied to their fields with `aria-describedby`, invalid controls carry
`aria-invalid`, and submitting with problems moves focus to the first invalid control — so a
screen reader announces the field's label *and* its error together. Switching between form
and summary moves focus into the new view, rather than stranding it on a button that no
longer exists.

The practical reason: an error you can't perceive is the same as no error at all. A form
that silently refuses to submit is the worst possible outcome for the person filling it in.

**One announcement, not twelve.** Every error slot used to be a permanent `role="alert"`.
That reads well with one bad field and badly with eight: a failed submit queued a dozen
announcements and then repeated the first one when focus landed on it. The per-field messages
are passive text now — a screen reader reaches them through `aria-describedby` when it gets
to the field they belong to — and a single polite live region above the form carries the
headline: *Can't submit yet — 4 problems to fix.* Polite rather than assertive, so it doesn't
talk over the first invalid field announcing itself. The headline hides again the moment
anything is corrected, because a count that's stale is worse than no count.

### One self-hosted font, and a hierarchy that doesn't rely on size

The system stack read as untouched default, because it was. The app now ships
**Inter** as a single self-hosted variable `woff2` — no CDN, because requirement 3 is an
offline product and a webfont that needs the network is a webfont that isn't there in a
field. One 344KB file covers every weight. `font-display: swap` keeps the old system stack
rendering first, so nothing waits on it. The SIL OFL licence ships beside it, as the licence
requires.

**Inter over IBM Plex Sans.** Plex has the more distinctive register and would stand out
more in a pile of submissions. Inter has the taller x-height and the more open apertures,
and this is a tool read outdoors in glare on a phone held at arm's length. Legibility beats
character here; the whole point of the product is that a number is unambiguous.

**Numbers are tabular.** Dent counts, the VIN, the running totals, the summary table, the
report ID. A count that changes width as it's typed reads as broken; one that holds its
column reads as engineered.

**The hierarchy runs on weight and colour, not size.** After collapsing the type scale, 12,
14 and 16px carry almost the whole interface, so size alone can't separate a field label
from helper text from data. Four roles, each differing from every other on at least two of
size, weight and colour:

| Role | Size | Weight | Colour |
| --- | --- | --- | --- |
| Section heading | 20 | bold | `--text` |
| Field label | 14 | semibold | `--text` |
| Data and body | 16 | regular | `--text` |
| Helper and meta | 12 | regular | `--text-dim` |

That two-axis rule is not decoration: if the font file fails to load, the fallback stack may
not render 500 and 600 distinctly at all, and the hierarchy has to survive on size and
colour alone.

### The summary is the artifact

Everything else in the app is a means to this screen: it gets PDF'd and handed to an
adjuster. It now reads in the order someone actually needs it — which car, where the damage
is, how big the job is, then the panel-by-panel breakdown.

**Two headline figures, not four.** Total dents and panels affected are set at the top of
the type scale, which is where a confident treatment finally earns its keep — and it lifts
them off the step they had been sharing with every section heading. Worst severity and
largest dent size are *not* figures: setting "Half Dollar" at 32px wraps it to two lines for
no gain. They read better as the qualifiers on the numbers above, which is what they are.

**One colour system for severity.** The car encodes severity as a blue ramp and a legend
directly beneath it teaches that ramp; the table then encoded the same variable as
green/amber/red. Two contradictory systems for one variable, six inches apart. The pills are
gone and severity is plain text.

Three arguments, none of them taste. The traffic light *contradicts* the ramp a reader has
just been taught. In greyscale all three pill backgrounds land between 89% and 95% — a
six-point spread, so on the printed report they are the same pale chip and the column
carries nothing. And red/amber/green implies good/bad, when for an estimator a Heavy panel
is not worse, it is more work and more money.

A single neutral pill would fix the contradiction but keeps a container implying the column
is a state or a badge. It isn't: it is a value, exactly like the dent size beside it, which
has always been plain text. The word carries the meaning. The car carries the picture.

**Alignment discipline in the table.** One padding value for every cell, numbers right and
tabular, labels left, and the panel name in semibold so each row has something to hang off.
Photo groups now caption themselves with the panel's scope — dents, size, severity — because
a picture filed under a panel without its numbers is just a picture.

### Density on a phone, and what earns its space

A field tool is judged on what a tech can see standing next to a car. The audit that
mattered was cumulative offset at 360px: the car used to start at **733px**, a full screen
below the fold, because the vehicle card alone ate 481px of it.

Four changes, all token steps rather than nudges. The header stops being a banner and
becomes a 38px bar, and stops being sticky — sticky costs its full height for the whole
session on a form you scroll through repeatedly, while a static bar earns its space once
and gets out of the way. Card padding drops a step, and the diagram's bleed now reads the
same `--card-pad` token so the two cannot drift. The vehicle fields stay two-up at every
width: Year, Make, Model and Color are short-value fields, and stacking them cost 158px of
the first screen for nothing. And the panel-damage description lost half its words to the
empty state, which already said them.

The car now starts at **487px**. On a 640px phone that puts the whole vehicle card and the
nose of the car on the first screen; on a 740px phone, about half the car.

### Which gradients earned their place

Seven, measured as CIE L\* across each one's own span. Four were literally imperceptible —
the step circle, the primary button, the submit-bar rule and the stat tiles all came in
under ΔL\* 2.2, which is cost with no benefit. Two were barely there: the body glow at 4.8,
invisible outdoors and justified by a header that this pass shrank away; and the selected
panel wash at 5.0, which since panels became render-on-select distinguishes nothing that
the accent border doesn't already say.

All six are gone. The header stays — at ΔL\* 19.8 it is the only one anyone can actually
see, and the hail-dot pattern over it is the most distinctive mark the product has.

Worth noting the argument that *didn't* apply: the primary button's white label clears 4.5:1
at both ends of its old gradient (6.7 and 6.3). It was removed for being invisible, not for
being unsafe.

### Severity is the fill, and the diagram becomes a heat map

The app already knew each panel's severity and threw it away visually — a panel with one
dime dent looked exactly like a panel with two hundred half-dollar hits. Now the fill
carries it, so a tech reads the shape of the storm at a glance and an adjuster reading the
PDF sees where the money is. It is the only change in this pass that adds information
rather than refining presentation.

**Four states, not two.** Unselected; selected but not yet scored; then three steps of one
ramp. The unscored state matters: without it, a panel someone tapped and hasn't filled in
yet would masquerade as a scored one.

**One hue — the accent itself, deepening.** Not a red/amber/green scheme: that fails for
colourblind users, implies good/bad rather than magnitude, and collapses in greyscale. A
single hue orders by luminance, which reads correctly for everyone and converts honestly.
Using the accent rather than introducing a second colour keeps the diagram to one colour
story. The alphas are `.14 / .36 / .58`, picked for even CIE L\* steps — 9, 14, 14 in light
mode; 9, 13, 13 in dark — while keeping the focus ring above 3:1 at every step. It bottoms
out at 4.4:1 on Heavy in dark mode.

Selected-but-unscored is separated by *kind* rather than degree: no fill at all, just the
heavy accent outline. That is the same distinction the printed copy makes, where it is the
one selected state with no hatch.

**The dent count sits on top of all five fills**, and at the heavy end no single ink clears
4.5:1 against them — dark text fails at 2.7:1, white at 3.9:1. So the count carries its own
ground: `paint-order` draws a `--surface` stroke behind the glyph and contrast becomes a
constant 10.4:1 at every step. The printed copy already worked this way; now the screen
matches it.

**On paper the ramp is hatch density**, sparse to dense, 15% → 32% → 50% ink coverage, so
the printed map ranks the way the screen one does. Densities are derived from position in
`SEVERITIES`, the same array order that drives `worstSeverity()`.

**A heat map without a key is decoration**, so both diagrams carry a legend. The swatches
reuse the panel classes verbatim rather than restating the colours, which means a swatch
cannot drift from the panel it stands for — on screen or in print.

### The printed report carries the damage map

A shop prints this. The map is the fastest read of a report — which panels, how many
dents, at a glance — so it sits with the vehicle details at the top rather than buried.

It's a second render rather than the same node moved around: the tappable diagram lives
inside the form, and the form is hidden the moment the summary appears, which is the only
place Print is offered from. Both copies come from one `diagramHtml()` reading one
`PANEL_SHAPES`, so they can't drift into drawing different cars. The printed one gets no
checkbox role, no tab stop and no focus ring, because none of that means anything on paper.

**Selection can't ride on fill colour.** A shop printer is black and white, and the
selected and unselected tints are both light greys that flatten to nearly the same tone.
Three independent cues instead: a diagonal hatch, a stroke nearly three times heavier, and
black rather than grey. Any one of them survives a bad printer. The hatch is an SVG
`<pattern>` rather than a CSS background because browsers strip background graphics from
print by default and never strip an SVG fill — and the dent count gets a white halo via
`paint-order`, since a black number on black hatching is unreadable.

Print colours are fixed inks, never the theme tokens. Paper is white whichever theme the
screen was in, and `--text` in dark mode is near-white.

### Three panels minimum

A report scoping one panel isn't a hail claim; it's a door ding, and it costs the same to
review. The rule is form-level rather than field-level, so its error belongs to the car
rather than to any input — it renders directly under the diagram and a failed submit sends
focus to the first panel on it. The message names both numbers, because "select more panels"
doesn't tell a tech how many more: *Only 2 panels selected. Tap 1 more — a report needs at
least 3.*

### Photos are downscaled before they're stored

A modern phone photo is several megabytes. Four per panel across eleven panels would be
hundreds of megabytes, which `localStorage` will not hold and a printed report should not
carry. Each picture is drawn into a canvas, capped at 1000px on its longest edge and
re-encoded as JPEG before being stored.

Two related details: submitting waits for any photo still being processed, so a picture
picked a moment earlier can't be quietly missing from the report; and if the draft save hits
the storage quota anyway, it retries **without** photos rather than losing the typed report —
losing the numbers to save the pictures would be the wrong trade.

### Restored drafts are treated as untrusted input

Every other value reaches state through a constrained control — a dropdown can only produce
one of its options. A draft read back from `localStorage` is the one input that bypasses
that, so it's validated on the way in: only known keys are kept, types are coerced, enum
fields are checked against the reference lists, and a stored photo has to actually look like
an inline image before its data URL is put into an `img` tag. Merging onto a fresh state
also means a change to `PANELS` can't break a draft saved by an older version.

That enum check doubles as the migration path, and moving to the coin standard was the first
time it mattered. Every draft saved under the old list held sizes that no longer exist, and
the sanitizer was already dropping them — silently, which is the wrong way to lose data the
shop typed. It now drops them out loud: the panel stays selected with its count, severity and
photos intact, and a notice above the form names the panels that need a size picked again.
Mapping an old `Medium` onto a coin would have been inventing estimate data, which is worse
than asking for one tap.

### The payload is shaped for a backend that doesn't exist yet

`onSubmit` builds the object a real API would receive and logs it; the `fetch` call that
would replace the log is marked in place. The shape includes a `reportId`, a `submittedAt`
timestamp, and a `totals` block computed at submit time.

```json
{
  "reportId": "PDR-20260802-K3XQ",
  "submittedAt": "2026-08-02T18:24:11.482Z",
  "vehicle": {
    "year": "2024",
    "make": "Toyota",
    "model": "Camry",
    "vin": "4T1BF1FK5CU512345",
    "color": "Silver"
  },
  "panels": [
    {
      "name": "Hood",
      "dents": { "Dime": 20, "Nickel": 0, "Quarter": 0, "Half Dollar": 4, "Oversized": 0 },
      "dentCount": 24,
      "dentSize": "Dime",
      "largestSize": "Half Dollar",
      "severity": "Moderate",
      "photos": [{ "name": "hood-front.jpg", "dataUrl": "data:image/jpeg;base64,…" }]
    }
  ],
  "totals": {
    "panelCount": 1,
    "totalDents": 24,
    "photoCount": 1,
    "worstSeverity": "Moderate",
    "largestDentSize": "Quarter"
  }
}
```

Counts are real numbers rather than the strings the inputs carry, an empty VIN is `null`
rather than `""`, and panels the shop never touched are absent rather than present-and-empty.

## 5. Assumptions and scope

Stated plainly, since some of these are judgement calls rather than requirements:

- **Counts are bucketed by coin size**, which is how PDR pricing actually works. The brief
  asks for an average dent size and it is still in the payload — it is now derived from the
  distribution rather than guessed at by the tech. No prices, rates or labour times are
  captured anywhere; this records observations and somebody downstream prices them.
- **An unchecked panel means "no damage."** It does not currently distinguish "inspected,
  clean" from "not inspected."
- **Photos are optional.** A report with none is valid — the VIN often isn't available at
  walkaround time either, and blocking submission on evidence-gathering would push people
  back to phone calls.
- **No authentication, no multi-user state, no submission history.** Browser-only, per the
  brief.
- **Draft storage is per-browser.** Starting a report on a phone and finishing it on a
  desktop isn't supported; that needs the backend this build doesn't have.

## 6. What I'd build next

Roughly in order of value to a working shop:

1. **"No damage" vs "not inspected"** — a three-state panel, so the report can distinguish a
   panel confirmed clean from one nobody looked at. Insurers care about that difference.
2. **R&I and aluminium flags** — panels needing removal-and-installation, or aluminium
   panels, price very differently.
3. **Unit tests** — `validate()`, `vinError()`, `dentsIssue()`, `worstSeverity()` and
   `largestSize()` are already pure and DOM-free, specifically so this is cheap to add.
4. **CSV/JSON export** — for shops that want the data in their own system rather than a PDF.
