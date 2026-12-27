// Car Compare front end (vanilla JS, no build step). Cost maths: costs.js.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const state = { results: [], shortlist: [], settings: loadSettings(), budget: 'price', lastSearch: null, coe: null, coeRange: 3, marketKey: null };

// ---------- formatting ----------
const DAY = 864e5;
const money = (n) => (n == null || isNaN(n) ? '—' : 'S$' + Math.round(n).toLocaleString('en-SG'));
const num = (n, unit = '') => (n == null || isNaN(n) ? '—' : Math.round(n).toLocaleString('en-SG') + unit);
const km = (n) => num(n, ' km');
const yrs = (n) => {
  if (n == null) return '—';
  const months = Math.round(n * 12);
  return months < 12 ? `${months}m` : `${Math.floor(months / 12)}y ${months % 12}m`;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');
const EST = '<span class="est-tag">est.</span>';
const CAR_SVG = '<svg viewBox="0 0 64 64"><path d="M14 38l5-11a6 6 0 0 1 5.5-3.5h15A6 6 0 0 1 45 27l5 11v7a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-2H21v2a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2z"/></svg>';

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body && JSON.stringify(opts.body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.signIn) Account.signedOut(); // session ended (e.g. password reset)
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

// ---------- settings (kept in this browser) ----------
function loadSettings() {
  try {
    return { ...CarCosts.DEFAULTS, ...JSON.parse(localStorage.getItem('cc-settings') || '{}') };
  } catch {
    return { ...CarCosts.DEFAULTS };
  }
}
function saveSettings() {
  try {
    localStorage.setItem('cc-settings', JSON.stringify(state.settings));
  } catch {}
}
function fillSettingsForm() {
  const f = $('#settings-form');
  for (const el of f.elements) if (el.name) el.value = state.settings[el.name] ?? '';
  const s = state.settings;
  $('#assumptions-summary').textContent =
    `${num(s.annualKm)} km/yr · ${s.loanPct === 'max' ? 'max loan' : s.loanPct + '% loan'} @ ${s.interestRate}% · parking ${money(s.parkingPerMonth)}/mth`;
}
$('#settings-form').addEventListener('input', (e) => {
  const el = e.target;
  if (!el.name) return;
  const TEXT = ['workshop'];
  const OPTIONAL = ['insuranceOverride', 'maintenanceOverride']; // blank = let the app estimate
  const v = el.value === '' ? null : TEXT.includes(el.name) || (el.name === 'loanPct' && el.value === 'max') ? el.value : Number(el.value);
  state.settings[el.name] = v ?? (OPTIONAL.includes(el.name) ? null : CarCosts.DEFAULTS[el.name]);
  saveSettings();
  renderCompare(false);
  updateBudgetNote();
  renderResults();
});
$('#reset-settings').addEventListener('click', () => {
  state.settings = { ...CarCosts.DEFAULTS };
  saveSettings();
  renderCompare();
  updateBudgetNote();
  renderResults();
});

// ---------- tabs ----------
function showTab(name) {
  $$('.tabs button').forEach((x) => x.classList.toggle('active', x.dataset.tab === name));
  $$('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
  if (name === 'compare') renderCompare();
  if (name === 'market') loadMarket();
  if (name === 'alerts') loadAlertsTab();
  updateCompareBar();
  window.scrollTo({ top: 0 });
}
$$('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
$('#compare-bar-go').addEventListener('click', () => showTab('compare'));

function updateCompareBar() {
  const n = state.shortlist.length;
  const onSearch = $('#tab-search').classList.contains('active');
  $('#compare-bar').hidden = !(n && onSearch);
  $('#compare-bar-text').textContent = `${n} car${n === 1 ? '' : 's'} picked`;
}

// ---------- budget: car price or monthly ----------
$$('input[name=budget]').forEach((r) =>
  r.addEventListener('change', () => {
    state.budget = r.value;
    const monthly = state.budget === 'monthly';
    $('#price-range').hidden = monthly;
    $('#monthly-range').hidden = !monthly;
    $('#monthly-options').hidden = !monthly;
    if (monthly && $('#sort').value === 'price') $('#sort').value = 'monthly';
    updateBudgetNote();
    renderResults();
  })
);
['#min-mth', '#max-mth', '#include-running'].forEach((sel) => $(sel).addEventListener('input', renderResults));

function updateBudgetNote() {
  const s = state.settings;
  const loanText = s.loanPct === 'max' ? 'the most you can borrow (60–70%)' : `a ${s.loanPct}% loan`;
  const text =
    s.loanPct !== 'max' && !Number(s.loanPct)
      ? "You've set no loan (cash), so there's no instalment. "
      : `Assumes ${loanText} at ${s.interestRate}% flat over up to ${Math.min(s.loanYears || 7, 7)} years (shorter if the COE runs out sooner). `;
  $('#budget-note').innerHTML = esc(text) + '<a data-goto-assumptions>Change</a>';
}
$('#budget-note').addEventListener('click', (e) => {
  if (!e.target.matches('[data-goto-assumptions]')) return;
  showTab('compare');
  if (state.shortlist.length) $('#assumptions').open = true;
});

function budgetFor(l) {
  return CarCosts.monthlyBudget(l, state.settings, $('#include-running').checked);
}

// ---------- search ----------
$('#search-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#q').value.trim();
  closeSuggest();
  rememberSearch(q);
  $('#q').blur(); // hide the phone keyboard so results are visible
  const srcs = $$('input[name=src]:checked').map((i) => i.value);
  if (!srcs.length) return setStatus('', '<span class="err">Pick at least one site.</span>');
  const params = new URLSearchParams({ q, sources: srcs.join(',') });
  if (state.budget === 'price') {
    if ($('#min').value) params.set('minPrice', $('#min').value);
    if ($('#max').value) params.set('maxPrice', $('#max').value);
  } else {
    // Only an upper price bound is safe: a cheap car with little COE left can still have a big instalment.
    const cap = CarCosts.maxPriceForMonthly(Number($('#max-mth').value), state.settings);
    if (cap) params.set('maxPrice', cap);
  }

  $('#empty-search').hidden = true;
  setStatus('', `<span class="spinner"></span>Searching ${srcs.map(sourceLabel).join(', ')}…`);
  $('#results').innerHTML = Array.from({ length: 4 }, () => '<li class="skeleton" aria-hidden="true"><div class="sk img"></div><div class="pad"><div class="sk" style="height:16px;width:85%"></div><div class="sk" style="height:26px;width:45%"></div><div class="sk" style="height:14px;width:70%"></div></div></li>').join('');
  $('#results-toolbar').hidden = true;
  try {
    // Show each site's cars as soon as that site answers; slower sites keep loading underneath.
    const bySite = {};
    const siteErrs = {};
    const progress = () => {
      const parts = srcs.map((src) =>
        src in bySite
          ? siteErrs[src]
            ? `<span class="sp-site fail">${esc(sourceLabel(src))}: couldn’t search</span>`
            : `<span class="sp-site done">${esc(sourceLabel(src))}: ${bySite[src].length} car${bySite[src].length === 1 ? '' : 's'}</span>`
          : `<span class="sp-site wait"><span class="spinner"></span>${esc(sourceLabel(src))}: searching…</span>`
      );
      setStatus('', `<span class="site-progress">${parts.join('')}</span>`);
    };
    const data = await searchStream('/api/search?' + params + '&stream=1', (msg) => {
      if (msg.type !== 'site') return;
      bySite[msg.site] = msg.results;
      if (msg.error) siteErrs[msg.site] = msg.error;
      state.results = Object.values(bySite).flat();
      if (Object.keys(bySite).length < srcs.length) {
        progress();
        if (state.results.length) {
          $('#results-toolbar').hidden = false;
          renderResults();
        }
      }
    });
    state.results = data.results;
    state.lastSearch = { key: data.key, saved: data.saved, params: Object.fromEntries(params) };
    renderSaveRow();
    const errs = Object.entries(data.errors || {}).map(([s, m]) => `<span class="err"><b>${esc(s)}:</b> ${esc(m)}</span>`).join('');
    const fOn = CarFilters.chips(state.filters).map((c) => c.label);
    setStatus(data.count ? (fOn.length ? `Your filters are still on: ${fOn.join(', ')}.` : '') : 'No cars found for that search.', errs);
    renderResults();
  } catch (err) {
    setStatus('', `<span class="err">${esc(err.message)}</span>`);
  }
});
$('#sort').addEventListener('change', renderResults);

// Reads the search answer line by line (one line per site, then the full result).
// Falls back to waiting for everything if the connection doesn't stream.
async function searchStream(url, onLine) {
  const res = await fetch(url, { headers: { Accept: 'application/x-ndjson' } });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.signIn) Account.signedOut();
    throw new Error(data.error || res.statusText);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let done = null;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const text = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!text) continue;
      const msg = JSON.parse(text);
      if (msg.type === 'done') done = msg;
      else onLine(msg);
    }
    if (end) break;
  }
  if (!done) throw new Error('The search was cut off. Try again.');
  return done;
}

function setStatus(text, html = '') {
  $('#status').innerHTML = esc(text) + html;
}

// When a car was put up for sale: the site's own date if it gives one, else when this app first saw it.
function postedTime(l) {
  return Date.parse(l.postedAt || '') || l.history?.firstSeen || null;
}

function sortList(list, key) {
  const dir = key === 'coeYearsLeft' || key === 'posted' ? -1 : 1;
  const val = key === 'monthly' ? (l) => l._budget?.total : key === 'posted' ? postedTime : (l) => l[key];
  return [...list].sort((a, b) => (val(a) == null) - (val(b) == null) || (val(a) - val(b)) * dir);
}

function inMonthlyRange(l) {
  if (state.budget !== 'monthly') return true;
  const lo = Number($('#min-mth').value) || null;
  const hi = Number($('#max-mth').value) || null;
  if (!lo && !hi) return true;
  const t = l._budget?.total;
  if (t == null) return false; // no price, can't tell
  return (!lo || t >= lo) && (!hi || t <= hi);
}

function renderResults() {
  const all = state.results.map((l) => ({ ...l, _budget: budgetFor(l) }));
  const inBudget = all.filter(inMonthlyRange);
  const list = sortList(inBudget.filter((l) => CarFilters.passes(l, state.filters)), $('#sort').value);
  state.shown = list;
  const overBudget = all.length - inBudget.length;
  const cashOnly = state.budget === 'monthly' ? all.filter((l) => l._budget?.cashOnly && !inBudget.includes(l)).length : 0;
  const filteredOut = inBudget.length - list.length;
  $('#results-toolbar').hidden = !all.length;
  renderFilterChips(list.length, inBudget.length);
  const bySrc = list.reduce((m, l) => ((m[l.source] = (m[l.source] || 0) + 1), m), {});
  const notes = [
    overBudget && `${overBudget} outside your monthly budget${cashOnly ? ` (${cashOnly} need paying in full: COE ending, expired or not stated)` : ''}`,
    filteredOut && `${filteredOut} hidden by filters`,
  ].filter(Boolean);
  $('#results-count').innerHTML =
    esc(`${list.length} car${list.length === 1 ? '' : 's'}${list.length ? ': ' : ''}` + Object.entries(bySrc).map(([k, v]) => `${v} on ${sourceLabel(k)}`).join(', ')) +
    (notes.length ? `<span class="hidden-note">${notes.join(', ')}</span>` : '');
  const incl = $('#include-running').checked;
  const inList = new Set(state.shortlist.map((l) => l.id));
  $('#results').innerHTML = list
    .map((l, i) => {
      const added = inList.has(l.id);
      return `
    <li class="result" data-i="${i}" tabindex="0" aria-label="${esc(l.title)}, ${money(l.price)}">
      <div class="thumb">
        ${l.image ? `<img loading="lazy" src="${esc(l.image)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />` : `<div class="noimg">${CAR_SVG}</div>`}
        <span class="badge ${esc(l.source)}">${esc(sourceLabel(l.source))}</span>
      </div>
      <div class="body">
        ${historyBadges(l.history, l)}
        <h3>${esc(l.title)}</h3>
        ${traitTags(l)}
        ${notStated(l)}
        <div class="price-row">
          ${plate(l.price)}
          ${depText(l)}
        </div>
        ${monthlyLine(l._budget, incl)}
        <div class="specs">
          <div class="spec"><small>Mileage</small><span>${l.mileage ? num(l.mileage / 1000) + 'k km' : '—'}</span></div>
          <div class="spec"><small>COE left</small><span>${coeText(l)}</span></div>
          <div class="spec"><small>Registered</small><span>${l.regDate ? monthYear(l.regDate) : '—'}</span></div>
        </div>
        <div class="card-actions">
          <button class="btn ${added ? 'added' : 'primary'}" data-add aria-pressed="${added}" aria-label="${added ? 'In compare' : 'Add to compare'}">${added ? '<span class="lbl-long">✓ In compare</span><span class="lbl-short">✓ Added</span>' : '<span class="lbl-long">Add to compare</span><span class="lbl-short">+ Compare</span>'}</button>
          <button class="btn share" data-share aria-label="Share this car">${SHARE_SVG}</button>
        </div>
      </div>
    </li>`;
    })
    .join('') +
    (!list.length && filteredOut
      ? `<li class="filtered-empty"><p><b>Your filters hide all ${filteredOut} car${filteredOut === 1 ? '' : 's'} from this search.</b> Remove a filter above, or clear them to see everything.</p>
         <button type="button" class="btn primary" data-clear-filters>Clear filters</button></li>`
      : '');
  $('#results [data-clear-filters]')?.addEventListener('click', () => setFilters(CarFilters.EMPTY));
  $$('.result', $('#results')).forEach((card) => {
    const l = list[+card.dataset.i];
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-add]')) return toggleCompare(l);
      if (e.target.closest('[data-share]')) return shareCars([l]);
      openCar(l);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target === card) openCar(l);
    });
  });
  saveSession();
}

// ---------- filters (fuel efficient, EV, large boot, wheelchair friendly…) ----------
state.filters = (() => {
  try { return CarFilters.clean(JSON.parse(localStorage.getItem('cc-filters') || 'null')); } catch { return CarFilters.clean(null); }
})();

function updateFilterCount() {
  const n = CarFilters.count(state.filters);
  $('#filter-count').hidden = !n;
  $('#filter-count').textContent = n;
  $('#open-filters').classList.toggle('is-on', !!n);
  $('#filter-label').textContent = n ? 'Filters on' : 'Filters';
  $('#open-filters').setAttribute('aria-label', n ? `Filters, ${n} on` : 'Filters');
}
function setFilters(f) {
  state.filters = CarFilters.clean(f);
  try { localStorage.setItem('cc-filters', JSON.stringify(state.filters)); } catch {}
  updateFilterCount();
  renderResults();
}

// A clear bar above the results while any filter is on: what's on, how many cars it leaves, and a way out.
function renderFilterChips(shown = null, total = null) {
  const chips = CarFilters.chips(state.filters);
  const summary = total
    ? `Showing <b>${shown}</b> of ${total} car${total === 1 ? '' : 's'}`
    : 'They apply to every search until you clear them.';
  $('#filter-chips').innerHTML = chips.length
    ? `<div class="fbar-head">
         <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>
         <p><b>Filters on</b> <span>${summary}</span></p>
         <button type="button" class="fchip-clear" data-all>Clear all</button>
       </div>
       <div class="fbar-chips">` +
      chips.map((c, i) => `<button type="button" class="fchip-on" data-i="${i}" aria-label="Remove filter ${esc(c.label)}">${esc(c.label)} <span aria-hidden="true">✕</span></button>`).join('') +
      `<button type="button" class="fchip-edit" data-edit>Edit</button></div>`
    : '';
  $('#filter-chips [data-edit]')?.addEventListener('click', openFilters);
  $$('.fchip-on', $('#filter-chips')).forEach((b) =>
    b.addEventListener('click', () => {
      const c = chips[+b.dataset.i];
      const f = { ...state.filters };
      if (Array.isArray(f[c.key])) f[c.key] = f[c.key].filter((v) => v !== c.value);
      else f[c.key] = c.key === 'autoOnly' ? false : null;
      setFilters(f);
    })
  );
  $('#filter-chips [data-all]')?.addEventListener('click', () => setFilters(CarFilters.EMPTY));
}

// Cars kept because a filtered detail isn't stated get a quiet note, so it's clear why they're shown.
function notStated(l) {
  const missing = CarFilters.unconfirmed(l, state.filters);
  return missing.length ? `<p class="not-stated">Not stated: ${esc(missing.join(', '))}</p>` : '';
}

// ---------- cards or list ----------
state.view = (() => { try { return localStorage.getItem('cc-view') === 'list' ? 'list' : 'cards'; } catch { return 'cards'; } })();
function applyView() {
  $('#results').classList.toggle('list', state.view === 'list');
  $$('input[name=view]').forEach((i) => (i.checked = i.value === state.view));
}
$$('input[name=view]').forEach((i) =>
  i.addEventListener('change', () => {
    state.view = i.value;
    try { localStorage.setItem('cc-view', state.view); } catch {}
    applyView();
  })
);
applyView();

function traitTags(l) {
  const t = CarFilters.traitsOf(l);
  const tags = [];
  if (t.body) tags.push(t.body);
  if (t.power && t.power !== 'Petrol') tags.push(t.power);
  if (t.seats >= 7) tags.push(`${t.seats} seats`);
  if (t.bigBoot) tags.push('Large boot');
  const wc = t.wheelchairMentioned ? '<span class="wc">Wheelchair access mentioned</span>' : t.wheelchair ? '<span class="wc">Sliding doors</span>' : '';
  return tags.length || wc ? `<div class="trait-tags">${tags.map((x) => `<span>${esc(x)}</span>`).join('')}${wc}</div>` : '';
}

// The filter sheet
function chipInput(group, value, label, hint, checked) {
  return `<label><input type="checkbox" name="${group}" value="${esc(value)}" ${checked ? 'checked' : ''} /><span>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span></label>`;
}
function readFilterForm() {
  const f = $('#filter-form');
  const pick = (name) => $$(`input[name=${name}]:checked`, f).map((i) => i.value);
  return CarFilters.clean({
    needs: pick('needs'), power: pick('power'), body: pick('body'),
    autoOnly: f.elements.autoOnly.checked,
    maxOwners: ($('input[name=maxOwners]:checked', f) || {}).value,
    maxMileage: f.elements.maxMileage.value, minCoeYears: f.elements.minCoeYears.value, minRegYear: f.elements.minRegYear.value,
  });
}
function updateFilterPreview() {
  const f = readFilterForm();
  const pool = state.results.filter(inMonthlyRange);
  const n = pool.filter((l) => CarFilters.passes(l, f)).length;
  $('#f-apply').textContent = state.results.length ? `Show ${n} car${n === 1 ? '' : 's'}` : 'Apply filters';
}
function openFilters() {
  const f = state.filters;
  $('#f-needs').innerHTML = CarFilters.NEEDS.map((n) => chipInput('needs', n.id, n.label, n.hint, f.needs.includes(n.id))).join('');
  $('#f-power').innerHTML = CarFilters.POWER.map((p) => chipInput('power', p, p, '', f.power.includes(p))).join('');
  $('#f-body').innerHTML = CarFilters.BODIES.map((b) => chipInput('body', b, b, '', f.body.includes(b))).join('');
  $('#f-owners').innerHTML = [['', 'Any'], ...CarFilters.OWNERS.map((n) => [String(n), CarFilters.ownersLabel(n)])]
    .map(([v, label]) => `<label><input type="radio" name="maxOwners" value="${v}" ${String(f.maxOwners || '') === v ? 'checked' : ''} /><span>${esc(label)}</span></label>`)
    .join('');
  const form = $('#filter-form');
  form.elements.autoOnly.checked = f.autoOnly;
  for (const k of ['maxMileage', 'minCoeYears', 'minRegYear']) form.elements[k].value = f[k] ?? '';
  updateFilterPreview();
  $('#filter-sheet').showModal();
}
$('#open-filters').addEventListener('click', openFilters);
$('#filter-form').addEventListener('input', updateFilterPreview);
$('#filter-form').addEventListener('change', updateFilterPreview);
$('#filter-form').addEventListener('submit', () => setFilters(readFilterForm())); // method=dialog closes the sheet
$('#f-clear').addEventListener('click', () => {
  $$('#filter-form input[type=checkbox]').forEach((i) => (i.checked = false));
  $$('#filter-form input[name=maxOwners]').forEach((i) => (i.checked = i.value === ''));
  $$('#filter-form input[type=number]').forEach((i) => (i.value = ''));
  updateFilterPreview();
});
updateFilterCount(); // show the saved filters' count on load

function ago(t) {
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 60) return mins <= 1 ? 'just now' : `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr${hrs === 1 ? '' : 's'} ago`;
  const days = Math.round(hrs / 24);
  if (days < 31) return days === 1 ? 'yesterday' : `${days} days ago`;
  return 'on ' + new Date(t).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: days > 300 ? 'numeric' : undefined });
}

function historyBadges(h, l = {}) {
  const posted = Date.parse(l.postedAt || '');
  if (!h && !posted) return '';
  const out = [];
  if (posted) {
    // The site says when it was posted.
    out.push(`<span class="hb${Date.now() - posted < DAY ? ' new' : ''}" title="${esc(new Date(posted).toLocaleString('en-SG'))}">Posted ${ago(posted)}</span>`);
  } else if (h.daysListed === 0 && Date.now() - h.firstSeen < DAY) out.push('<span class="hb new" title="Car Compare first found this car in the last 24 hours">New today</span>');
  else out.push(`<span class="hb" title="Days since Car Compare first saw it">Listed ${h.daysListed} day${h.daysListed === 1 ? '' : 's'}</span>`);
  if (!h) return `<div class="hist">${out.join('')}</div>`;
  if (h.priceChange < 0) out.push(`<span class="hb down">↓ ${money(-h.priceChange)}</span>`);
  if (h.priceChange > 0) out.push(`<span class="hb up">↑ ${money(h.priceChange)}</span>`);
  return `<div class="hist">${out.join('')}</div>`;
}

function renderSaveRow() {
  const ls = state.lastSearch;
  $('#save-row').hidden = !ls;
  if (!ls) return;
  $('#save-row').classList.toggle('saved', !!ls.saved);
  $('#save-text').textContent = ls.saved
    ? 'Saved. This search reruns daily and builds a price history (see Market).'
    : 'Track this search: it reruns daily and builds a price history.';
  $('#save-search').textContent = ls.saved ? 'View in Market' : '☆ Save search';
}
$('#save-search').addEventListener('click', async () => {
  const ls = state.lastSearch;
  if (!ls) return;
  if (ls.saved) {
    state.marketKey = ls.key;
    return showTab('market');
  }
  const p = ls.params;
  await api('/api/searches', { method: 'POST', body: { q: p.q, sources: p.sources, minPrice: p.minPrice, maxPrice: p.maxPrice } });
  ls.saved = true;
  renderSaveRow();
});

// Depreciation beside the price: what the car loses in value each year (price minus PARF, over the COE left).
function depText(l) {
  if (l.depreciation) {
    const est = l.depreciationComputed ? ' <span class="dep-est" title="Worked out by Car Compare from the price and COE left">est.</span>' : '';
    return `<span class="dep" title="Depreciation: what the car loses in value each year"><b>${money(l.depreciation)}</b><span class="dep-unit">/yr depre.</span>${est}</span>`;
  }
  const c = CarCosts.coeStatus(l);
  if (c.state === 'unknown') return '<span class="dep dep-none" title="Ask the seller when the renewed COE ends to work this out">Depre. unknown: ask COE end</span>';
  if (c.state === 'expired') return '<span class="dep dep-none">Depre. n/a: COE ended</span>';
  return '';
}

// What to know when the COE is nearly over, over, or renewed for an unstated period.
function coeAdvice(c, l) {
  if (!c || c.state === 'ok') return '';
  const text = {
    ending: `Only ${yrs(l.coeYearsLeft)} of COE left. ${c.renewed ? 'It has been renewed before: if that was for 5 years, it can’t be renewed again and the car must be scrapped. Ask the seller.' : 'When it ends you must renew it (pay the Prevailing Quota Premium for 5 or 10 more years) or scrap the car.'} Most lenders won’t finance a car with under a year left, so expect to pay in full. Depreciation over such a short time is high.`,
    expired: `This car has no COE left. It can’t be driven until the COE is renewed (paying the Prevailing Quota Premium) or it’s scrapped. Ask the seller who pays for the renewal.`,
    unknown: `This car is over 10 years old, so its COE has been renewed, but the listing doesn’t say until when. Ask the seller for the COE expiry date: the loan, depreciation and monthly cost all depend on it.`,
  }[c.state];
  return `<section class="detail-section coe-advice ${c.state}"><h3>${c.state === 'expired' ? 'COE has run out' : c.state === 'ending' ? 'COE ending soon' : 'COE end date unknown'}</h3><p>${text}</p></section>`;
}

// What keeping the car past its COE would cost, for cars with under 3 years left. Fills in once COE results load.
async function fillRenewal(l) {
  const box = $('#cs-renew');
  const c = CarCosts.coeStatus(l);
  if (!box || l.coeYearsLeft == null || l.coeYearsLeft >= 3) return;
  try {
    state.coe = state.coe || (await api('/api/coe'));
  } catch {
    return; // no COE data: leave the section out
  }
  const r = CarCosts.renewal(l, state.coe.results);
  if (!r || state.openCar !== l) return;
  const monthName = (m) => new Date(m + '-01').toLocaleDateString('en-SG', { month: 'short', year: 'numeric' });
  box.innerHTML = `<h3>If you renew the COE</h3>
    <div class="renew">${r.options
      .map((x) => `<div><small>${x.years} more years</small><b>${money(x.cost)}</b>${x.perYear ? `<span>${money(x.perYear)}/yr with the price</span>` : ''}</div>`)
      .join('')}</div>
    <p class="muted small-text">Based on a Cat ${r.category}${r.estimated ? ' (likely, from the engine size)' : ''} Prevailing Quota Premium of about ${money(r.pqp)}: the average for ${monthName(r.months[0])} to ${monthName(r.months[2])}. The real figure is set in the month you renew. A 5-year renewal can only be done once${c.renewed ? ', so check how this car was last renewed' : ''}, and renewing gives up any PARF rebate.</p>`;
  box.hidden = false;
}

// COE left, with a warning when it's nearly over, already over, or (renewed) not stated.
function coeText(l) {
  const c = CarCosts.coeStatus(l);
  if (c.state === 'unknown') return '<span class="coe-warn" title="Over 10 years old, so the COE has been renewed, but the listing doesn’t say until when">Renewed · ask</span>';
  if (c.state === 'expired') return '<span class="coe-bad" title="No COE left: it must be renewed (pay the PQP) or scrapped">Expired</span>';
  const text = yrs(l.coeYearsLeft) + (l.coeAssumed ? '*' : '');
  if (c.state === 'ending') return `<span class="coe-warn" title="Under a year of COE left: plan to renew (pay the PQP) or scrap soon">${text}</span>`;
  return c.renewed ? `${text} <small class="coe-note">renewed</small>` : text;
}

function monthlyLine(b, incl) {
  if (b?.cashOnly) return `<div class="monthly cash"><b>Pay in full</b><small>${esc(b.reason)}</small></div>`;
  if (!b || !b.instalment) return '';
  const what = incl
    ? `loan ${money(b.instalment)} + insurance ${money(b.insurance)} + road tax ${b.roadTax != null ? money(b.roadTax) : '?'}`
    : `loan over ${b.months % 12 ? `${b.months} mths` : `${b.months / 12} yr${b.months === 12 ? '' : 's'}`}, ${money(b.downpayment)} down`;
  return `<div class="monthly"><b>≈ ${money(b.total)}/mth</b><small>${esc(what)}${b.estimated ? ' · est.' : ''}</small></div>`;
}

async function addToShortlist(listing) {
  if (state.shortlist.some((l) => l.id === listing.id)) return;
  const { _budget, history, ...clean } = listing;
  await api('/api/shortlist', { method: 'POST', body: clean });
  await loadShortlist();
}

async function removeFromShortlist(id) {
  await api('/api/shortlist/' + encodeURIComponent(id), { method: 'DELETE' });
  await loadShortlist();
}

async function toggleCompare(listing) {
  const saved = state.shortlist.find((l) => l.id === listing.id);
  if (saved) {
    await removeFromShortlist(listing.id);
    toast('Removed from compare', 'Undo', async () => {
      await api('/api/shortlist', { method: 'POST', body: saved });
      await loadShortlist();
      refreshViews();
    });
  } else {
    await addToShortlist(listing);
    const n = state.shortlist.length;
    toast(n >= 2 ? `Added. ${n} cars ready to compare` : 'Added to compare', n >= 2 ? 'Compare' : null, () => showTab('compare'));
  }
  refreshViews();
}

function refreshViews() {
  if ($('#tab-search').classList.contains('active')) renderResults();
  if ($('#tab-compare').classList.contains('active')) renderCompare();
  if (state.openCar) updateCarSheetButton();
}

// ---------- add by link / by hand ----------
$('#import-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = $('#import-url').value.trim();
  if (!url) return;
  setStatus('', '<span class="spinner"></span>Reading listing…');
  try {
    const listing = await api('/api/import', { method: 'POST', body: { url } });
    await addToShortlist(listing);
    $('#import-url').value = '';
    setStatus(`Added “${listing.title}”. Open Compare and tap Edit to fill in anything the page didn't show.`);
  } catch (err) {
    setStatus('', `<span class="err">${esc(err.message)}</span>`);
  }
});
$('#manual-btn').addEventListener('click', () => openEditor(null));

// ---------- edit dialog ----------
let editing = null;
function openEditor(listing) {
  editing = listing;
  const f = $('#edit-form');
  f.reset();
  $('#edit-title').textContent = listing ? 'Edit car' : 'Add a car';
  if (listing) {
    for (const el of f.elements) {
      if (!el.name || listing[el.name] == null) continue;
      if (el.name === 'depreciation' && listing.depreciationComputed) continue;
      if (el.name === 'parf' && listing.parfComputed) continue;
      el.value = listing[el.name];
    }
  }
  $('#edit-dialog').showModal();
}
$('#edit-dialog').addEventListener('close', async () => {
  if ($('#edit-dialog').returnValue !== 'save') return;
  const data = Object.fromEntries(new FormData($('#edit-form')));
  for (const k of Object.keys(data)) if (data[k] === '') data[k] = null;
  data.depreciationComputed = data.depreciation == null; // blank = let the app work it out
  data.parfComputed = data.parf == null;
  data.engineCcEstimated = !!(editing?.engineCcEstimated && Number(data.engineCc) === editing.engineCc);
  if (editing) await api('/api/shortlist/' + encodeURIComponent(editing.id), { method: 'PATCH', body: data });
  else await api('/api/shortlist', { method: 'POST', body: { ...data, source: 'manual' } });
  await loadShortlist();
  renderCompare();
});

// ---------- compare ----------
const SEGMENTS = [
  ['depreciation', 'Depreciation', '--c-dep'],
  ['interest', 'Loan interest', '--c-int'],
  ['roadTax', 'Road tax', '--c-tax'],
  ['insurance', 'Insurance', '--c-ins'],
  ['fuel', 'Fuel / charging', '--c-fuel'],
  ['maintenance', 'Maintenance', '--c-svc'],
  ['parking', 'Parking', '--c-park'],
];

// Each row: label, value(car, o) -> { v: number for best-pick, html, sub, est }, best: 'min'|'max'
const SECTIONS = [
  ['Price & value', [
    { label: 'Asking price', key: true, best: 'min', get: (c) => ({ v: c.price, html: money(c.price) }) },
    { label: 'Depreciation / yr', key: true, best: 'min', get: (c, o) => ({ v: o.yearly.depreciation, html: money(o.yearly.depreciation), est: c.depreciationComputed || c.depreciation == null, sub: !(c.depreciationComputed || c.depreciation == null) ? 'as listed' : o.parf ? `after ${money(o.parf)} PARF` : o.age > 10 ? 'COE renewed, no PARF' : 'no PARF counted: add ARF' }) },
    { label: 'COE left', best: 'max', get: (c) => ({ v: c.coeYearsLeft, html: coeText(c), sub: c.regDate ? `reg ${c.regDate}` : '' }) },
    { label: 'PARF at COE end', best: 'max', get: (c, o) => ({ v: o.parf, html: money(o.parf), est: !!c.parfComputed, sub: o.age > 10 ? 'COE renewed: no PARF' : c.arf ? `from ARF ${money(c.arf)}` : 'add ARF to work out' }) },
    { label: 'OMV', get: (c) => ({ v: c.omv, html: money(c.omv) }) },
    { label: 'ARF', get: (c) => ({ v: c.arf, html: money(c.arf) }) },
    { label: 'COE paid', get: (c) => ({ v: c.coePaid, html: money(c.coePaid) }) },
  ]],
  ['Monthly costs', [
    { label: 'Total cost to own', key: true, best: 'min', get: (c, o) => ({ v: o.totalPerMonth, html: o.totalPerMonth ? money(o.totalPerMonth) + '/mth' : '—', sub: o.totalPerYear ? `${money(o.totalPerYear)} a year${o.missing.length ? `, without ${o.missing.join(' or ')}` : ''}` : 'needs price + COE left' }) },
    { label: 'Cash out / month', best: 'min', get: (c, o) => ({ v: o.cashOutPerMonth, html: money(o.cashOutPerMonth), sub: 'instalment + running costs' }) },
    { label: 'Road tax / yr', best: 'min', get: (c, o) => ({ v: o.roadTax?.amount, html: money(o.roadTax?.amount), est: !!o.roadTax && !o.roadTax.stated, sub: o.roadTax?.basis || 'add engine cc or kW' }) },
    { label: 'Insurance / yr', best: 'min', get: (c, o) => ({ v: o.insurance?.amount, html: money(o.insurance?.amount), est: o.insurance?.estimated, sub: o.insurance?.estimated ? 'rough guide, get a quote' : 'your quote' }) },
    { label: 'Fuel / yr', best: 'min', get: (c, o) => ({ v: o.fuel?.amount, html: money(o.fuel?.amount), est: o.fuel?.estimated, sub: o.fuel?.kmL ? `at ${o.fuel.kmL} km/L` : '' }) },
    { label: 'Maintenance / yr', best: 'min', get: (c, o) => ({ v: o.maintenance.amount, html: money(o.maintenance.amount), est: o.maintenance.estimated, sub: o.maintenance.estimated ? `${o.maintenance.basis}${o.maintenance.underWarranty ? ', likely under warranty' : ''}` : o.maintenance.basis }) },
  ]],
  ['Loan', [
    { label: 'Downpayment', best: 'min', get: (c, o) => ({ v: o.loan?.downpayment, html: money(o.loan?.downpayment), sub: o.loan ? `${100 - o.loan.pct}% of price` : '' }) },
    { label: 'Monthly instalment', best: 'min', get: (c, o) => ({ v: o.loan?.monthly, html: o.loan?.principal ? money(o.loan.monthly) : '—', sub: o.loan?.principal ? `${money(o.loan.principal)} over ${o.loan.years} yrs` : 'no loan' }) },
    { label: 'Total interest', best: 'min', get: (c, o) => ({ v: o.loan?.interestTotal, html: money(o.loan?.interestTotal) }) },
    { label: 'Max loan allowed', get: (c, o) => ({ v: null, html: o.loan ? `${o.loan.maxPct}%` : '—', sub: o.loan && !o.loan.omvKnown ? 'add OMV to confirm' : 'MAS rule, by OMV' }) },
  ]],
  ['Specs', [
    { label: 'Fuel', get: (c) => ({ html: esc(c.fuelType || '—') }) },
    { label: 'Body type', get: (c) => ({ html: esc(c.vehicleType || '—') }) },
    { label: 'Engine', best: null, get: (c) => ({ v: c.engineCc, html: c.engineCc ? num(c.engineCc, ' cc') : '—', est: c.engineCcEstimated, sub: c.engineCcEstimated ? 'from model name' : '' }) },
    { label: 'Power', best: 'max', get: (c) => { const kw = c.powerKw ?? (c.powerBhp ? c.powerBhp * 0.7457 : null); return { v: kw, html: kw ? `${num(kw)} kW` : '—', sub: kw ? `${num(kw / 0.7457)} bhp` : '' }; } },
    { label: 'Torque', best: 'max', get: (c) => ({ v: c.torqueNm, html: c.torqueNm ? num(c.torqueNm, ' Nm') : '—' }) },
    { label: '0–100 km/h', best: 'min', get: (c) => ({ v: c.accel, html: c.accel ? `${c.accel} s` : '—' }) },
    { label: 'Fuel economy', best: 'max', get: (c) => ({ v: c.fuelEconomy, html: c.fuelEconomy ? `${c.fuelEconomy} km/L` : '—' }) },
    { label: 'Gearbox', get: (c) => ({ html: esc(c.transmission || '—') }) },
    { label: 'Seats', get: (c) => ({ html: c.seats ?? '—' }) },
    { label: 'Kerb weight', get: (c) => ({ html: c.curbWeight ? num(c.curbWeight, ' kg') : '—' }) },
  ]],
  ['History & condition', [
    { label: 'Mileage', best: 'min', get: (c) => ({ v: c.mileage, html: km(c.mileage) }) },
    { label: 'km per year', best: 'min', get: (c, o) => ({ v: o.kmPerYear, html: km(o.kmPerYear), sub: o.kmPerYear > 20000 ? 'above SG average' : '' }) },
    { label: 'Car age', best: 'min', get: (c, o) => ({ v: o.age, html: o.age != null ? yrs(o.age) : '—', sub: c.manufactured ? `made ${c.manufactured}` : '' }) },
    { label: 'Owners', best: 'min', get: (c) => ({ v: c.owners, html: c.owners ?? '—' }) },
    { label: 'On the market', get: (c) => {
      const h = c.history;
      if (!h) return { html: '—', sub: 'not tracked yet' };
      const chg = h.priceChange < 0 ? `dropped ${money(-h.priceChange)}` : h.priceChange > 0 ? `up ${money(h.priceChange)}` : 'no price change';
      return { html: `${h.daysListed} days`, sub: h.status === 'gone' ? 'no longer listed' : `since ${new Date(h.firstSeen).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })}, ${chg}` };
    } },
    { label: 'Seller', get: (c) => ({ html: esc(c.seller || '—') }) },
    { label: 'Notes', get: (c) => ({ html: esc(c.notes || '') }) },
  ]],
];

function renderCompare(full = true) {
  const cars = state.shortlist.map((c) => ({ c, o: CarCosts.ownership(c, state.settings) }));
  $('#compare-empty').hidden = cars.length > 0;
  $('#compare-body').hidden = !cars.length;
  if (!cars.length) return;
  if (full) fillSettingsForm();
  else fillSettingsSummaryOnly();

  renderVerdicts(cars);
  renderBars(cars);
  renderTable(cars);
}
function fillSettingsSummaryOnly() {
  const s = state.settings;
  $('#assumptions-summary').textContent =
    `${num(s.annualKm)} km/yr · ${s.loanPct === 'max' ? 'max loan' : s.loanPct + '% loan'} @ ${s.interestRate}% · parking ${money(s.parkingPerMonth)}/mth`;
}

function pick(cars, fn, dir = 'min') {
  const withV = cars.filter((x) => fn(x) != null);
  if (!withV.length) return null;
  return withV.reduce((a, b) => ((dir === 'min' ? fn(b) < fn(a) : fn(b) > fn(a)) ? b : a));
}

function renderVerdicts(cars) {
  if (cars.length < 2) return ($('#verdicts').innerHTML = '');
  const items = [
    ['Cheapest to own', pick(cars, (x) => x.o.totalPerMonth), (x) => money(x.o.totalPerMonth) + '/mth'],
    ['Lowest depreciation', pick(cars, (x) => x.o.yearly.depreciation), (x) => money(x.o.yearly.depreciation) + '/yr'],
    ['Most COE left', pick(cars, (x) => x.c.coeYearsLeft, 'max'), (x) => yrs(x.c.coeYearsLeft)],
    ['Lowest mileage', pick(cars, (x) => x.c.mileage), (x) => km(x.c.mileage)],
  ].filter(([, w]) => w);
  $('#verdicts').innerHTML = items
    .map(([t, w, f]) => `<div class="verdict"><small>${t}</small><b>${f(w)}</b><span>${esc(w.c.title)}</span></div>`)
    .join('');
}

function renderBars(cars) {
  const totals = cars.map(({ o }) => SEGMENTS.reduce((s, [k]) => s + (o.yearly[k] || 0), 0) / 12);
  const max = Math.max(...totals, 1);
  $('#cost-bars').innerHTML = cars
    .map(({ c, o }, i) => {
      const segs = SEGMENTS.map(([k, label, color]) => {
        const v = (o.yearly[k] || 0) / 12;
        return v ? `<i style="width:${(v / max) * 100}%;background:var(${color})" title="${label}: ${money(v)}/mth"></i>` : '';
      }).join('');
      return `<div class="cost-row"><span class="name" title="${esc(c.title)}">${esc(c.title)}</span><div class="bar">${segs}</div><span class="total">${o.yearly.depreciation != null ? money(totals[i]) : '<span title="Needs price and COE left">—</span>'}</span></div>`;
    })
    .join('');
  $('#cost-legend').innerHTML = SEGMENTS.map(([, label, color]) => `<span style="--c:var(${color})">${label}</span>`).join('');
}

function renderTable(cars) {
  const head = `<thead><tr><th></th>${cars
    .map(
      ({ c }) => `<td class="car-head">
        ${c.image ? `<img src="${esc(c.image)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />` : ''}
        <span class="badge ${esc(c.source)}">${esc(c.source)}</span>
        <a href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener">${esc(c.title)}</a>
        <div class="cell-actions">
          <button class="btn small" data-edit="${esc(c.id)}">Edit</button>
          <button class="btn small share" data-share-one="${esc(c.id)}" aria-label="Share this car">${SHARE_SVG}</button>
          <button class="btn ghost small" data-del="${esc(c.id)}">Remove</button>
        </div>
      </td>`
    )
    .join('')}</tr></thead>`;

  const body = SECTIONS.map(([title, rows]) => {
    const sectionRow = `<tr class="section"><th scope="row">${title}</th>${cars.map(() => '<td></td>').join('')}</tr>`;
    const rowHtml = rows
      .map((r) => {
        const cells = cars.map(({ c, o }) => r.get(c, o) || {});
        const vals = cells.map((x) => x.v).filter((v) => typeof v === 'number' && !isNaN(v));
        const target = r.best && vals.length > 1 && new Set(vals).size > 1 ? (r.best === 'min' ? Math.min(...vals) : Math.max(...vals)) : null;
        return `<tr class="${r.key ? 'key' : ''}"><th scope="row">${r.label}</th>${cells
          .map((x) => {
            const best = target != null && x.v === target;
            return `<td${best ? ' class="best"' : ''}>${x.html ?? '—'}${best ? '<span class="tick">✓</span>' : ''}${x.est && x.html !== '—' ? EST : ''}${x.sub ? `<span class="sub">${x.sub}</span>` : ''}</td>`;
          })
          .join('')}</tr>`;
      })
      .join('');
    return sectionRow + rowHtml;
  }).join('');

  const t = $('#compare-table');
  t.innerHTML = head + '<tbody>' + body + '</tbody>';
  $$('[data-del]', t).forEach((b) =>
    b.addEventListener('click', () => {
      const car = state.shortlist.find((l) => l.id === b.dataset.del);
      if (car) toggleCompare(car);
    })
  );
  $$('[data-share-one]', t).forEach((b) => b.addEventListener('click', () => shareCars([state.shortlist.find((l) => l.id === b.dataset.shareOne)])));
  $$('[data-edit]', t).forEach((b) => b.addEventListener('click', () => openEditor(state.shortlist.find((l) => l.id === b.dataset.edit))));
}

async function loadShortlist() {
  state.shortlist = await api('/api/shortlist');
  $('#count').textContent = state.shortlist.length;
  $('#count').hidden = !state.shortlist.length;
  updateCompareBar();
}

// ---------- search suggestions (as you type) ----------
const RECENT_KEY = 'cc-recent';
function recentSearches() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}
function rememberSearch(q) {
  const t = q.trim();
  if (!t) return;
  const list = [t, ...recentSearches().filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, 8);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch {}
}
const SUG_ICON = {
  recent: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
  model: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 15l1.6-4.4A2 2 0 0 1 8.5 9.3h7a2 2 0 0 1 1.9 1.3L19 15v3h-2v-1.5H7V18H5z"/></svg>',
  make: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
};
// A small side-view outline of the model's body type (SUV, sedan, MPV...), from the model list.
const BODY_PATHS = {
  Sedan: 'M2 15v-3.5l4.5-1.2 3.6-4.3h10.4l4.4 4.3 4.6 1.2V15',
  Hatchback: 'M3 15v-4.5l3.4-.9 3.6-4.6h11.2l3 5.4 3.3.7V15',
  SUV: 'M2.5 15V9.6l3.2-.6 2.6-5h15.6l3 5 2.6.6V15',
  MPV: 'M2.5 15v-4.8l5.2-5.7h17.8l3.5 5.4V15',
  Estate: 'M2 15v-3.6l4.4-1.1 3.6-4.3h17.4l2.4 4.6V15',
  Coupe: 'M2 15v-3l5.4-1.5 4.2-3.8h6.8l7 4.4 4.6 1V15',
  Van: 'M2.5 15V5h19.5l4 4.2 3.5 1.4V15',
  Pickup: 'M2 15v-3.8l3.4-.7 2.2-5h8.6v5.7h13.6V15',
};
function bodyIcon(label) {
  const body = CarModels.identify(label)?.traits?.body;
  const d = BODY_PATHS[body] || BODY_PATHS.Sedan; // unknown model: a plain car outline
  return `<span class="body-icon${body ? '' : ' generic'}" title="${esc(body || 'Car')}" aria-hidden="true"><svg viewBox="0 0 32 20"><path d="${d}"/><path d="M2 15h4M11.2 15h9.6M26 15h4"/><circle cx="8.6" cy="15" r="2.4"/><circle cx="23.4" cy="15" r="2.4"/></svg></span>`;
}

// Bold the parts of each word that match what was typed.
function highlight(label, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return label.split(/(\s+)/).map((part) => {
    const w = words.find((x) => part.toLowerCase().startsWith(x));
    return w ? `<b>${esc(part.slice(0, w.length))}</b>${esc(part.slice(w.length))}` : esc(part);
  }).join('');
}
const sug = { items: [], active: -1 };
function openSuggest() {
  const input = $('#q');
  const q = input.value;
  sug.items = CarModels.suggest(q, { recent: recentSearches(), limit: window.innerHeight < 760 ? 6 : 8 });
  sug.active = -1;
  const box = $('#q-suggest');
  if (!sug.items.length) return closeSuggest();
  const showHead = !q.trim() && sug.items.length;
  box.innerHTML =
    (showHead ? `<li class="head" role="presentation">Recent searches <button class="clear" type="button" data-clear>Clear</button></li>` : '') +
    sug.items.map((it, i) => `<li role="option" id="sug-${i}" data-i="${i}" aria-selected="false">${it.kind === 'recent' ? SUG_ICON.recent : it.kind === 'make' ? SUG_ICON.make : bodyIcon(it.label)}<span>${highlight(it.label, q)}</span>${it.kind === 'make' ? '<span class="kind">All models</span>' : it.kind === 'model' && CarModels.identify(it.label)?.traits?.body ? `<span class="kind">${esc(CarModels.identify(it.label).traits.body)}</span>` : ''}</li>`).join('');
  box.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}
function closeSuggest() {
  $('#q-suggest').hidden = true;
  $('#q').setAttribute('aria-expanded', 'false');
  $('#q').removeAttribute('aria-activedescendant');
  sug.active = -1;
}
function moveSuggest(d) {
  if ($('#q-suggest').hidden) return openSuggest();
  const n = sug.items.length;
  // cycle: nothing selected (-1) -> first ... last -> nothing selected
  sug.active += d;
  if (sug.active >= n) sug.active = -1;
  if (sug.active < -1) sug.active = n - 1;
  $$('#q-suggest [role=option]').forEach((li, i) => li.setAttribute('aria-selected', String(i === sug.active)));
  if (sug.active >= 0) {
    $('#q').setAttribute('aria-activedescendant', 'sug-' + sug.active);
    $('#sug-' + sug.active).scrollIntoView({ block: 'nearest' });
  } else $('#q').removeAttribute('aria-activedescendant');
}
function pickSuggest(i) {
  const it = sug.items[i];
  if (!it) return;
  $('#q').value = it.label;
  closeSuggest();
  $('#search-form').requestSubmit();
}
$('#q').addEventListener('input', openSuggest);
$('#q').addEventListener('focus', openSuggest);
$('#q').addEventListener('blur', () => setTimeout(closeSuggest, 120));
$('#q').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); moveSuggest(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveSuggest(-1); }
  else if (e.key === 'Escape') closeSuggest();
  else if (e.key === 'Enter' && !$('#q-suggest').hidden && sug.active >= 0) { e.preventDefault(); pickSuggest(sug.active); }
});
// pointerdown (not click) so the choice lands before the input loses focus
$('#q-suggest').addEventListener('pointerdown', (e) => {
  if (e.target.closest('[data-clear]')) {
    e.preventDefault();
    try { localStorage.removeItem(RECENT_KEY); } catch {}
    closeSuggest();
    return;
  }
  const li = e.target.closest('[role=option]');
  if (!li) return;
  e.preventDefault();
  pickSuggest(+li.dataset.i);
});
// Model list for the watch editor
$('#model-list').innerHTML = CarModels.labels().map((l) => `<option value="${esc(l)}"></option>`).join('');

// ---------- small helpers ----------
const SOURCE_LABELS = { sgcarmart: 'sgcarmart', carousell: 'Carousell', motorist: 'Motorist', carro: 'Carro', manual: 'Added by you' };
const sourceLabel = (s) => SOURCE_LABELS[s] || s;
const monthYear = (d) => (d ? new Date(d).toLocaleDateString('en-SG', { month: 'short', year: 'numeric' }) : '—');
const SHARE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>';
function plate(price, size = '') {
  if (price == null) return `<span class="plate ${size}">—</span>`;
  return `<span class="plate ${size}" aria-label="${money(price)}"><small>S$</small>${Math.round(price).toLocaleString('en-SG')}</span>`;
}

// ---------- toasts ----------
function toast(message, actionLabel = null, action = null, ms = 4500) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(message)}</span>${actionLabel ? `<button type="button">${esc(actionLabel)}</button>` : ''}`;
  const kill = () => el.remove();
  if (actionLabel) $('button', el).addEventListener('click', () => { kill(); action && action(); });
  $('#toasts').replaceChildren(el); // one message at a time, newest wins
  setTimeout(kill, ms);
}

// ---------- sheets ----------
$$('.sheet').forEach((d) => {
  $$('[data-close]', d).forEach((b) => b.addEventListener('click', () => d.close()));
  // tap outside the sheet to close
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
});

// ----- car details -----
state.openCar = null;
function openCar(l) {
  state.openCar = l;
  const o = CarCosts.ownership(l, state.settings);
  const b = CarCosts.monthlyBudget(l, state.settings, true);
  $('#cs-badge').innerHTML = `<span class="badge ${esc(l.source)}">${esc(sourceLabel(l.source))}</span>`;
  $('#cs-title').textContent = l.title;
  const fact = (label, value) => `<div><small>${label}</small><span>${value}</span></div>`;
  const tr = CarFilters.traitsOf(l);
  const h = l.history;
  $('#cs-body').innerHTML = `
    ${l.image ? `<img class="detail-img" src="${esc(l.image)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />` : ''}
    <div class="detail-price">
      ${plate(l.price, 'lg')}
      <div class="dep-line">${o.yearly.depreciation != null
        ? `<b>${money(o.yearly.depreciation)}/yr</b>depreciation${l.depreciationComputed || l.depreciation == null ? ' (estimated)' : ''}`
        : `<b>Depreciation unknown</b>${o.coe?.state === 'unknown' ? 'ask when the COE ends' : o.coe?.state === 'expired' ? 'the COE has run out' : 'needs the registration date'}`}</div>
    </div>
    <div class="facts">
      ${fact('Registered', monthYear(l.regDate))}
      ${fact('COE left', coeText(l))}
      ${fact('Mileage', km(l.mileage))}
      ${fact('Owners', l.owners ?? '—')}
      ${fact('Engine', l.engineCc ? num(l.engineCc, ' cc') : l.powerKw ? num(l.powerKw, ' kW') : '—')}
      ${fact('Fuel', esc(tr.power + (l.fuelType ? '' : '*')))}
      ${fact('Body', esc(tr.body || '—'))}
      ${fact('Seats', tr.seats ? tr.seats + (l.seats ? '' : '*') : '—')}
      ${fact('Boot', tr.body ? (tr.bigBoot ? 'Large*' : 'Standard*') : '—')}
    </div>
    ${tr.wheelchair ? `<p class="muted small-text" style="margin:-6px 0 12px">${tr.wheelchairMentioned ? 'The listing mentions wheelchair access. Ask the seller exactly what is fitted.' : 'Sliding doors and a roomy cabin make getting a wheelchair user in, and storing a folded wheelchair, easier. Check in person.'}</p>` : ''}
    ${tr.known ? `<p class="muted small-text" style="margin:-6px 0 12px">*Typical for the ${esc(tr.model)}, not stated in this listing.</p>` : ''}
    ${b && b.instalment ? `<section class="detail-section">
      <h3>About ${money(b.total)} a month</h3>
      <div class="breakdown">
        <div><span>Loan, ${b.months % 12 ? `${b.months} months` : `${b.months / 12} yr${b.months === 12 ? '' : 's'}`} (${money(b.downpayment)} down)</span><span>${money(b.instalment)}</span></div>
        <div><span>Insurance${o.insurance?.estimated ? ' (rough guide)' : ''}</span><span>${money(b.insurance)}</span></div>
        <div><span>Road tax</span><span>${b.roadTax != null ? money(b.roadTax) : 'add engine size'}</span></div>
        <div><span>Total each month</span><span>${money(b.total)}</span></div>
      </div>
      <p class="muted small-text" style="margin-top:6px">Full cost to own, including fuel, parking and depreciation: ${o.totalPerMonth ? money(o.totalPerMonth) + ' a month' : 'add COE left to work out'}. Loan terms come from Compare, under Your assumptions.${b.months && b.months < 84 && (l.coeYearsLeft ?? 99) < 7 ? ` The loan is limited to ${b.months} months because a car loan can’t run past the COE.` : ''}</p>
    </section>` : ''}
    ${coeAdvice(o.coe, l)}
    <section class="detail-section" id="cs-renew" hidden></section>
    ${(() => {
      const m = o.maintenance;
      if (!m) return '';
      const p = m.parts;
      return `<section class="detail-section">
      <h3>Maintenance, about ${money(m.amount)} a year</h3>
      ${p ? `<div class="breakdown">
        <div><span>Servicing, twice a year</span><span>${money(p.servicing)}</span></div>
        <div><span>Tyres</span><span>${money(p.tyres)}</span></div>
        <div><span>Brakes</span><span>${money(p.brakes)}</span></div>
        <div><span>Battery</span><span>${money(p.battery)}</span></div>
        <div><span>Repairs allowance${m.underWarranty ? ' (likely under warranty)' : ''}</span><span>${money(p.repairs)}</span></div>
        <div><span>Each year</span><span>${money(m.amount)}</span></div>
      </div>
      <p class="muted small-text" style="margin-top:6px">Estimate for a ${esc(m.basis.toLowerCase())} car at ${state.settings.workshop === 'dealer' ? 'an authorised dealer' : 'an independent workshop'}, driving ${num(state.settings.annualKm)} km a year. Edit the car to use a real figure.</p>`
      : `<p class="muted small-text">Using ${esc(m.basis)}.</p>`}
    </section>`;
    })()}
    ${h ? `<section class="detail-section">
      <h3>${h.daysListed === 0 ? 'Newly listed' : `On the market for ${h.daysListed} day${h.daysListed === 1 ? '' : 's'}`}</h3>
      ${h.prices.length > 1 ? `<div class="price-trail">${h.prices.map((p) => `<span>${new Date(p.at).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })}: ${money(p.price)}</span>`).join('')}</div>` : `<p class="muted small-text">No price changes since the app first saw it.</p>`}
    </section>` : ''}
    ${l.seller ? `<p class="muted small-text">Seller: ${esc(l.seller)}</p>` : ''}`;
  $('#cs-open').href = safeUrl(l.url);
  $('#cs-open').textContent = l.source === 'manual' ? 'Open link' : `Open on ${sourceLabel(l.source)}`;
  $('#cs-open').hidden = !/^https?:/.test(l.url || '');
  updateCarSheetButton();
  fillRenewal(l);
  $('#car-sheet').showModal();
}
function updateCarSheetButton() {
  const inList = state.shortlist.some((x) => x.id === state.openCar?.id);
  const btn = $('#cs-compare');
  btn.textContent = inList ? '✓ In compare' : 'Add to compare';
  btn.classList.toggle('primary', !inList);
  btn.classList.toggle('added', inList);
}
$('#car-sheet').addEventListener('close', () => (state.openCar = null));
$('#cs-compare').addEventListener('click', () => state.openCar && toggleCompare(state.openCar));
$('#cs-share').addEventListener('click', () => state.openCar && shareCars([state.openCar]));
$('#cs-watch').addEventListener('click', () => {
  const l = state.openCar;
  if (!l) return;
  $('#car-sheet').close();
  const model = l.title.split(/\s+/).slice(0, 3).join(' ').replace(/\s+\d\.\d.*$/, '');
  openWatchEditor(null, { q: model, maxPrice: l.price ? Math.ceil((l.price * 1.05) / 1000) * 1000 : null, minCoeYears: l.coeYearsLeft ? Math.max(1, Math.floor(l.coeYearsLeft)) : null });
});

// ----- sharing -----
function carShareText(l) {
  const bits = [];
  if (l.price) bits.push(money(l.price));
  if (l.depreciation) bits.push(`${money(l.depreciation)}/yr depreciation`);
  const facts = [l.regDate && `registered ${monthYear(l.regDate)}`, l.mileage && km(l.mileage), l.coeYearsLeft != null && `${yrs(l.coeYearsLeft)} COE left`].filter(Boolean);
  return `${l.title}\n${bits.join(', ')}${facts.length ? '\n' + facts.join(', ') : ''}`;
}

function shareCars(cars) {
  cars = cars.filter(Boolean);
  if (!cars.length) return;
  const single = cars.length === 1;
  const url = single && /^https?:/.test(cars[0].url || '') ? cars[0].url : '';
  const title = single ? cars[0].title : `${cars.length} cars I'm comparing`;
  const text = single
    ? carShareText(cars[0])
    : `${title}:\n\n` + cars.map((c, i) => `${i + 1}. ${carShareText(c)}${c.url ? '\n' + c.url : ''}`).join('\n\n');
  const full = url ? `${text}\n${url}` : text;

  // The phone's own share menu, when the browser allows it (needs https or localhost).
  if (navigator.share) {
    navigator.share(url ? { title, text, url } : { title, text }).catch((e) => {
      if (e.name !== 'AbortError') openShareSheet(title, full, url);
    });
    return;
  }
  openShareSheet(title, full, url);
}

const ICONS = {
  chat: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3z"/></svg>',
  plane: '<svg viewBox="0 0 24 24"><path d="M21.5 3.5 2.8 10.6c-1 .4-1 1.8.1 2.1l4.6 1.4 1.8 5.6c.3 1 1.6 1.2 2.2.4l2.6-3.2 4.7 3.5c.8.6 2 .1 2.2-.9l3-14.3c.2-1.2-1-2.1-2.5-1.7z"/></svg>',
  sms: '<svg viewBox="0 0 24 24"><path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>',
  mail: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6 8.5 7 8.5-7"/></svg>',
  people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.3-6 6.5-6s5.9 2.4 6.5 6z"/><circle cx="17" cy="9" r="2.6"/><path d="M15.5 14.2c3 .1 5.4 2.3 6 5.8h-4.2"/></svg>',
  post: '<svg viewBox="0 0 24 24"><path d="M4 4h16v12H8l-4 4z"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/></svg>',
  text: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/></svg>',
};

function openShareSheet(title, text, url) {
  const e = encodeURIComponent;
  const targets = [
    ['WhatsApp', '#25d366', ICONS.chat, `https://wa.me/?text=${e(text)}`],
    ['Telegram', '#229ed9', ICONS.plane, url ? `https://t.me/share/url?url=${e(url)}&text=${e(text.replace(url, '').trim())}` : `https://t.me/share/url?url=${e(' ')}&text=${e(text)}`],
    ['Messages', '#34c759', ICONS.sms, `sms:?&body=${e(text)}`],
    ['Email', '#5b6573', ICONS.mail, `mailto:?subject=${e(title)}&body=${e(text)}`],
    ['LINE', '#06c755', ICONS.chat, `https://line.me/R/share?text=${e(text)}`],
    ...(url
      ? [
          ['Facebook', '#1877f2', ICONS.people, `https://www.facebook.com/sharer/sharer.php?u=${e(url)}`],
          ['X', '#1f2328', ICONS.post, `https://twitter.com/intent/tweet?text=${e(text.replace(url, '').trim())}&url=${e(url)}`],
        ]
      : []),
  ];
  $('#sh-title').textContent = url ? 'Share this car' : 'Share comparison';
  $('#sh-preview').textContent = text;
  $('#sh-grid').innerHTML =
    targets.map(([name, color, icon, href]) => `<a href="${esc(href)}" target="_blank" rel="noopener"><span class="ic" style="background:${color}">${icon}</span>${name}</a>`).join('') +
    (url ? `<button type="button" data-copy="link"><span class="ic outline" style="background:var(--surface-2);color:var(--ink)">${ICONS.link}</span>Copy link</button>` : '') +
    `<button type="button" data-copy="text"><span class="ic outline" style="background:var(--surface-2);color:var(--ink)">${ICONS.text}</span>Copy text</button>`;
  $$('[data-copy]', $('#sh-grid')).forEach((b) =>
    b.addEventListener('click', async () => {
      const ok = await copyText(b.dataset.copy === 'link' ? url : text);
      toast(ok ? (b.dataset.copy === 'link' ? 'Link copied' : 'Details copied') : 'Copy didn’t work. Press and hold the text above to copy it.');
      if (ok) $('#share-sheet').close();
    })
  );
  $$('a', $('#sh-grid')).forEach((a) => a.addEventListener('click', () => setTimeout(() => $('#share-sheet').close(), 300)));
  $('#sh-note').textContent = url ? 'Your friends get the original listing link, so it opens for them on any device.' : 'Each car comes with its original listing link.';
  $('#share-sheet').showModal();
}

async function copyText(t) {
  try {
    await navigator.clipboard.writeText(t);
    return true;
  } catch {
    // Older method: works on plain http (e.g. opening the app over Wi-Fi).
    const ta = document.createElement('textarea');
    ta.value = t;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    return ok;
  }
}

$('#share-compare').addEventListener('click', () => shareCars(state.shortlist));

// ---------- remember the last search (survives tab switches and reloads) ----------
function saveSession() {
  try {
    sessionStorage.setItem('cc-last', JSON.stringify({ results: state.results, lastSearch: state.lastSearch, q: $('#q').value, sort: $('#sort').value }));
  } catch {}
}
function restoreSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem('cc-last') || 'null');
    if (!saved || !saved.results?.length) return;
    state.results = saved.results;
    state.lastSearch = saved.lastSearch;
    $('#q').value = saved.q || '';
    if (saved.sort) $('#sort').value = saved.sort;
    $('#empty-search').hidden = true;
    renderSaveRow();
    renderResults();
  } catch {}
}

// ---------- sources ----------
async function loadSources() {
  try {
    const list = await api('/api/sources');
    state.sources = list;
    const checked = new Set($$('input[name=src]:checked').map((i) => i.value));
    $('#source-chips').innerHTML = list
      .map((s) => `<label class="chip ${esc(s.name)}"><input type="checkbox" name="src" value="${esc(s.name)}" ${checked.has(s.name) || !$$('input[name=src]').length ? 'checked' : ''} /><span>${esc(s.label)}${s.beta ? ' <em class="beta">beta</em>' : ''}</span></label>`)
      .join('');
  } catch {}
}

// ---------- market tab ----------
async function loadMarket() {
  loadSaved();
  if (!state.coe) {
    $('#coe-chart').innerHTML = '<p class="muted">Loading COE results…</p>';
    try {
      state.coe = await api('/api/coe');
    } catch (e) {
      $('#coe-chart').innerHTML = `<p class="muted">${esc(e.message)}</p>`;
      return;
    }
  }
  renderCoe();
}

$$('input[name=coe-range]').forEach((r) =>
  r.addEventListener('change', () => {
    state.coeRange = Number(r.value);
    renderCoe();
  })
);
window.addEventListener('resize', () => state.coe && $('#tab-market').classList.contains('active') && renderCoe());

const COE_SERIES = [
  ['A', 'Cat A', '--series-a'],
  ['B', 'Cat B', '--series-b'],
];

function coeRounds() {
  // One point per bidding exercise: { label, month, round, A, B }
  const by = new Map();
  for (const r of state.coe.results) {
    const k = `${r.month}-${r.round}`;
    if (!by.has(k)) by.set(k, { k, month: r.month, round: r.round });
    by.get(k)[r.category] = r.premium;
  }
  return [...by.values()].filter((p) => p.A || p.B);
}

function renderCoe() {
  const all = coeRounds();
  if (!all.length) return;
  const cutoff = state.coeRange ? new Date(Date.now() - state.coeRange * 365.25 * DAY).toISOString().slice(0, 7) : '';
  const pts = all.filter((p) => p.month >= cutoff);
  const last = all[all.length - 1];
  const prev = all[all.length - 2] || {};
  const monthName = (m) => new Date(m + '-01').toLocaleDateString('en-SG', { month: 'short', year: 'numeric' });

  // tiles
  $('#coe-tiles').innerHTML = COE_SERIES.map(([k, label, color]) => {
    const d = last[k] - (prev[k] || last[k]);
    const pct = prev[k] ? (d / prev[k]) * 100 : 0;
    const cls = d > 0 ? 'chg-up' : d < 0 ? 'chg-down' : '';
    return `<div class="tile"><small><i style="background:var(${color})"></i>${label}, latest</small><b>${money(last[k])}</b><span class="${cls}">${d > 0 ? '▲' : d < 0 ? '▼' : ''} ${money(Math.abs(d))} (${pct.toFixed(1)}%)</span> <span>vs previous</span></div>`;
  }).join('') + `<div class="tile"><small>Latest exercise</small><b style="font-size:16px">${monthName(last.month)}</b><span>round ${last.round}${state.coe.stale ? ' · offline, showing saved data' : ''}</span></div>`;

  // chart
  const el = $('#coe-chart');
  const W = el.clientWidth || 600;
  const H = el.clientHeight || 240;
  const m = { t: 12, r: 52, b: 24, l: 46 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const vals = pts.flatMap((p) => COE_SERIES.map(([k]) => p[k]).filter(Boolean));
  const minV = Math.min(...vals);
  const hiRaw = Math.max(...vals);
  const step = niceStep((hiRaw - minV * 0.9) / 4);
  const lo = Math.max(0, Math.floor((minV * 0.95) / step) * step);
  const hi = Math.ceil(hiRaw / step) * step;
  const x = (i) => m.l + (pts.length < 2 ? iw / 2 : (i / (pts.length - 1)) * iw);
  const y = (v) => m.t + ih - ((v - lo) / (hi - lo)) * ih;

  const grid = [];
  for (let v = lo; v <= hi; v += step) {
    grid.push(`<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" /><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v >= 1000 ? Math.round(v / 1000) + 'k' : v}</text>`);
  }
  // x ticks: as many as fit (about one per 70px), labelled "Mar '25" or "2025"
  const span = pts.length ? (new Date(pts[pts.length - 1].month + '-01') - new Date(pts[0].month + '-01')) / (365.25 * DAY) : 0;
  const fmt = (month) => {
    const d = new Date(month + '-01');
    if (span > 5) return String(d.getFullYear());
    return d.toLocaleDateString('en-SG', { month: 'short' }) + " '" + String(d.getFullYear()).slice(2);
  };
  const nTicks = Math.max(2, Math.floor(iw / 70));
  const every = Math.max(1, Math.ceil(pts.length / nTicks));
  const xt = pts
    .map((p, i) => (i % every === 0 ? `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${fmt(p.month)}</text>` : ''))
    .join('');

  const lines = COE_SERIES.map(([k, label, color]) => {
    const d = pts.map((p, i) => (p[k] ? `${x(i)},${y(p[k])}` : null)).filter(Boolean);
    const lastIdx = pts.map((p) => !!p[k]).lastIndexOf(true);
    return `<polyline class="series" points="${d.join(' ')}" style="stroke:var(${color})" />
      <text class="end-label" x="${x(lastIdx) + 6}" y="${y(pts[lastIdx][k]) + 4}">${label}</text>`;
  });
  // keep end labels apart
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <g class="grid axis">${grid.join('')}</g><g class="axis">${xt}</g>
    ${lines.join('')}
    <g id="coe-hover" style="display:none"><line class="cross" y1="${m.t}" y2="${m.t + ih}" />${COE_SERIES.map(([k, , c]) => `<circle class="dot" data-k="${k}" r="4.5" style="fill:var(${c})" />`).join('')}</g>
    <rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" id="coe-hit" />
  </svg><div class="tooltip" id="coe-tip" hidden></div>`;
  nudgeEndLabels(el);

  const hover = $('#coe-hover', el);
  const tip = $('#coe-tip', el);
  const move = (ev) => {
    const rect = el.getBoundingClientRect();
    const px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(((px - m.l) / iw) * (pts.length - 1))));
    const p = pts[i];
    hover.style.display = '';
    $('line', hover).setAttribute('x1', x(i));
    $('line', hover).setAttribute('x2', x(i));
    $$('circle', hover).forEach((c) => {
      const v = p[c.dataset.k];
      c.style.display = v ? '' : 'none';
      if (v) { c.setAttribute('cx', x(i)); c.setAttribute('cy', y(v)); }
    });
    tip.hidden = false;
    tip.style.left = `${Math.max(70, Math.min(W - 70, x(i)))}px`;
    tip.style.top = `${y(Math.max(p.A || 0, p.B || 0))}px`;
    tip.innerHTML = `<b>${monthName(p.month)}, round ${p.round}</b>` + COE_SERIES.map(([k, label, c]) => `<div><i style="background:var(${c})"></i>${label}: ${money(p[k])}</div>`).join('');
  };
  const leave = () => { hover.style.display = 'none'; tip.hidden = true; };
  const hit = $('#coe-hit', el);
  hit.addEventListener('mousemove', move);
  hit.addEventListener('touchstart', move, { passive: true });
  hit.addEventListener('touchmove', move, { passive: true });
  hit.addEventListener('mouseleave', leave);
  hit.addEventListener('touchend', () => setTimeout(leave, 1500));

  $('#coe-legend').innerHTML = COE_SERIES.map(([, label, c]) => `<span style="--c:var(${c})">${label === 'Cat A' ? 'Cat A (≤1,600 cc)' : 'Cat B (bigger)'}</span>`).join('');
  $('#coe-table').innerHTML = '<thead><tr><th>Exercise</th><th class="num">Cat A</th><th class="num">Cat B</th></tr></thead><tbody>' +
    [...pts].reverse().map((p) => `<tr><td>${monthName(p.month)} R${p.round}</td><td class="num">${money(p.A)}</td><td class="num">${money(p.B)}</td></tr>`).join('') + '</tbody>';
}

function niceStep(raw) {
  const pow = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
}

function nudgeEndLabels(el) {
  const labels = $$('.end-label', el);
  if (labels.length < 2) return;
  const [a, b] = labels.map((t) => Number(t.getAttribute('y')));
  if (Math.abs(a - b) < 14) {
    const mid = (a + b) / 2;
    const up = a < b ? 0 : 1;
    labels[up].setAttribute('y', mid - 7);
    labels[1 - up].setAttribute('y', mid + 7);
  }
}

// ---------- saved searches + market detail ----------
async function loadSaved() {
  const list = await api('/api/searches');
  $('#saved-empty').hidden = list.length > 0;
  if (!state.marketKey && list.length) state.marketKey = list[0].key;
  $('#saved-list').innerHTML = list
    .map((s) => `<li class="saved ${s.key === state.marketKey ? 'active' : ''}" data-key="${esc(s.key)}">
      <b>${esc(s.q)}</b>
      <small>${esc(s.sources.join(', '))}${s.maxPrice ? ` · up to ${money(s.maxPrice)}` : ''} · ${s.tracked} cars tracked · ${s.lastRun ? 'last run ' + ago(s.lastRun) : 'not run yet'}</small>
      <div class="actions">
        <label class="switch" title="Rerun every day"><input type="checkbox" data-auto ${s.auto ? 'checked' : ''} /><span class="track"></span><span>Daily</span></label>
        <button class="btn ghost small" data-run>Run now</button>
        <button class="icon-btn" data-remove aria-label="Stop tracking">✕</button>
      </div>
    </li>`)
    .join('');
  $$('.saved', $('#saved-list')).forEach((li) => {
    const key = li.dataset.key;
    li.addEventListener('click', (e) => {
      if (e.target.closest('.actions')) return;
      state.marketKey = key;
      $$('.saved').forEach((x) => x.classList.toggle('active', x === li));
      loadMarketDetail();
    });
    $('[data-auto]', li).addEventListener('change', (e) => api('/api/searches/' + encodeURIComponent(key), { method: 'PATCH', body: { auto: e.target.checked } }));
    $('[data-run]', li).addEventListener('click', async (e) => {
      e.target.textContent = 'Running…';
      e.target.disabled = true;
      try {
        await api('/api/searches/' + encodeURIComponent(key) + '/run', { method: 'POST' });
      } finally {
        state.marketKey = key;
        loadMarket();
      }
    });
    $('[data-remove]', li).addEventListener('click', async () => {
      await api('/api/searches/' + encodeURIComponent(key), { method: 'DELETE' });
      if (state.marketKey === key) state.marketKey = null;
      loadMarket();
    });
  });
  loadMarketDetail();
}

async function loadMarketDetail(refresh = false) {
  const key = state.marketKey;
  $('#market-detail').hidden = !key;
  if (!key) return;
  const m = await api(`/api/market?key=${encodeURIComponent(key)}${refresh ? '&refresh=1' : ''}`);
  $('#md-title').textContent = m.search?.q || key.split('|')[0];
  $('#md-sub').textContent = `${m.tracked} cars seen since ${m.search?.createdAt ? new Date(m.search.createdAt).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' }) : 'you started'}`;
  const tile = (label, value, sub = '') => `<div class="tile"><small>${label}</small><b>${value}</b><span>${sub}</span></div>`;
  $('#md-tiles').innerHTML =
    tile('Listed now', m.activeCount, 'cars') +
    tile('Median asking', money(m.medianAsking), 'listed now') +
    tile('Left the market', m.goneCount, m.medianDaysToLeave != null ? `typically after ${m.medianDaysToLeave} days` : 'none yet') +
    tile('Median last price', money(m.medianLeftPrice), 'of cars that left');

  $('#md-years').innerHTML = m.byRegYear.length
    ? `<table class="mini"><thead><tr><th>Reg year</th><th class="num">Cars</th><th class="num">Median asking</th></tr></thead><tbody>${m.byRegYear.map((r) => `<tr><td>${r.year}</td><td class="num">${r.count}</td><td class="num">${money(r.median)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted">Needs registration dates. They appear as searches run.</p>';

  const item = (v, right, sub) => `<li class="hist-item">
      <div><span class="badge ${esc(v.source)}">${esc(v.source)}</span> <a href="${esc(safeUrl(v.url))}" target="_blank" rel="noopener">${esc(v.title)}</a><br /><small>${sub}</small></div>
      <div class="amt">${right}</div></li>`;
  $('#md-gone').innerHTML = m.recentlyGone.length
    ? m.recentlyGone.map((v) => item(v, `${money(v.price)}<small>last asking</small>`, `Gone around ${new Date(v.lastSeen).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })} · listed ${v.daysListed} days${v.snapshot.regDate ? ' · reg ' + v.snapshot.regDate.slice(0, 7) : ''}${v.priceChange < 0 ? ` · dropped ${money(-v.priceChange)}` : ''}`)).join('')
    : '<p class="muted">None yet. This fills in as the search reruns over the coming days.</p>';
  $('#md-drops').innerHTML = m.priceDrops.length
    ? m.priceDrops.map((v) => item(v, `<span style="color:var(--good-ink)">↓ ${money(-v.priceChange)}</span><small>now ${money(v.price)}</small>`, `Listed ${v.daysListed} days · was ${money(v.firstPrice)}`)).join('')
    : '<p class="muted">No price drops seen yet.</p>';

  $('#md-auctions').innerHTML = m.auctions.length
    ? `<table class="mini"><thead><tr><th>Car</th><th>Reg</th><th class="num">Final bid</th></tr></thead><tbody>${m.auctions
        .map((a) => `<tr><td>${esc(a.title)}${a.closedAt ? `<br><small class="muted">${new Date(a.closedAt).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' })}</small>` : ''}</td><td>${esc((a.regDate || '').slice(0, 7))}</td><td class="num"><b>${money(a.price)}</b></td></tr>`)
        .join('')}</tbody></table><p class="footnote"><a href="${esc(m.auctionsUrl)}" target="_blank" rel="noopener">See on Quotz</a></p>`
    : `<p class="muted">${m.auctionError ? esc(`Couldn't reach Quotz: ${m.auctionError}`) : 'None stored yet. Tap Refresh, or wait for the daily run.'}</p>`;
}
$('#md-refresh').addEventListener('click', async (e) => {
  e.target.textContent = 'Refreshing…';
  await loadMarketDetail(true).finally(() => (e.target.textContent = 'Refresh from Quotz'));
});

// ---------- watchlist & alerts ----------
state.sources = ['sgcarmart', 'carousell'].map((n) => ({ name: n, label: n === 'sgcarmart' ? n : n[0].toUpperCase() + n.slice(1) }));
state.notify = null;
let editingWatch = null;

async function refreshAlertBadge() {
  try {
    const { unread } = await api('/api/alerts');
    $('#alert-count').hidden = !unread;
    $('#alert-count').textContent = unread;
  } catch {}
}

async function loadAlertsTab() {
  const [watches, alerts, notify] = await Promise.all([api('/api/watches'), api('/api/alerts'), api('/api/notify')]);
  state.notify = notify;
  renderWatches(watches);
  renderAlerts(alerts.alerts);
  renderNotify(notify);
  // Seen now: clear the badge after a moment.
  if (alerts.unread) setTimeout(async () => {
    await api('/api/alerts/read', { method: 'POST', body: {} });
    refreshAlertBadge();
  }, 2500);
  refreshAlertBadge();
}

function renderWatches(list) {
  $('#watch-empty').hidden = list.length > 0;
  $('#watch-list').innerHTML = list
    .map((w) => `<li class="saved watch ${w.enabled ? '' : 'off'}" data-id="${esc(w.id)}">
      <b>${esc(w.name)}</b>
      <small>"${esc(w.q)}" · ${esc(w.summary)}<br>${w.sources?.length ? esc(w.sources.join(', ')) : 'all sites'} · every ${w.everyHours === 24 ? 'day' : w.everyHours + 'h'} · ${w.lastCheck ? 'checked ' + ago(w.lastCheck) : 'first check running…'} · ${w.seenCount} matched so far${w.lastError ? `<br><span class="warn">⚠ Last check failed: ${esc(w.lastError)}</span>` : ''}</small>
      <div class="actions">
        <label class="switch" title="On/off"><input type="checkbox" data-on ${w.enabled ? 'checked' : ''} /><span class="track"></span></label>
        <button class="btn ghost small" data-check>Check now</button>
        <button class="btn ghost small" data-edit-watch>Edit</button>
        <button class="icon-btn" data-del-watch aria-label="Delete watch">✕</button>
      </div>
    </li>`)
    .join('');
  $$('.watch', $('#watch-list')).forEach((li) => {
    const id = li.dataset.id;
    const w = list.find((x) => x.id === id);
    $('[data-on]', li).addEventListener('change', async (e) => {
      await api('/api/watches/' + id, { method: 'PATCH', body: { enabled: e.target.checked } });
      li.classList.toggle('off', !e.target.checked);
    });
    $('[data-check]', li).addEventListener('click', async (e) => {
      e.target.textContent = 'Checking…';
      e.target.disabled = true;
      try {
        const r = await api('/api/watches/' + id + '/check', { method: 'POST' });
        e.target.textContent = `${r.matches} match${r.matches === 1 ? '' : 'es'}`;
        const errs = Object.keys(r.errors || {});
        if (errs.length) e.target.title = 'Some sites failed: ' + errs.join(', ');
      } catch (err) {
        e.target.textContent = 'Failed';
      }
      setTimeout(loadAlertsTab, 1200);
    });
    $('[data-edit-watch]', li).addEventListener('click', () => openWatchEditor(w));
    $('[data-del-watch]', li).addEventListener('click', async () => {
      if (!confirmInline(li, `Delete "${w.name}"?`)) return;
      await api('/api/watches/' + id, { method: 'DELETE' });
      loadAlertsTab();
    });
  });
}

// Two-tap delete without a browser dialog: first tap arms, second confirms.
function confirmInline(li, msg) {
  if (li.dataset.armed) return true;
  li.dataset.armed = '1';
  const b = $('[data-del-watch]', li);
  b.textContent = 'Sure?';
  b.style.width = 'auto';
  b.title = msg;
  setTimeout(() => {
    delete li.dataset.armed;
    b.textContent = '✕';
    b.style.width = '';
  }, 3000);
  return false;
}

const ALERT_ICON = { new: '🚗', drop: '📉', start: '👀', test: '🔔' };
function renderAlerts(alerts) {
  $('#alert-empty').hidden = alerts.length > 0;
  $('#alert-list').innerHTML = alerts
    .slice(0, 100)
    .map((a) => `<li class="alert ${a.read ? '' : 'unread'}">
      <span class="ico" aria-hidden="true">${ALERT_ICON[a.kind] || '🔔'}</span>
      <div><b>${esc(a.title)}</b> <span class="when">${ago(a.at)}</span></div>
      <p>${esc(a.body)}</p>
      ${a.cars?.length ? `<div class="cars">${a.cars.map((c) => `<a href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener">${esc(c.title)} · ${money(c.price)}</a>`).join('')}</div>` : ''}
    </li>`)
    .join('');
}
$('#mark-read').addEventListener('click', async () => {
  await api('/api/alerts/read', { method: 'POST', body: {} });
  loadAlertsTab();
});

function renderNotify(n) {
  $('#ntfy-enabled').checked = !!n.ntfyEnabled;
  $('#ntfy-topic').textContent = n.ntfyTopic;
  $('#tg-enabled').checked = !!n.telegramEnabled;
  $('#tg-token').value = n.telegramToken || '';
  $('#tg-chat').value = n.telegramChatId || '';
  $('#mac-channel').hidden = !n.isMac;
  $('#mac-enabled').checked = !!n.macEnabled;
  const on = [n.ntfyEnabled && 'phone (ntfy)', n.telegramEnabled && 'Telegram', n.macEnabled && 'Mac'].filter(Boolean);
  $('#notify-summary').textContent = on.length ? 'Sending to ' + on.join(', ') : 'Not set up: alerts only show here';
  if (!on.length) $('#notify-panel').open = true;
}
async function saveNotify() {
  const n = await api('/api/notify', {
    method: 'PATCH',
    body: { ntfyEnabled: $('#ntfy-enabled').checked, telegramEnabled: $('#tg-enabled').checked, telegramToken: $('#tg-token').value, telegramChatId: $('#tg-chat').value, macEnabled: $('#mac-enabled').checked },
  });
  renderNotify({ ...state.notify, ...n });
}
$('#notify-save').addEventListener('click', async () => {
  await saveNotify();
  $('#notify-result').textContent = 'Saved.';
});
$('#notify-test').addEventListener('click', async () => {
  await saveNotify();
  $('#notify-result').textContent = 'Sending…';
  const r = await api('/api/notify/test', { method: 'POST' });
  const parts = Object.entries(r).map(([k, v]) => `${k}: ${v === 'ok' ? 'sent ✓' : v}`);
  $('#notify-result').textContent = parts.length ? parts.join(' · ') : 'Turn on at least one channel first.';
});
$('#copy-topic').addEventListener('click', async (e) => {
  try {
    await navigator.clipboard.writeText($('#ntfy-topic').textContent);
    e.target.textContent = 'Copied';
  } catch {
    const r = document.createRange();
    r.selectNodeContents($('#ntfy-topic'));
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    e.target.textContent = 'Selected';
  }
  setTimeout(() => (e.target.textContent = 'Copy'), 1500);
});

// ----- watch editor -----
function openWatchEditor(w = null, prefill = {}) {
  editingWatch = w;
  const f = $('#watch-form');
  f.reset();
  $('#watch-title').textContent = w ? 'Edit watch' : 'New watch';
  const v = { notifyNew: true, notifyDrops: true, everyHours: 6, ...prefill, ...(w || {}) };
  for (const el of f.elements) {
    if (!el.name || v[el.name] == null) continue;
    if (el.type === 'checkbox') el.checked = !!v[el.name];
    else el.value = v[el.name];
  }
  const chosen = new Set(v.sources?.length ? v.sources : state.sources.map((s) => s.name));
  $('#watch-sources').innerHTML = state.sources
    .map((s) => `<label class="chip ${esc(s.name)}"><input type="checkbox" name="wsrc" value="${esc(s.name)}" ${chosen.has(s.name) ? 'checked' : ''} /><span>${esc(s.label)}</span></label>`)
    .join('');
  // Filters: an existing watch keeps its own; a new one offers the search filters in use.
  watchFilters = CarFilters.clean(w ? w.filters : prefill.filters || state.filters);
  const chipsText = CarFilters.chips(watchFilters).map((c) => c.label).join(', ');
  $('#watch-filters-row').hidden = !chipsText;
  $('#watch-filters-text').textContent = `Also use filters: ${chipsText}`;
  f.elements.useFilters.checked = true;
  $('#watch-dialog').showModal();
}
let watchFilters = CarFilters.clean(null);
$('#new-watch').addEventListener('click', () => openWatchEditor());
$('#watch-search').addEventListener('click', () => {
  const p = state.lastSearch?.params || {};
  const monthly = state.budget === 'monthly';
  openWatchEditor(null, {
    q: p.q,
    sources: (p.sources || '').split(',').filter(Boolean),
    minPrice: monthly ? null : p.minPrice,
    maxPrice: monthly ? null : p.maxPrice,
    maxMonthly: monthly ? Number($('#max-mth').value) || null : null,
    includeRunning: monthly && $('#include-running').checked,
  });
});
$('#watch-dialog').addEventListener('close', async () => {
  if ($('#watch-dialog').returnValue !== 'save') return;
  const f = $('#watch-form');
  const body = {};
  for (const el of f.elements) {
    if (!el.name || el.name === 'wsrc' || el.name === 'useFilters') continue;
    body[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  body.filters = f.elements.useFilters.checked ? watchFilters : CarFilters.clean(null);
  const all = state.sources.map((s) => s.name);
  const picked = $$('input[name=wsrc]:checked', f).map((i) => i.value);
  body.sources = picked.length === all.length ? [] : picked; // [] = all sites, including any added later
  const s = state.settings;
  body.loan = { loanPct: s.loanPct, interestRate: s.interestRate, loanYears: s.loanYears, insuranceOverride: s.insuranceOverride };
  try {
    if (editingWatch) await api('/api/watches/' + editingWatch.id, { method: 'PATCH', body });
    else await api('/api/watches', { method: 'POST', body });
  } catch (e) {
    alertInline(e.message);
    return;
  }
  showTab('alerts');
  setTimeout(loadAlertsTab, 4000); // first check runs in the background
});
function alertInline(msg) {
  setStatus('', `<span class="err">${esc(msg)}</span>`);
}

// Start once we know who's here (on a server with accounts, after signing in).
Account.boot(() => {
  setInterval(refreshAlertBadge, 60 * 1000);
  refreshAlertBadge();
  loadSources();
  updateBudgetNote();
  loadShortlist().then(restoreSession);
});
