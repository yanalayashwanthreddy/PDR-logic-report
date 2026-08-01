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

// Labels use the coin sizing that PDR estimators actually work from.
const DENT_SIZES = [
  { value: 'Small',     label: 'Small — dime (up to ½")' },
  { value: 'Medium',    label: 'Medium — nickel to quarter (½"–1")' },
  { value: 'Large',     label: 'Large — half dollar (1"–2")' },
  { value: 'Oversized', label: 'Oversized — larger than 2"' },
];

const SEVERITIES = [
  { value: 'Light',    label: 'Light — shallow, easy access' },
  { value: 'Moderate', label: 'Moderate — deeper or braced areas' },
  { value: 'Heavy',    label: 'Heavy — deep, tight, or stretched metal' },
];

const MIN_DENTS = 1;
const MAX_DENTS = 100;
const DRAFT_KEY = 'pdr-logic:draft:v1';

/* ----------------------------------------------------------
   2. STATE
   Single source of truth. The DOM is only ever a reflection
   of this object, which makes validation and submission easy:
   we never have to go scraping inputs to find out what's set.
   ---------------------------------------------------------- */

function blankPanel() {
  return { included: false, dentCount: '', dentSize: '', severity: '' };
}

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

/**
 * One collapsible card per panel. The detail fields exist in the DOM
 * from the start and are just hidden — simpler than creating and
 * destroying nodes, and it means a half-filled panel keeps its values
 * if the shop toggles it off and back on.
 */
function buildPanelCards() {
  els.panelList.innerHTML = PANELS.map(
    (name, i) => `
    <div class="panel" data-panel="${name}">
      <label class="panel-toggle" for="panel-${i}">
        <input type="checkbox" id="panel-${i}" data-field="included" />
        <span>${name}</span>
        <span class="panel-badge" data-badge></span>
      </label>

      <div class="panel-fields" hidden>
        <div class="field">
          <label for="dents-${i}">Dents (${MIN_DENTS}–${MAX_DENTS})</label>
          <input type="number" id="dents-${i}" data-field="dentCount"
                 min="${MIN_DENTS}" max="${MAX_DENTS}" step="1" inputmode="numeric" placeholder="0" />
        </div>

        <div class="field">
          <label for="size-${i}">Average dent size</label>
          <select id="size-${i}" data-field="dentSize">${optionsHtml(DENT_SIZES)}</select>
        </div>

        <div class="field">
          <label for="sev-${i}">Severity</label>
          <select id="sev-${i}" data-field="severity">${optionsHtml(SEVERITIES)}</select>
        </div>

        <p class="field-error" data-error-for="panel:${name}"></p>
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

  // --- Panel fields ---
  // One delegated listener covers every panel card, so nothing needs rebinding
  // when the cards are generated. `change` handles the checkbox and selects;
  // `input` is added for the dent count only, so the running total updates as
  // the number is typed rather than waiting for blur.
  els.panelList.addEventListener('change', onPanelChange);
  els.panelList.addEventListener('input', (e) => {
    if (e.target.dataset.field === 'dentCount') onPanelChange(e);
  });

  // --- Buttons ---
  els.form.addEventListener('submit', onSubmit);
  document.getElementById('clear-panels').addEventListener('click', clearPanels);
  document.getElementById('edit-report').addEventListener('click', showForm);
  document.getElementById('new-report').addEventListener('click', newReport);
  document.getElementById('print-report').addEventListener('click', () => window.print());
  document.getElementById('copy-json').addEventListener('click', copyJson);
}

function onPanelChange(e) {
  const field = e.target.dataset.field;
  if (!field) return;

  const card = e.target.closest('.panel');
  const name = card.dataset.panel;
  const panel = state.panels[name];

  if (field === 'included') {
    panel.included = e.target.checked;
    card.classList.toggle('is-on', panel.included);
    card.querySelector('.panel-fields').hidden = !panel.included;
    // Focus the dent count so the shop can keep typing without reaching for the mouse.
    if (panel.included) card.querySelector('[data-field="dentCount"]').focus();
    clearError('panels');
  } else {
    panel[field] = e.target.value;
  }

  clearError(`panel:${name}`);
  card.classList.remove('has-error');
  updateBadge(name);
  updateTotals();
  saveDraft();
}

/** Small right-aligned recap on each collapsed/filled panel row. */
function updateBadge(name) {
  const p = state.panels[name];
  const badge = els.panelList.querySelector(`[data-panel="${name}"] [data-badge]`);
  if (!p.included) { badge.textContent = ''; return; }
  const bits = [];
  if (p.dentCount) bits.push(`${p.dentCount} dents`);
  if (p.dentSize) bits.push(p.dentSize);
  if (p.severity) bits.push(p.severity);
  badge.textContent = bits.join(' · ');
}

function updateTotals() {
  const included = includedPanels();
  const dents = included.reduce((sum, p) => sum + (parseInt(p.dentCount, 10) || 0), 0);
  els.totalPanels.textContent = included.length;
  els.totalDents.textContent = dents;
}

function includedPanels() {
  return PANELS.map((name) => ({ name, ...state.panels[name] })).filter((p) => p.included);
}

function clearPanels() {
  PANELS.forEach((name) => { state.panels[name] = blankPanel(); });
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

  // VIN is optional — but if one is entered it has to be a real VIN.
  // Standard 17 characters, and I/O/Q are excluded to avoid 1/0 confusion.
  if (v.vin.trim()) {
    const vin = v.vin.trim();
    if (vin.length !== 17) {
      errors.vin = `VIN must be exactly 17 characters (currently ${vin.length}).`;
    } else if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) {
      errors.vin = 'VIN contains invalid characters (letters I, O and Q are not used).';
    }
  }

  const included = includedPanels();
  if (included.length === 0) {
    errors.panels = 'Add at least one damaged panel before submitting.';
  }

  included.forEach((p) => {
    const missing = [];
    const count = Number(p.dentCount);

    if (p.dentCount === '' || Number.isNaN(count)) {
      missing.push('a dent count');
    } else if (!Number.isInteger(count) || count < MIN_DENTS || count > MAX_DENTS) {
      missing.push(`a dent count between ${MIN_DENTS} and ${MAX_DENTS}`);
    }
    if (!p.dentSize) missing.push('an average dent size');
    if (!p.severity) missing.push('a severity');

    if (missing.length) {
      errors[`panel:${p.name}`] = `${p.name} needs ${listPhrase(missing)}.`;
    }
  });

  return errors;
}

function listPhrase(items) {
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function showErrors(errors) {
  clearAllErrors();

  Object.entries(errors).forEach(([key, message]) => {
    const slot = errorSlot(key);
    if (slot) slot.textContent = message;

    if (key.startsWith('panel:')) {
      const name = key.slice('panel:'.length);
      els.panelList.querySelector(`[data-panel="${name}"]`)?.classList.add('has-error');
    } else {
      document.getElementById(key)?.classList.add('invalid');
    }
  });

  // Scroll the first problem into view so nothing is missed off-screen.
  const first = document.querySelector('.field-error:not(:empty)');
  if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function clearError(key) {
  const slot = errorSlot(key);
  if (slot) slot.textContent = '';
  document.getElementById(key)?.classList.remove('invalid');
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
  document.querySelectorAll('.field-error').forEach((el) => { el.textContent = ''; });
  document.querySelectorAll('.invalid').forEach((el) => el.classList.remove('invalid'));
  document.querySelectorAll('.has-error').forEach((el) => el.classList.remove('has-error'));
}

/* ----------------------------------------------------------
   6. SUBMIT
   ---------------------------------------------------------- */

function onSubmit(e) {
  e.preventDefault();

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
    dentCount: Number(p.dentCount),
    dentSize: p.dentSize,
    severity: p.severity,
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
    (biggest, p) => (order.indexOf(p.dentSize) > order.indexOf(biggest) ? p.dentSize : biggest),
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
        <td>${esc(p.dentSize)}</td>
        <td><span class="sev sev-${p.severity.toLowerCase()}">${esc(p.severity)}</span></td>
      </tr>`
    )
    .join('');

  document.getElementById('summary-foot').innerHTML = `
    <tr>
      <td>Total (${totals.panelCount} panels)</td>
      <td class="num">${totals.totalDents}</td>
      <td colspan="2"></td>
    </tr>`;

  document.getElementById('summary-stats').innerHTML = [
    ['Panels damaged', totals.panelCount],
    ['Total dents', totals.totalDents],
    ['Largest dent size', totals.largestDentSize],
    ['Worst severity', totals.worstSeverity],
  ]
    .map(
      ([label, value]) => `
      <div class="stat">
        <div class="stat-label">${label}</div>
        <div class="stat-value">${esc(String(value))}</div>
      </div>`
    )
    .join('');

  document.getElementById('json-output').textContent = JSON.stringify(payload, null, 2);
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
}

function showForm() {
  els.summaryView.hidden = true;
  els.form.hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function newReport() {
  state = blankState();
  clearDraft();
  syncDomFromState();
  clearAllErrors();
  showForm();
}

async function copyJson() {
  const btn = document.getElementById('copy-json');
  const text = document.getElementById('json-output').textContent;
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied';
  } catch {
    // Clipboard API is blocked on file:// in some browsers — fall back to selecting the text.
    const range = document.createRange();
    range.selectNodeContents(document.getElementById('json-output'));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    btn.textContent = 'Press ⌘C';
  }
  setTimeout(() => { btn.textContent = 'Copy JSON'; }, 1800);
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
    /* private browsing / storage full — the form still works, just without recovery */
  }
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    // Merge onto a fresh state so a change to PANELS can't break an old draft.
    state.vehicle = { ...state.vehicle, ...saved.vehicle };
    PANELS.forEach((name) => {
      if (saved.panels && saved.panels[name]) {
        state.panels[name] = { ...blankPanel(), ...saved.panels[name] };
      }
    });
  } catch {
    clearDraft();
  }
}

function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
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
    card.querySelector('[data-field="included"]').checked = p.included;
    card.querySelector('[data-field="dentCount"]').value = p.dentCount;
    card.querySelector('[data-field="dentSize"]').value = p.dentSize;
    card.querySelector('[data-field="severity"]').value = p.severity;
    card.classList.toggle('is-on', p.included);
    card.querySelector('.panel-fields').hidden = !p.included;
    updateBadge(name);
  });

  updateTotals();
}

/* ----------------------------------------------------------
   Start up
   ---------------------------------------------------------- */

function init() {
  buildYearOptions();
  buildPanelCards();
  bindEvents();
  loadDraft();
  syncDomFromState();
}

init();
