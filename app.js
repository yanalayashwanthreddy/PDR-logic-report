/* ==========================================================
   PDR Logic — Hail Damage Report
   Vanilla JS. No framework, no build step, no backend.

   Structure of this file:
     1. Reference data      — the domain lists (panels, sizes, severities)
     2. State               — one object that holds everything the user typed
     3. Build the UI        — generate the year dropdown + panel cards
     4. Wire up events      — keep state in sync with the DOM
     5. Validation          — check state, return a map of errors
     6. Submit              — build the payload, render the summary
     7. Draft persistence   — survive an accidental refresh
   ========================================================== */

/* ----------------------------------------------------------
   1. REFERENCE DATA
   These lists drive the UI. Adding a panel here is the only
   change needed to make it appear in the form.
   ---------------------------------------------------------- */

const PANELS = [
  'Hood',
  'Roof',
  'Left Front Door',
  'Right Front Door',
  'Left Rear Door',
  'Right Rear Door',
  'Trunk/Deck Lid',
  'Left Quarter Panel',
  'Right Quarter Panel',
  'Left Fender',
  'Right Fender',
];

// The PDR coin standard — the sizes estimators actually work from.
// Order is load-bearing: largestSize() ranks by position in this array,
// so the list runs smallest to largest. The millimetre figures are display
// only; `value` is what reaches state and the payload.
// The PDR coin standard — the sizes estimators actually work from.
// Order is load-bearing: largestSize() and modalSize() both rank by position
// in this array, so the list runs smallest to largest.
// `abbr` is only for the count grid, where a column is ~51px wide and the two
// long names don't fit; everywhere else the full value is used. `mm` is the
// coin's diameter, which is the whole reason the standard is legible.
const DENT_SIZES = [
  { value: 'Dime',        mm: '17.9' },
  { value: 'Nickel',      mm: '21.2' },
  { value: 'Quarter',     mm: '24.3' },
  { value: 'Half Dollar', mm: '30.6', abbr: 'Half' },
  { value: 'Oversized',   mm: '30.6+', abbr: 'Over' },
];

const sizeAbbr = (s) => s.abbr || s.value;

const SEVERITIES = [
  { value: 'Light',    label: 'Light — shallow, easy access' },
  { value: 'Moderate', label: 'Moderate — deeper or braced areas' },
  { value: 'Heavy',    label: 'Heavy — deep, tight, or stretched metal' },
];

const MIN_DENTS = 1;
const MAX_DENTS = 500;
const MIN_PANELS = 3;   // a report scoping fewer than three panels isn't a hail claim
const DRAFT_KEY = 'pdr-logic:draft:v1';

// Photos: capped and downscaled so a full 11-panel report with pictures
// still fits comfortably in localStorage and in a printed report.
const MAX_PHOTOS = 4;        // per panel
const PHOTO_MAX_DIM = 1000;  // px, longest edge after downscaling
const PHOTO_QUALITY = 0.72;  // JPEG quality for stored photos

/* --- Vehicle diagram geometry ------------------------------------------
   The car is described as numbers, never as path strings. Each panel is
   four corner points plus a corner radius; roundedPolygon() turns that
   into a `d` attribute at boot. To reshape the car, move the numbers —
   there is no hand-authored path data anywhere in the project.

   Coordinate space is 400 wide, nose at the top. The car occupies
   y 116–688; the viewBox crops to that plus a margin for the FRONT mark.

   Keys must match PANELS exactly. A panel with no entry simply doesn't
   appear on the diagram, which is the sane failure for a new panel name.  */

const DIAGRAM_VIEWBOX = '0 70 400 640';

// Keys are in PANELS order, which is also the paint and tab order.
// Width is deliberately untouched by the flattening pass: the 44px hit-area
// floor binds on the 56-unit horizontal edges of the doors, fenders and
// quarters. Nothing binds vertically, so length is the only free axis.
const PANEL_SHAPES = {
  'Hood':                { points: [[146, 116], [254, 116], [279, 240], [121, 240]], r: 6 },
  'Roof':                { points: [[113, 308], [287, 308], [287, 468], [113, 468]], r: 6 },
  'Left Front Door':     { points: [[110, 282], [110, 421], [ 54, 421], [ 54, 282]], r: 5 },
  'Right Front Door':    { points: [[290, 282], [346, 282], [346, 421], [290, 421]], r: 5 },
  'Left Rear Door':      { points: [[110, 424], [110, 541], [ 54, 541], [ 54, 424]], r: 5 },
  'Right Rear Door':     { points: [[290, 424], [346, 424], [346, 541], [290, 541]], r: 5 },
  'Trunk/Deck Lid':      { points: [[113, 526], [287, 526], [279, 686], [121, 686]], r: 6 },
  'Left Quarter Panel':  { points: [[110, 544], [118, 686], [ 62, 686], [ 54, 544]], r: 5 },
  'Right Quarter Panel': { points: [[290, 544], [346, 544], [338, 686], [282, 686]], r: 5 },
  // Five points, not four: the outer edge runs dead straight at the door line
  // from y=190 back, and the whole nose taper happens forward of that — ahead
  // of the front wheel — instead of sloping along the fender's full length.
  'Left Fender':         { points: [[141, 124], [110, 279], [ 54, 279], [ 54, 190], [ 76, 132]], r: 6 },
  'Right Fender':        { points: [[259, 124], [324, 132], [346, 190], [346, 279], [290, 279]], r: 6 },
};

/* Decoration only — never interactive, never in the tab order.
   `under` paints behind the panels, `over` on top of them.

   The body outline traces the outer edge of the panel union — every vertex
   below is a corner one of the panels already owns — so it can't drift away
   from the shape it's outlining. It's under the panels, which means what
   shows is a thin rim plus the bridge across the hood-to-fender seam at the
   nose. Its radii are per-vertex: generous where the body turns at the nose
   and tail, tight everywhere else.

   The wheels are `over` rather than `under`. Now that they sit inside the
   body line instead of protruding, an `under` wheel would be painted out by
   the panel on top of it — and they're the only thing telling a rear door
   from a quarter panel. Each one is sized to stay inside the panel it marks;
   at 56 units that panel is the cap, which is why they're 54 and not wider.

   No mirrors. They were the only thing drawn outside the body line, which
   made the car read widest at the nose, and they told a tech nothing the
   FRONT mark doesn't.                                                      */
const VEHICLE_TRIM = [
  { layer: 'under', kind: 'body',
    points: [[146, 116], [254, 116], [324, 132], [346, 190], [346, 544],
             [338, 686], [ 62, 686], [ 54, 544], [ 54, 190], [ 76, 132]],
    r: [14, 14, 12, 10, 4, 16, 16, 4, 10, 12] },
  { layer: 'over',  kind: 'wheel',  rect: [ 56, 214, 54, 22, 11] },
  { layer: 'over',  kind: 'wheel',  rect: [290, 214, 54, 22, 11] },
  { layer: 'over',  kind: 'wheel',  rect: [ 58, 589, 54, 22, 11] },
  { layer: 'over',  kind: 'wheel',  rect: [288, 589, 54, 22, 11] },
  { layer: 'over',  kind: 'light',  rect: [154, 121, 40, 12, 6] },
  { layer: 'over',  kind: 'light',  rect: [206, 121, 40, 12, 6] },
  { layer: 'over',  kind: 'glass',  points: [[122, 246], [278, 246], [287, 305], [113, 305]], r: 5 },
  { layer: 'over',  kind: 'glass',  points: [[113, 471], [287, 471], [285, 523], [115, 523]], r: 5 },
];

/* So nobody has to work out which side of the car they're tapping.
   Outside the body outline, pointer-events:none, and <text> with no
   tabindex, so they're skipped by both taps and the tab order. */
const DIAGRAM_MARKS = [
  { text: 'FRONT', x: 200, y: 100 },
  { text: 'L',     x:  22, y: 402 },
  { text: 'R',     x: 378, y: 402 },
];

/* ----------------------------------------------------------
   2. STATE
   Single source of truth. The DOM is only ever a reflection
   of this object, which makes validation and submission easy:
   we never have to go scraping inputs to find out what's set.
   ---------------------------------------------------------- */

/* A count per coin size, not one count and a guessed average. Keys come from
   DENT_SIZES so a sixth size stays a one-line change. Values are strings like
   every other input in state; '' means zero, and nothing is pre-filled — a
   tech should be able to enter two sizes and leave three alone. */
const blankDents = () => Object.fromEntries(DENT_SIZES.map((s) => [s.value, '']));

function blankPanel() {
  return { included: false, dents: blankDents(), severity: '', photos: [] };
}

/** One bucket's count. '' and junk both read as zero here; validation is separate. */
const countOf = (dents, size) => parseInt(dents[size], 10) || 0;

/** The panel's dent count. Everything that used to read dentCount reads this. */
const dentTotal = (dents) => DENT_SIZES.reduce((sum, s) => sum + countOf(dents, s.value), 0);

/**
 * Average dent size = the modal size, the coin most of the dents actually are.
 * Not a count-weighted mean: 20 dime dents and 4 half dollars is a dime job
 * with a few big ones, and a mean would call it a nickel — a size that isn't
 * on the car at all. Ties go to the larger size, so a 12/12 split is not
 * rounded down into understating the repair. Iterating DENT_SIZES ascending
 * with >= is what makes the tie fall that way.
 */
function modalSize(dents) {
  let best = '', bestCount = 0;
  DENT_SIZES.forEach((s) => {
    const n = countOf(dents, s.value);
    if (n > 0 && n >= bestCount) { bestCount = n; best = s.value; }
  });
  return best;
}

/** The biggest size present at all, regardless of how few. Highest non-zero index. */
function largestInPanel(dents) {
  let best = '';
  DENT_SIZES.forEach((s) => { if (countOf(dents, s.value) > 0) best = s.value; });
  return best;
}

/** Only the sizes actually recorded, in ascending order — for the summary. */
const dentBreakdown = (dents) =>
  DENT_SIZES.filter((s) => countOf(dents, s.value) > 0)
            .map((s) => `${countOf(dents, s.value)} ${s.value}`);

function blankState() {
  return {
    vehicle: { year: '', make: '', model: '', vin: '', color: '' },
    panels: Object.fromEntries(PANELS.map((name) => [name, blankPanel()])),
  };
}

let state = blankState();

/* Cache the elements we touch repeatedly. */
const els = {
  form:        document.getElementById('report-form'),
  yearSelect:  document.getElementById('year'),
  panelList:   document.getElementById('panel-list'),
  panelEmpty:  document.getElementById('panel-empty'),
  diagram:     document.getElementById('vehicle-diagram'),
  reportDiagram: document.getElementById('report-diagram'),
  totalPanels: document.getElementById('total-panels'),
  totalDents:  document.getElementById('total-dents'),
  summaryView: document.getElementById('summary-view'),
};

/* ----------------------------------------------------------
   3. BUILD THE UI
   ---------------------------------------------------------- */

/** Year dropdown: newest first, one year ahead for early model years. */
function buildYearOptions() {
  const newest = new Date().getFullYear() + 1;
  const oldest = 1981; // first year of the standardised 17-character VIN
  let html = '<option value="">Select year…</option>';
  for (let y = newest; y >= oldest; y--) {
    html += `<option value="${y}">${y}</option>`;
  }
  els.yearSelect.innerHTML = html;
}

function optionsHtml(list, selected) {
  return (
    '<option value="">Select…</option>' +
    list
      .map(
        (o) =>
          `<option value="${o.value}"${o.value === selected ? ' selected' : ''}>${o.label}</option>`
      )
      .join('')
  );
}

/* --- The diagram ---------------------------------------------------------
   Selection lives on the car, not in a list of checkboxes. The <svg> shell
   is in index.html (inline, so there's nothing extra to fetch or precache);
   everything inside it is generated from PANELS and PANEL_SHAPES here, so
   the arrays stay the single source.
   ------------------------------------------------------------------------ */

const round1 = (n) => Math.round(n * 10) / 10;

/** A point `r` along the line from `from` toward `to`, clamped to half the edge. */
function trimCorner(from, to, r) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  const t = Math.min(r, len / 2) / len;
  return [round1(from[0] + dx * t), round1(from[1] + dy * t)];
}

/**
 * Corner points + a radius → an SVG path with rounded corners. Each corner
 * is a quadratic curve through the original vertex, so the numbers in
 * PANEL_SHAPES stay the shape you'd measure off the drawing.
 * `r` is one radius for every corner, or an array of one per vertex.
 */
function roundedPolygon(points, r) {
  const n = points.length;
  let d = '';
  for (let i = 0; i < n; i++) {
    const curr = points[i];
    const rr = Array.isArray(r) ? r[i] : r;
    const from = trimCorner(curr, points[(i - 1 + n) % n], rr);
    const to   = trimCorner(curr, points[(i + 1) % n], rr);
    d += `${i === 0 ? 'M' : ' L'} ${from[0]} ${from[1]} Q ${curr[0]} ${curr[1]} ${to[0]} ${to[1]}`;
  }
  return `${d} Z`;
}

/** Where the dent count sits. Average of the corners, unless the data overrides it. */
function shapeCentre(shape) {
  if (shape.label) return shape.label;
  const n = shape.points.length;
  return [
    round1(shape.points.reduce((s, p) => s + p[0], 0) / n),
    round1(shape.points.reduce((s, p) => s + p[1], 0) / n),
  ];
}

function trimHtml(t) {
  if (t.rect) {
    const [x, y, w, h, r] = t.rect;
    return `<rect class="vd-${t.kind}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" />`;
  }
  return `<path class="vd-${t.kind}" d="${roundedPolygon(t.points, t.r)}" />`;
}

/**
 * A hatch for the printed copy. On a black-and-white shop printer a selected
 * panel and an unselected one are both light grey, so selection can't ride on
 * fill colour. This is an SVG pattern rather than a CSS background because
 * browsers strip background graphics from print by default and never strip
 * an SVG fill.
 */
const HATCH_PITCH = 10;          // constant rhythm; only the line weight grows

/** Severity value → the class that tints it. One source for CSS and markup. */
const sevClass = (value) => `vd-sev-${String(value).toLowerCase().replace(/\s+/g, '-')}`;

/**
 * One hatch per severity, ranked by position in SEVERITIES — the same array
 * order that drives worstSeverity(). Ink coverage steps 15% → 33% → 50%, so
 * the printed map ranks the way the screen one does. Add a severity and it
 * gets a density without anyone editing this.
 *
 * They live in a standalone defs SVG rather than inside the report diagram so
 * the legend swatches can reference them too, and so nothing depends on a
 * hidden subtree still resolving paint servers.
 */
function buildHatchDefs() {
  const patterns = SEVERITIES.map((s, i) => {
    const weight = round1(HATCH_PITCH * (0.15 + i * 0.175));
    return `
      <pattern id="${sevClass(s.value)}-hatch" width="${HATCH_PITCH}" height="${HATCH_PITCH}"
               patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="${HATCH_PITCH}" height="${HATCH_PITCH}" fill="#ffffff" />
        <line x1="0" y1="0" x2="0" y2="${HATCH_PITCH}" stroke="#000000" stroke-width="${weight}" />
      </pattern>`;
  }).join('');

  document.getElementById('hatch-defs').innerHTML = `<defs>${patterns}</defs>`;
}

/**
 * The key. A heat map without one is decoration — and it quietly explains the
 * app to someone who has never seen it. Swatches reuse the panel classes
 * verbatim, so a swatch cannot drift from the panel it stands for, on screen
 * or on paper.
 */
function legendHtml() {
  return `<span class="sev-legend-title">Severity</span>` + SEVERITIES.map((s) => `
    <span class="sev-key">
      <svg class="sev-key-swatch vd-inked" viewBox="0 0 26 14" aria-hidden="true" focusable="false">
        <g class="vd-panel is-on ${sevClass(s.value)}">
          <rect class="vd-shape" x="1.5" y="1.5" width="23" height="11" rx="3" />
        </g>
      </svg>${esc(s.value)}</span>`).join('');
}

function buildLegends() {
  const html = legendHtml();
  document.getElementById('form-legend').innerHTML = html;
  document.getElementById('report-legend').innerHTML = html;
}

/** Swap a group onto one severity step, or off the ramp entirely. */
function setSeverityClass(g, severity) {
  SEVERITIES.forEach((s) => g.classList.remove(sevClass(s.value)));
  if (severity) g.classList.add(sevClass(severity));
}

/**
 * Both copies of the car come from here. The one in the form is interactive;
 * the one in the report is a picture — no checkbox role, no tab stop, no focus
 * ring, because none of that means anything on a sheet of paper.
 */
function diagramHtml(interactive) {
  const trim = (layer) =>
    `<g class="vd-trim">${VEHICLE_TRIM.filter((t) => t.layer === layer).map(trimHtml).join('')}</g>`;

  const panels = PANELS.filter((name) => PANEL_SHAPES[name]).map((name) => {
    const shape = PANEL_SHAPES[name];
    const d = roundedPolygon(shape.points, shape.r);
    const [cx, cy] = shapeCentre(shape);
    // Two paths when interactive: one painted, one focus ring. A browser
    // outline on an SVG group is usually invisible, so the ring is drawn.
    return `
      <g class="vd-panel" data-panel="${esc(name)}"${interactive
        ? ` role="checkbox" tabindex="0" aria-checked="false" aria-label="${esc(name)}"`
        : ''}>
        <path class="vd-shape" d="${d}" />
        ${interactive ? `<path class="vd-focus" d="${d}" />` : ''}
        <text class="vd-count" x="${cx}" y="${cy}" text-anchor="middle"
              dominant-baseline="central"></text>
      </g>`;
  }).join('');

  const marks = DIAGRAM_MARKS.map(
    (m) => `<text class="vd-mark" x="${m.x}" y="${m.y}" text-anchor="middle">${esc(m.text)}</text>`
  ).join('');

  return trim('under') + panels + trim('over') + marks;
}

function buildDiagram() {
  els.diagram.setAttribute('viewBox', DIAGRAM_VIEWBOX);
  els.diagram.innerHTML = diagramHtml(true);
}

/**
 * The report's copy. It has to be a second render rather than the same node:
 * the interactive diagram lives inside the form, and the form is hidden the
 * moment the summary appears — which is the only place Print is offered from.
 * Both read the same PANEL_SHAPES, so they cannot draw different cars.
 */
function buildReportDiagram() {
  els.reportDiagram.setAttribute('viewBox', DIAGRAM_VIEWBOX);
  els.reportDiagram.innerHTML = diagramHtml(false);
}

/** Mark the report's car from the submitted payload. */
function paintReportDiagram(panels) {
  const byName = new Map(panels.map((p) => [p.name, p]));

  PANELS.forEach((name) => {
    const g = els.reportDiagram.querySelector(`[data-panel="${name}"]`);
    if (!g) return;
    const p = byName.get(name);
    g.classList.toggle('is-on', Boolean(p));
    setSeverityClass(g, p ? p.severity : '');
    g.querySelector('.vd-count').textContent = p ? p.dentCount : '';
  });

  // role="img" hides the innards from a screen reader, so the whole picture
  // needs to say what it shows. The table below repeats it in full.
  els.reportDiagram.setAttribute(
    'aria-label',
    `Damage map, vehicle from above. ${listPhrase(panels.map(
       (p) => `${p.name} ${p.dentCount} dents, ${p.severity.toLowerCase()}`))}.`
  );
}

/** Repaint one panel on the car: selected look, dent count, checked state. */
function paintPanel(name) {
  const g = els.diagram.querySelector(`[data-panel="${name}"]`);
  if (!g) return;

  const p = state.panels[name];
  const total = dentTotal(p.dents);
  const count = p.included && total ? String(total) : '';

  g.classList.toggle('is-on', p.included);
  // Severity is a rendering class derived from state, never a second copy of it.
  setSeverityClass(g, p.included ? p.severity : '');
  g.setAttribute('aria-checked', String(p.included));
  g.querySelector('.vd-count').textContent = count;
  // Everything the fill encodes is said too, not left visual-only.
  const said = [count && `${count} dents`, p.included && p.severity].filter(Boolean);
  g.setAttribute('aria-label', said.length ? `${name}, ${said.join(', ')}` : name);
}

/**
 * One collapsible card per panel, revealed by tapping the panel on the car.
 * Cards are hidden rather than destroyed, so a panel toggled off and back on
 * keeps everything that was typed into it.
 */
function buildPanelCards() {
  els.panelList.innerHTML = PANELS.map(
    (name, i) => `
    <div class="panel" data-panel="${name}" hidden>
      <div class="panel-head">
        <span class="panel-name">${name}</span>
        <span class="panel-badge" data-badge></span>
      </div>

      <div class="panel-fields">
        <div class="field dent-matrix">
          <span class="dent-matrix-label" id="dents-label-${i}">
            Dents by size <span class="optional">coin diameter, mm</span>
          </span>
          <div class="dent-grid" role="group" aria-labelledby="dents-label-${i}">
            ${DENT_SIZES.map((sz, j) => `
            <div class="dent-cell">
              <label class="dent-coin" for="dent-${i}-${j}">${esc(sizeAbbr(sz))}</label>
              <input type="number" id="dent-${i}-${j}" data-field="dents" data-size="${esc(sz.value)}"
                     min="0" max="${MAX_DENTS}" step="1" inputmode="numeric"
                     aria-label="${esc(sz.value)} dents"
                     aria-describedby="err-panel-${i}" />
              <span class="dent-mm" aria-hidden="true">${esc(sz.mm)}</span>
            </div>`).join('')}
          </div>
        </div>

        <div class="field">
          <label for="sev-${i}">Severity</label>
          <select id="sev-${i}" data-field="severity" aria-describedby="err-panel-${i}">${optionsHtml(SEVERITIES)}</select>
        </div>

        <div class="field photo-field">
          <span class="photo-label">Photos <span class="optional">optional, up to ${MAX_PHOTOS}</span></span>
          <div class="photo-row" data-photo-row></div>
        </div>

        <p class="field-error" id="err-panel-${i}" data-error-for="panel:${name}"></p>
      </div>
    </div>`
  ).join('');
}

/* ----------------------------------------------------------
   4. EVENTS
   Two delegated listeners handle every input on the page, so
   nothing needs rebinding when panels are generated.
   ---------------------------------------------------------- */

function bindEvents() {
  // --- Vehicle fields ---
  els.form.querySelectorAll('#year, #make, #model, #vin, #color').forEach((input) => {
    input.addEventListener('input', () => {
      let value = input.value;
      if (input.id === 'vin') value = value.toUpperCase().replace(/\s/g, '');
      input.value = value;
      state.vehicle[input.id] = value;
      clearError(input.id);
      saveDraft();
    });
  });

  // --- Blur validation ---
  // "Reward early, punish late": leaving a field flags content that is
  // present but malformed (a bad VIN, an out-of-range dent count). Fields
  // that are merely still empty aren't nagged about until submit.
  document.getElementById('vin').addEventListener('blur', () => {
    const message = vinError(state.vehicle.vin.trim());
    if (message) showFieldError('vin', message);
  });

  // --- The car ---
  // One listener each for pointer and keyboard on the SVG root; the shapes
  // themselves are never bound. e.target is whichever path or text was hit,
  // so closest() walks up to the group that carries the panel name.
  els.diagram.addEventListener('click', (e) => {
    const g = e.target.closest('[data-panel]');
    if (g) togglePanel(g.dataset.panel);
  });

  els.diagram.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
    const g = e.target.closest('[data-panel]');
    if (!g) return;
    e.preventDefault();   // a <g> isn't a button: Space would scroll the page
    togglePanel(g.dataset.panel);
  });

  // Press feedback is a class rather than :active, whose behaviour on an SVG
  // <g> varies by engine. Release is watched on the window so a press that
  // ends off the shape — a drag, a cancelled touch — still clears.
  els.diagram.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('[data-panel]');
    if (g) g.classList.add('is-pressed');
  });
  const releasePress = () =>
    els.diagram.querySelectorAll('.is-pressed').forEach((g) => g.classList.remove('is-pressed'));
  window.addEventListener('pointerup', releasePress);
  window.addEventListener('pointercancel', releasePress);

  // --- Panel fields ---
  // Delegated listeners cover every panel card, so nothing needs rebinding
  // when the cards are generated. `change` handles the selects; `input` is
  // added for the dent count so the running total and the number on the car
  // update as it's typed (the extra `change` on blur repeats the same
  // idempotent update, which is harmless). `focusout` bubbles where `blur`
  // doesn't.
  els.panelList.addEventListener('change', onPanelChange);
  els.panelList.addEventListener('input', (e) => {
    if (e.target.dataset.field === 'dents') onPanelChange(e);
  });
  els.panelList.addEventListener('focusout', onPanelBlur);
  els.panelList.addEventListener('click', onPhotoClick);
  els.panelList.addEventListener('change', onPhotoInput);

  // --- Buttons ---
  els.form.addEventListener('submit', onSubmit);
  document.getElementById('clear-vehicle').addEventListener('click', clearVehicle);
  document.getElementById('clear-panels').addEventListener('click', clearPanels);
  document.getElementById('edit-report').addEventListener('click', showForm);
  document.getElementById('new-report').addEventListener('click', newReport);
  document.getElementById('print-report').addEventListener('click', () => window.print());
  document.getElementById('dismiss-size-notice').addEventListener('click', hideSizeNotice);
}

function onPanelChange(e) {
  const field = e.target.dataset.field;
  if (!field) return;

  const card = e.target.closest('.panel');
  const name = card.dataset.panel;
  if (field === 'dents') state.panels[name].dents[e.target.dataset.size] = e.target.value;
  else state.panels[name][field] = e.target.value;

  clearPanelError(card, name);
  updateBadge(name);
  paintPanel(name);   // the dent count is drawn on the car too
  updateTotals();
  saveDraft();
}

function togglePanel(name) {
  setPanelIncluded(name, !state.panels[name].included);
}

/**
 * The one place panel selection is written. Tapping the car, keyboard toggle
 * and "clear all panels" all come through here, so the car, the card and the
 * totals can never disagree about what's in the report.
 */
function setPanelIncluded(name, on) {
  const card = els.panelList.querySelector(`[data-panel="${name}"]`);
  state.panels[name].included = on;

  card.hidden = !on;
  card.classList.toggle('is-on', on);
  clearError('panelSelection');
  clearPanelError(card, name);

  paintPanel(name);
  updateBadge(name);
  updateTotals();
  saveDraft();

  if (on) revealPanel(card);
}

/**
 * Bring a freshly selected panel's fields into view and put the cursor in the
 * dent count, so the walkaround is tap-then-type with no reach for the mouse.
 * `nearest` scrolls the minimum distance, which usually leaves the car on
 * screen for the next tap instead of yanking the page down to it.
 */
function revealPanel(card) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'nearest' });
  card.querySelector('[data-field="dents"]').focus({ preventScroll: true });
}

/** Drop a panel's error message and any invalid marks on its fields. */
function clearPanelError(card, name) {
  clearError(`panel:${name}`);
  card.classList.remove('has-error');
  card.querySelectorAll('.invalid').forEach(unmarkInvalid);
}

/**
 * Blur check for the dent count: flags a value that is present but out of
 * range. An empty count isn't an error yet — checking a panel auto-focuses
 * this field, and blurring straight out of it (to tick the next panel, say)
 * shouldn't scold the user for a field they haven't gotten to.
 */
function onPanelBlur(e) {
  if (e.target.dataset.field !== 'dents') return;

  const card = e.target.closest('.panel');
  const name = card.dataset.panel;
  const panel = state.panels[name];
  if (!panel.included) return;

  // Present but malformed gets flagged now; a panel that is simply still
  // empty waits for submit, same policy as everywhere else.
  const issue = dentsIssue(panel.dents);
  if (issue === 'missing' || issue === null) return;

  const slot = errorSlot(`panel:${name}`);
  if (slot) slot.textContent = dentsMessage(name, panel.dents, issue);
  card.classList.add('has-error');
  markInvalid(issue === 'field' ? e.target : card.querySelector('[data-field="dents"]'));
}

/* ----------------------------------------------------------
   Photos
   Pictures are downscaled in a canvas before being stored, so a
   12-megapixel phone photo doesn't blow the localStorage budget
   or bloat the printed report.
   ---------------------------------------------------------- */

let photoSeq = 0;

// Decoding and downscaling a photo takes a moment. Anything in flight is
// tracked here so that hitting Submit straight after picking a picture waits
// for it instead of quietly leaving it out of the report.
const photoJobs = new Set();

function trackPhotoJob(job) {
  photoJobs.add(job);
  job.finally(() => photoJobs.delete(job));
}

function onPhotoClick(e) {
  const addBtn = e.target.closest('[data-add-photo]');
  if (addBtn) {
    addBtn.closest('.panel').querySelector('[data-photo-input]').click();
    return;
  }

  const removeBtn = e.target.closest('[data-remove-photo]');
  if (!removeBtn) return;

  const card = removeBtn.closest('.panel');
  const name = card.dataset.panel;
  const panel = state.panels[name];
  panel.photos = panel.photos.filter((p) => p.id !== removeBtn.dataset.removePhoto);
  renderPhotos(name);
  saveDraft();
  // Focus doesn't survive the re-render, so put it somewhere sensible.
  card.querySelector('[data-add-photo]').focus();
}

function onPhotoInput(e) {
  const input = e.target;
  if (input.dataset.photoInput === undefined) return;

  const card = input.closest('.panel');
  const name = card.dataset.panel;
  const panel = state.panels[name];
  const room = MAX_PHOTOS - panel.photos.length;
  const files = [...input.files].filter((f) => f.type.startsWith('image/')).slice(0, room);

  input.value = '';   // let the same file be picked again later
  if (!files.length) return;

  trackPhotoJob(addPhotos(card, name, panel, files));
}

async function addPhotos(card, name, panel, files) {
  setPhotoStatus(card, 'Adding photo…');
  for (const file of files) {
    try {
      panel.photos.push({
        id: `p${++photoSeq}`,
        name: file.name || 'photo.jpg',
        dataUrl: await downscale(file),
      });
    } catch {
      setPhotoStatus(card, `Couldn't read ${file.name || 'that file'}.`);
    }
  }

  renderPhotos(name);
  saveDraft();
  const remaining = MAX_PHOTOS - panel.photos.length;
  setPhotoStatus(card, remaining
    ? `${panel.photos.length} photo${panel.photos.length === 1 ? '' : 's'} added.`
    : `${MAX_PHOTOS} photos added — that's the limit for this panel.`);
}

/** File → downscaled JPEG data URL, longest edge capped at PHOTO_MAX_DIM. */
function downscale(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('unreadable'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('not an image'));
      img.onload = () => {
        const scale = Math.min(1, PHOTO_MAX_DIM / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', PHOTO_QUALITY));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function renderPhotos(name) {
  const card = els.panelList.querySelector(`[data-panel="${name}"]`);
  const row = card.querySelector('[data-photo-row]');
  const photos = state.panels[name].photos;
  const full = photos.length >= MAX_PHOTOS;

  row.innerHTML =
    photos
      .map(
        (p) => `
      <figure class="thumb">
        <img src="${esc(p.dataUrl)}" alt="${esc(name)} damage photo — ${esc(p.name)}" />
        <button type="button" class="thumb-remove" data-remove-photo="${esc(p.id)}"
                aria-label="Remove photo ${esc(p.name)} from ${esc(name)}">&times;</button>
      </figure>`
      )
      .join('') +
    `<button type="button" class="btn btn-ghost btn-sm photo-add" data-add-photo ${full ? 'disabled' : ''}>
       + Add photos
     </button>
     <input type="file" accept="image/*" multiple hidden data-photo-input
            aria-label="Add photos for ${esc(name)}" />
     <p class="photo-status" role="status"></p>`;

  updateBadge(name);
}

function setPhotoStatus(card, message) {
  const slot = card.querySelector('.photo-status');
  if (slot) slot.textContent = message;
}

/** Small right-aligned recap on each collapsed/filled panel row. */
function updateBadge(name) {
  const p = state.panels[name];
  const badge = els.panelList.querySelector(`[data-panel="${name}"] [data-badge]`);
  if (!p.included) { badge.textContent = ''; return; }
  const bits = [];
  const total = dentTotal(p.dents);
  if (total) bits.push(`${total} dents`);
  const avg = modalSize(p.dents);
  if (avg) bits.push(`avg ${avg}`);
  if (p.severity) bits.push(p.severity);
  if (p.photos.length) bits.push(`${p.photos.length} photo${p.photos.length === 1 ? '' : 's'}`);
  badge.textContent = bits.join(' · ');
}

function updateTotals() {
  const included = includedPanels();
  const dents = included.reduce((sum, p) => sum + dentTotal(p.dents), 0);
  els.totalPanels.textContent = included.length;
  els.totalDents.textContent = dents;
  // With selection on the car, an empty panel list needs to say what to do.
  els.panelEmpty.hidden = included.length > 0;
}

function includedPanels() {
  return PANELS.map((name) => ({ name, ...state.panels[name] })).filter((p) => p.included);
}

function clearVehicle() {
  state.vehicle = blankState().vehicle;
  // Drop any errors pointing at fields that are now empty — an old "VIN must
  // be 17 characters" next to a blank VIN would just be confusing.
  Object.keys(state.vehicle).forEach(clearError);
  syncDomFromState();
  saveDraft();
}

function clearPanels() {
  PANELS.forEach((name) => {
    state.panels[name] = blankPanel();
    clearError(`panel:${name}`);
  });
  clearError('panelSelection');
  els.panelList.querySelectorAll('.has-error').forEach((el) => el.classList.remove('has-error'));
  els.panelList.querySelectorAll('.invalid').forEach(unmarkInvalid);
  hideSizeNotice();   // nothing left to re-pick a size for
  syncDomFromState();
  saveDraft();
}

/* ----------------------------------------------------------
   5. VALIDATION
   Returns { key: message }. Keys match the data-error-for
   attributes in the HTML, so rendering errors is a simple loop.
   ---------------------------------------------------------- */

function validate() {
  const errors = {};
  const v = state.vehicle;

  if (!v.year)             errors.year = 'Select the model year.';
  if (!v.make.trim())      errors.make = 'Make is required.';
  if (!v.model.trim())     errors.model = 'Model is required.';
  if (!v.color.trim())     errors.color = 'Color is required.';

  const vinMessage = vinError(v.vin.trim());
  if (vinMessage) errors.vin = vinMessage;

  // Panel selection belongs to the diagram, not to any one field, so its key
  // is its own. Absent content, so it only ever surfaces at submit.
  const included = includedPanels();
  if (included.length < MIN_PANELS) {
    const short = MIN_PANELS - included.length;
    errors.panelSelection = included.length === 0
      ? `Tap the damaged panels on the car — a report needs at least ${MIN_PANELS}.`
      : `Only ${included.length} panel${included.length === 1 ? '' : 's'} selected. ` +
        `Tap ${short} more — a report needs at least ${MIN_PANELS}.`;
  }

  included.forEach((p) => {
    // The counts speak for themselves, so their message is its own sentence;
    // severity is the only other thing a panel can still be missing.
    const issue = dentsIssue(p.dents);
    if (issue) {
      errors[`panel:${p.name}`] = issue === 'missing' && !p.severity
        ? `${p.name} needs a dent count in at least one size, and a severity.`
        : dentsMessage(p.name, p.dents, issue);
    } else if (!p.severity) {
      errors[`panel:${p.name}`] = `${p.name} needs a severity.`;
    }
  });

  return errors;
}

/**
 * VIN is optional — but if one is entered it has to be a real VIN.
 * Standard 17 characters, and I/O/Q are excluded to avoid 1/0 confusion.
 * Shared by validate() and the blur handler so the rules can't drift apart.
 */
function vinError(vin) {
  if (!vin) return null;
  if (vin.length !== 17) {
    return `VIN must be exactly 17 characters (currently ${vin.length}).`;
  }
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) {
    return 'VIN contains invalid characters (letters I, O and Q are not used).';
  }
  return null;
}

/**
 * A panel's counts, judged as a set.
 *   'field'   — some bucket holds something that isn't a whole number ≥ 0
 *   'missing' — every bucket empty; absent content, so it waits for submit
 *   'range'   — the total exceeds what one panel can plausibly carry
 * Blank is zero, so an empty bucket is never itself an error.
 */
function dentsIssue(dents) {
  let total = 0;
  for (const s of DENT_SIZES) {
    const raw = dents[s.value];
    if (raw === '' || raw == null) continue;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) return 'field';
    total += n;
  }
  if (total === 0) return 'missing';
  if (total > MAX_DENTS) return 'range';
  return null;
}

/** Name the panel total when the total is the problem, not the one field. */
function dentsMessage(name, dents, issue) {
  if (issue === 'field')   return `${name} has a dent count that isn't a whole number.`;
  if (issue === 'missing') return `${name} needs a dent count in at least one size.`;
  return `${name} totals ${dentTotal(dents)} dents — the most one panel can take is ${MAX_DENTS}.`;
}

/** Which of an included panel's controls to mark invalid. */
function invalidPanelFields(panel) {
  const fields = [];
  if (dentsIssue(panel.dents)) fields.push('dents');
  if (!panel.severity) fields.push('severity');
  return fields;
}

function listPhrase(items) {
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function showErrors(errors) {
  clearAllErrors();
  showErrorSummary(Object.keys(errors).length);

  Object.entries(errors).forEach(([key, message]) => {
    const slot = errorSlot(key);
    if (slot) slot.textContent = message;

    if (key.startsWith('panel:')) {
      const name = key.slice('panel:'.length);
      const card = els.panelList.querySelector(`[data-panel="${name}"]`);
      if (!card) return;
      card.classList.add('has-error');
      invalidPanelFields(state.panels[name]).forEach((field) => {
        card.querySelectorAll(`[data-field="${field}"]`).forEach(markInvalid);
      });
    } else if (key !== 'panelSelection') {
      markInvalid(document.getElementById(key));
    }
  });

  // Move focus to the first invalid control: a screen reader announces its
  // label plus the linked error, and the page scrolls there for everyone else.
  // The panel-count error marks no control, so fall back to the car itself.
  const first = els.form.querySelector('.invalid')
    || (errors.panelSelection && els.diagram.querySelector('[data-panel]'));
  if (first) {
    first.focus({ preventScroll: true });
    first.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

/**
 * One announcement for a failed submit, instead of a dozen.
 * The per-field messages are passive text now: a screen reader reaches them
 * through aria-describedby when focus lands on the field they belong to.
 * This region carries the headline, and it's polite rather than assertive so
 * it doesn't talk over the first invalid field announcing itself.
 */
function showErrorSummary(count) {
  const box = document.getElementById('error-summary');
  box.textContent = count ? `Can't submit yet — ${count} ${count === 1 ? 'problem' : 'problems'} to fix.` : '';
  box.hidden = !count;
}

function hideErrorSummary() {
  showErrorSummary(0);
}

/** Message + invalid styling for one vehicle field (used by blur validation). */
function showFieldError(key, message) {
  const slot = errorSlot(key);
  if (slot) slot.textContent = message;
  markInvalid(document.getElementById(key));
}

function markInvalid(input) {
  if (!input) return;
  input.classList.add('invalid');
  input.setAttribute('aria-invalid', 'true');
}

function unmarkInvalid(input) {
  input.classList.remove('invalid');
  input.removeAttribute('aria-invalid');
}

function clearError(key) {
  hideErrorSummary();   // stale the moment anything is corrected
  const slot = errorSlot(key);
  if (slot) slot.textContent = '';
  const input = document.getElementById(key);
  if (input) unmarkInvalid(input);
}

/**
 * Find the <p> that displays the message for a given error key.
 * Keys like "panel:Trunk/Deck Lid" contain characters that would need escaping
 * in a CSS selector, so match on the attribute value directly instead.
 */
function errorSlot(key) {
  return [...document.querySelectorAll('[data-error-for]')]
    .find((el) => el.dataset.errorFor === key) || null;
}

function clearAllErrors() {
  hideErrorSummary();
  document.querySelectorAll('.field-error').forEach((el) => { el.textContent = ''; });
  document.querySelectorAll('.invalid').forEach(unmarkInvalid);
  document.querySelectorAll('.has-error').forEach((el) => el.classList.remove('has-error'));
}

/* ----------------------------------------------------------
   6. SUBMIT
   ---------------------------------------------------------- */

async function onSubmit(e) {
  e.preventDefault();

  // Let any photo still being processed land in state first, so a picture
  // picked a moment ago can't be missing from the report.
  if (photoJobs.size) await Promise.allSettled([...photoJobs]);

  const errors = validate();
  if (Object.keys(errors).length) {
    showErrors(errors);
    return;
  }

  clearAllErrors();
  const payload = buildPayload();

  // This is where a real app would do:
  //   await fetch('/api/reports', { method: 'POST', body: JSON.stringify(payload) })
  console.log('Submitted report:', payload);

  renderSummary(payload);
  showSummary();
}

/** Shape the state into the object the backend would receive. */
function buildPayload() {
  const v = state.vehicle;
  const panels = includedPanels().map((p) => ({
    name: p.name,
    // The distribution is the observation; the rest is derived from it.
    dents: Object.fromEntries(DENT_SIZES.map((s) => [s.value, countOf(p.dents, s.value)])),
    dentCount: dentTotal(p.dents),
    dentSize: modalSize(p.dents),          // the average, computed not guessed
    largestSize: largestInPanel(p.dents),
    severity: p.severity,
    // A real API would upload these as multipart files and store URLs; inline
    // data URLs are what a browser-only build has to work with.
    photos: p.photos.map((ph) => ({ name: ph.name, dataUrl: ph.dataUrl })),
  }));

  const totalDents = panels.reduce((sum, p) => sum + p.dentCount, 0);

  return {
    reportId: makeReportId(),
    submittedAt: new Date().toISOString(),
    vehicle: {
      year: v.year,
      make: v.make.trim(),
      model: v.model.trim(),
      vin: v.vin.trim() || null,
      color: v.color.trim(),
    },
    panels,
    totals: {
      panelCount: panels.length,
      totalDents,
      photoCount: panels.reduce((sum, p) => sum + p.photos.length, 0),
      worstSeverity: worstSeverity(panels),
      largestDentSize: largestSize(panels),
    },
  };
}

function makeReportId() {
  const d = new Date();
  const stamp = [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `PDR-${stamp}-${rand}`;
}

/** Rank by the ordering of the reference lists — no separate lookup table to keep in sync. */
function worstSeverity(panels) {
  const order = SEVERITIES.map((s) => s.value);
  return panels.reduce(
    (worst, p) => (order.indexOf(p.severity) > order.indexOf(worst) ? p.severity : worst),
    order[0]
  );
}

function largestSize(panels) {
  const order = DENT_SIZES.map((s) => s.value);
  return panels.reduce(
    (biggest, p) => (order.indexOf(p.largestSize) > order.indexOf(biggest) ? p.largestSize : biggest),
    order[0]
  );
}

/* ----------------------------------------------------------
   Rendering the summary
   ---------------------------------------------------------- */

function renderSummary(payload) {
  const { vehicle: v, panels, totals } = payload;

  document.getElementById('report-id').textContent = payload.reportId;

  document.getElementById('summary-vehicle').innerHTML = `
    <div class="veh-title">${esc(v.year)} ${esc(v.make)} ${esc(v.model)}</div>
    <div class="veh-meta">
      ${esc(v.color)}
      ${v.vin ? ` · VIN <span class="mono">${esc(v.vin)}</span>` : ' · VIN not provided'}
      · Submitted ${new Date(payload.submittedAt).toLocaleString()}
    </div>`;

  document.getElementById('summary-rows').innerHTML = panels
    .map(
      (p) => `
      <tr>
        <td>${esc(p.name)}</td>
        <td class="num">${p.dentCount}</td>
        <td>${esc(dentBreakdown(p.dents).join(', '))}</td>
        <td>${esc(p.severity)}</td>
        <td class="num">${p.photos.length || '—'}</td>
      </tr>`
    )
    .join('');

  document.getElementById('summary-foot').innerHTML = `
    <tr>
      <td>Total (${totals.panelCount} panels)</td>
      <td class="num">${totals.totalDents}</td>
      <td colspan="2"></td>
      <td class="num">${totals.photoCount || '—'}</td>
    </tr>`;

  paintReportDiagram(panels);
  renderSummaryPhotos(panels);

  // Only the two counts are figures. Worst severity and largest size are
  // categorical, and setting "Half Dollar" at 32px would wrap it to two lines
  // for no gain — they read better as the qualifiers on the numbers.
  document.getElementById('summary-stats').innerHTML = [
    ['Total dents', totals.totalDents],
    ['Panels damaged', totals.panelCount],
  ]
    .map(
      ([label, value]) => `
      <div class="stat">
        <div class="stat-label">${label}</div>
        <div class="stat-value">${value}</div>
      </div>`
    )
    .join('');

  document.getElementById('summary-qualifiers').innerHTML = [
    ['Worst severity', totals.worstSeverity],
    ['Largest dent size', totals.largestDentSize],
  ]
    .map(([label, value]) => `<span class="qual">${label} <strong>${esc(value)}</strong></span>`)
    .join('');
}

/** Damage photos, grouped by panel. The whole card hides when there are none. */
function renderSummaryPhotos(panels) {
  const card = document.getElementById('summary-photos-card');
  const withPhotos = panels.filter((p) => p.photos.length);

  card.hidden = withPhotos.length === 0;
  if (card.hidden) return;

  document.getElementById('summary-photos').innerHTML = withPhotos
    .map(
      (p) => `
      <div class="photo-group">
        <h3 class="photo-group-title">${esc(p.name)}
          <span>${p.dentCount} dents · ${esc(p.dentSize)} · ${esc(p.severity)} ·
                ${p.photos.length} photo${p.photos.length === 1 ? '' : 's'}</span></h3>
        <div class="photo-grid">
          ${p.photos
            .map((ph) => `<img src="${esc(ph.dataUrl)}" alt="${esc(p.name)} damage photo — ${esc(ph.name)}" />`)
            .join('')}
        </div>
      </div>`
    )
    .join('');
}

/** Anything a user typed goes through this before hitting innerHTML. */
function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

/* ----------------------------------------------------------
   View switching
   ---------------------------------------------------------- */

function showSummary() {
  els.form.hidden = true;
  els.summaryView.hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  // Move focus into the new view — otherwise it's stranded on a hidden button
  // and a keyboard or screen-reader user is left somewhere that no longer exists.
  document.getElementById('summary-banner').focus({ preventScroll: true });
}

function showForm() {
  els.summaryView.hidden = true;
  els.form.hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  els.yearSelect.focus({ preventScroll: true });
}

function newReport() {
  state = blankState();
  clearDraft();
  syncDomFromState();
  clearAllErrors();
  hideSizeNotice();
  showForm();
}

/* ----------------------------------------------------------
   7. DRAFT PERSISTENCE
   A hail report takes a few minutes to fill in. Losing it to a
   stray refresh is the kind of thing that makes people hate a tool.
   ---------------------------------------------------------- */

function saveDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(state));
  } catch {
    // Usually the quota, and photos are what fill it. Losing the typed report
    // to save pictures would be the wrong trade, so retry without them.
    try {
      const lean = { ...state, panels: {} };
      Object.entries(state.panels).forEach(([name, p]) => { lean.panels[name] = { ...p, photos: [] }; });
      localStorage.setItem(DRAFT_KEY, JSON.stringify(lean));
    } catch {
      /* private browsing or still no room — the form works, just without recovery */
    }
  }
}

function loadDraft() {
  // Panels whose stored dent size no longer exists in DENT_SIZES. Returned so
  // init() can say something about it instead of the size just vanishing.
  const staleSize = [];

  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return staleSize;
    const saved = JSON.parse(raw);

    // A draft is the only input that doesn't arrive through the constrained
    // UI, so treat it like external data: keep only known keys, coerce types,
    // and check enum fields against the reference lists. Merging onto a fresh
    // state also means a change to PANELS can't break an old draft.
    const sizes      = new Set(DENT_SIZES.map((s) => s.value));
    const severities = new Set(SEVERITIES.map((s) => s.value));

    Object.keys(state.vehicle).forEach((key) => {
      const value = saved.vehicle?.[key];
      if (typeof value === 'string') state.vehicle[key] = value;
    });

    PANELS.forEach((name) => {
      const p = saved.panels?.[name];
      if (!p) return;

      const dents = blankDents();
      let unbucketed = false;

      if (p.dents && typeof p.dents === 'object') {
        DENT_SIZES.forEach((s) => {
          const v = p.dents[s.value];
          if (typeof v === 'string' || typeof v === 'number') dents[s.value] = String(v);
        });
      } else if (p.dentCount === 0 || (p.dentCount && p.dentCount !== '')) {
        // Old shape: one count and a chosen average. Putting the whole count
        // in that bucket is a faithful reading — the tech asserted those dents
        // averaged that size — and it round-trips, because the modal size of
        // the result is the size they picked. Lossless, so no notice.
        if (sizes.has(p.dentSize)) dents[p.dentSize] = String(p.dentCount);
        // Older still: a size from before the coin standard, which maps to no
        // bucket at all. The count can't be placed without inventing a size,
        // so it goes and the notice asks for the counts again. Guessing a
        // bucket is exactly what this whole change exists to stop.
        else if (p.dentSize) unbucketed = true;
      }
      if (unbucketed && p.included === true) staleSize.push(name);

      state.panels[name] = {
        included:  p.included === true,
        dents,
        severity:  severities.has(p.severity) ? p.severity : '',
        // Only keep entries that really are inline images — a data URL goes
        // straight into an img src, so this is the boundary that has to hold.
        photos: Array.isArray(p.photos)
          ? p.photos
              .filter((ph) => ph && typeof ph.dataUrl === 'string' && /^data:image\/[a-z+]+;base64,/i.test(ph.dataUrl))
              .slice(0, MAX_PHOTOS)
              .map((ph) => ({
                id: `p${++photoSeq}`,
                name: typeof ph.name === 'string' ? ph.name : 'photo.jpg',
                dataUrl: ph.dataUrl,
              }))
          : [],
      };
    });
  } catch {
    clearDraft();
  }

  return staleSize;
}

function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
}

/**
 * A draft saved under the old size list restores with those sizes cleared.
 * Say so once, plainly, rather than letting the shop find out at submit.
 */
function showSizeNotice(panelNames) {
  if (!panelNames.length) return;
  document.getElementById('size-notice-text').textContent =
    `Dent sizes now use the coin standard. Enter the counts again for ${listPhrase(panelNames)}.`;
  document.getElementById('size-notice').hidden = false;
}

function hideSizeNotice() {
  document.getElementById('size-notice').hidden = true;
}

/** Push the whole state object back into the DOM (used on load and on reset). */
function syncDomFromState() {
  Object.entries(state.vehicle).forEach(([key, value]) => {
    const input = document.getElementById(key);
    if (input) input.value = value;
  });

  PANELS.forEach((name) => {
    const p = state.panels[name];
    const card = els.panelList.querySelector(`[data-panel="${name}"]`);
    card.querySelectorAll('[data-field="dents"]').forEach((el) => {
      el.value = p.dents[el.dataset.size] ?? '';
    });
    card.querySelector('[data-field="severity"]').value = p.severity;
    card.hidden = !p.included;
    card.classList.toggle('is-on', p.included);
    renderPhotos(name);   // also refreshes the badge
    paintPanel(name);     // fill, dent count and aria-checked on the car
  });

  updateTotals();
}

/* ----------------------------------------------------------
   Start up
   ---------------------------------------------------------- */

function init() {
  buildYearOptions();
  buildPanelCards();
  buildHatchDefs();
  buildDiagram();
  buildReportDiagram();
  buildLegends();
  bindEvents();
  const staleSize = loadDraft();
  syncDomFromState();
  showSizeNotice(staleSize);
}

init();
