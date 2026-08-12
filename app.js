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
const DENT_SIZES = [
  { value: 'Dime',        label: 'Dime (~17.9 mm)' },
  { value: 'Nickel',      label: 'Nickel (~21.2 mm)' },
  { value: 'Quarter',     label: 'Quarter (~24.3 mm)' },
  { value: 'Half Dollar', label: 'Half Dollar (~30.6 mm)' },
  { value: 'Oversized',   label: 'Oversized (larger than a half dollar)' },
];

const SEVERITIES = [
  { value: 'Light',    label: 'Light — shallow, easy access' },
  { value: 'Moderate', label: 'Moderate — deeper or braced areas' },
  { value: 'Heavy',    label: 'Heavy — deep, tight, or stretched metal' },
];

const MIN_DENTS = 1;
const MAX_DENTS = 500;
const DRAFT_KEY = 'pdr-logic:draft:v1';

// Photos: capped and downscaled so a full 11-panel report with pictures
// still fits comfortably in localStorage and in a printed report.
const MAX_PHOTOS = 4;        // per panel
const PHOTO_MAX_DIM = 1000;  // px, longest edge after downscaling
const PHOTO_QUALITY = 0.72;  // JPEG quality for stored photos

/* ----------------------------------------------------------
   2. STATE
   Single source of truth. The DOM is only ever a reflection
   of this object, which makes validation and submission easy:
   we never have to go scraping inputs to find out what's set.
   ---------------------------------------------------------- */

function blankPanel() {
  return { included: false, dentCount: '', dentSize: '', severity: '', photos: [] };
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
                 min="${MIN_DENTS}" max="${MAX_DENTS}" step="1" inputmode="numeric" placeholder="0"
                 aria-describedby="err-panel-${i}" />
        </div>

        <div class="field">
          <label for="size-${i}">Average dent size</label>
          <select id="size-${i}" data-field="dentSize" aria-describedby="err-panel-${i}">${optionsHtml(DENT_SIZES)}</select>
        </div>

        <div class="field">
          <label for="sev-${i}">Severity</label>
          <select id="sev-${i}" data-field="severity" aria-describedby="err-panel-${i}">${optionsHtml(SEVERITIES)}</select>
        </div>

        <div class="field photo-field">
          <span class="photo-label">Photos <span class="optional">optional, up to ${MAX_PHOTOS}</span></span>
          <div class="photo-row" data-photo-row></div>
        </div>

        <p class="field-error" id="err-panel-${i}" data-error-for="panel:${name}" role="alert"></p>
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

  // --- Panel fields ---
  // Delegated listeners cover every panel card, so nothing needs rebinding
  // when the cards are generated. `change` handles the checkbox and selects;
  // `input` is added for the dent count so the running total updates as the
  // number is typed (the extra `change` on blur repeats the same idempotent
  // update, which is harmless). `focusout` is the bubbling form of `blur`.
  els.panelList.addEventListener('change', onPanelChange);
  els.panelList.addEventListener('input', (e) => {
    if (e.target.dataset.field === 'dentCount') onPanelChange(e);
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
  card.querySelectorAll('.invalid').forEach(unmarkInvalid);
  updateBadge(name);
  updateTotals();
  saveDraft();
}

/**
 * Blur check for the dent count: flags a value that is present but out of
 * range. An empty count isn't an error yet — checking a panel auto-focuses
 * this field, and blurring straight out of it (to tick the next panel, say)
 * shouldn't scold the user for a field they haven't gotten to.
 */
function onPanelBlur(e) {
  if (e.target.dataset.field !== 'dentCount') return;

  const card = e.target.closest('.panel');
  const name = card.dataset.panel;
  const panel = state.panels[name];

  if (panel.included && dentCountIssue(panel.dentCount) === 'range') {
    const slot = errorSlot(`panel:${name}`);
    if (slot) slot.textContent = `${name} needs a dent count between ${MIN_DENTS} and ${MAX_DENTS}.`;
    card.classList.add('has-error');
    markInvalid(e.target);
  }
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
  if (p.dentCount) bits.push(`${p.dentCount} dents`);
  if (p.dentSize) bits.push(p.dentSize);
  if (p.severity) bits.push(p.severity);
  if (p.photos.length) bits.push(`${p.photos.length} photo${p.photos.length === 1 ? '' : 's'}`);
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
  clearError('panels');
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

  const included = includedPanels();
  if (included.length === 0) {
    errors.panels = 'Add at least one damaged panel before submitting.';
  }

  included.forEach((p) => {
    const missing = [];
    const issue = dentCountIssue(p.dentCount);

    if (issue === 'missing') missing.push('a dent count');
    else if (issue === 'range') missing.push(`a dent count between ${MIN_DENTS} and ${MAX_DENTS}`);
    if (!p.dentSize) missing.push('an average dent size');
    if (!p.severity) missing.push('a severity');

    if (missing.length) {
      errors[`panel:${p.name}`] = `${p.name} needs ${listPhrase(missing)}.`;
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
 * '' → 'missing' (absent content, so it waits for submit).
 * Non-numeric, non-integer, or outside MIN_DENTS–MAX_DENTS → 'range'.
 * Number.isInteger(NaN) is false, so non-numeric falls through to 'range'
 * on its own — a number input blanks itself on junk, so that path only
 * really comes from a hand-edited draft.
 */
function dentCountIssue(raw) {
  const count = Number(raw);
  if (raw === '') return 'missing';
  if (!Number.isInteger(count) || count < MIN_DENTS || count > MAX_DENTS) return 'range';
  return null;
}

/** Which of an included panel's three fields are unfilled or out of range. */
function invalidPanelFields(panel) {
  const fields = [];
  if (dentCountIssue(panel.dentCount)) fields.push('dentCount');
  if (!panel.dentSize) fields.push('dentSize');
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

  Object.entries(errors).forEach(([key, message]) => {
    const slot = errorSlot(key);
    if (slot) slot.textContent = message;

    if (key.startsWith('panel:')) {
      const name = key.slice('panel:'.length);
      const card = els.panelList.querySelector(`[data-panel="${name}"]`);
      if (!card) return;
      card.classList.add('has-error');
      invalidPanelFields(state.panels[name]).forEach((field) => {
        markInvalid(card.querySelector(`[data-field="${field}"]`));
      });
    } else if (key !== 'panels') {
      markInvalid(document.getElementById(key));
    }
  });

  // Move focus to the first invalid control: a screen reader announces its
  // label plus the linked error, and the page scrolls there for everyone else.
  // "No panels selected" marks no control, so fall back to the first checkbox.
  const first = els.form.querySelector('.invalid') || (errors.panels && document.getElementById('panel-0'));
  if (first) {
    first.focus({ preventScroll: true });
    first.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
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
    dentCount: Number(p.dentCount),
    dentSize: p.dentSize,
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
        <td><span class="sev sev-${esc(p.severity.toLowerCase())}">${esc(p.severity)}</span></td>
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

  renderSummaryPhotos(panels);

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
        <h3 class="photo-group-title">${esc(p.name)} <span>${p.photos.length} photo${p.photos.length === 1 ? '' : 's'}</span></h3>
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

      // A draft written before the coin standard carries sizes that are no
      // longer options. Clear the size and keep everything else — guessing
      // which coin an old "Medium" meant would be inventing estimate data.
      // Only panels actually in the report need a re-pick before submit.
      const keepSize = sizes.has(p.dentSize);
      if (!keepSize && p.dentSize && p.included === true) staleSize.push(name);

      state.panels[name] = {
        included:  p.included === true,
        dentCount: typeof p.dentCount === 'string' || typeof p.dentCount === 'number' ? String(p.dentCount) : '',
        dentSize:  keepSize ? p.dentSize : '',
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
    `Dent sizes now use the coin standard. Pick a size again for ${listPhrase(panelNames)}.`;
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
    card.querySelector('[data-field="included"]').checked = p.included;
    card.querySelector('[data-field="dentCount"]').value = p.dentCount;
    card.querySelector('[data-field="dentSize"]').value = p.dentSize;
    card.querySelector('[data-field="severity"]').value = p.severity;
    card.classList.toggle('is-on', p.included);
    card.querySelector('.panel-fields').hidden = !p.included;
    renderPhotos(name);   // also refreshes the badge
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
  const staleSize = loadDraft();
  syncDomFromState();
  showSizeNotice(staleSize);
}

init();
