// Watchlist: rules like "Honda Vezel under S$75k, COE 4+ yrs, under 80,000 km".
// Each check compares the cars that match now with what the watch has seen
// before, and raises alerts for new matching cars and price drops.
//
// Stored in data/watchlist.json together with the notification settings.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const CarCosts = require('../public/costs');
const CarFilters = require('../public/filters');

const HOUR = 3600 * 1000;
const MAX_ALERTS = 300;

function newId() {
  return crypto.randomBytes(5).toString('hex');
}

function tokens(s) {
  return String(s || '')
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter(Boolean);
}

/** Does this listing satisfy every rule in the watch? */
function matches(w, l, now = Date.now()) {
  if (w.sources?.length && !w.sources.includes(l.source)) return false;
  const title = String(l.title || '').toLowerCase();
  if (!tokens(w.q).every((t) => title.includes(t))) return false;
  if (w.minPrice && (l.price == null || l.price < w.minPrice)) return false;
  if (w.maxPrice && (l.price == null || l.price > w.maxPrice)) return false;
  if (w.maxMileage && l.mileage != null && l.mileage > w.maxMileage) return false;
  if (w.minCoeYears && l.coeYearsLeft != null && l.coeYearsLeft < w.minCoeYears) return false; // not stated: keep
  if (w.minRegYear && l.regDate && Number(l.regDate.slice(0, 4)) < w.minRegYear) return false; // not stated: keep
  if (w.maxDepreciation && l.depreciation != null && l.depreciation > w.maxDepreciation) return false;
  if (w.maxMonthly) {
    const b = CarCosts.monthlyBudget(l, w.loan || CarCosts.DEFAULTS, !!w.includeRunning);
    // No monthly figure (price missing, or it must be paid in full): it can't fit a monthly budget.
    if (b?.total == null || b.total > w.maxMonthly) return false;
  }
  if (w.filters && !CarFilters.passes(l, w.filters)) return false; // fuel efficient, large boot, wheelchair…
  return true;
}

/** Plain-language summary of a watch's rules, for lists and notifications. */
function describe(w) {
  const money = (n) => 'S$' + Math.round(n).toLocaleString('en-SG');
  const parts = [];
  if (w.minPrice && w.maxPrice) parts.push(`${money(w.minPrice)}–${money(w.maxPrice)}`);
  else if (w.maxPrice) parts.push(`under ${money(w.maxPrice)}`);
  else if (w.minPrice) parts.push(`over ${money(w.minPrice)}`);
  if (w.maxMonthly) parts.push(`≤ ${money(w.maxMonthly)}/mth${w.includeRunning ? ' incl. insurance & road tax' : ''}`);
  if (w.maxMileage) parts.push(`under ${Math.round(w.maxMileage).toLocaleString('en-SG')} km`);
  if (w.minCoeYears) parts.push(`${w.minCoeYears}+ yrs COE`);
  if (w.minRegYear) parts.push(`reg ${w.minRegYear} or later`);
  if (w.maxDepreciation) parts.push(`dep ≤ ${money(w.maxDepreciation)}/yr`);
  for (const c of CarFilters.chips(w.filters)) parts.push(c.label);
  return parts.join(' · ') || 'any price';
}

const WATCH_FIELDS = {
  numbers: ['minPrice', 'maxPrice', 'maxMonthly', 'maxMileage', 'minCoeYears', 'minRegYear', 'maxDepreciation', 'everyHours'],
  bools: ['includeRunning', 'notifyNew', 'notifyDrops', 'enabled'],
};

function cleanWatch(input, existing = {}) {
  const w = { ...existing };
  if ('name' in input || !existing.name) w.name = String(input.name || input.q || 'Watch').trim().slice(0, 80);
  if ('q' in input) w.q = String(input.q || '').trim().slice(0, 120);
  if ('sources' in input) w.sources = (Array.isArray(input.sources) ? input.sources : String(input.sources || '').split(',')).map((s) => s.trim()).filter(Boolean);
  for (const k of WATCH_FIELDS.numbers) {
    if (k in input) {
      const n = input[k] === '' || input[k] == null ? null : Number(input[k]);
      w[k] = Number.isFinite(n) && n > 0 ? n : null;
    }
  }
  for (const k of WATCH_FIELDS.bools) if (k in input) w[k] = !!input[k];
  if ('filters' in input) w.filters = CarFilters.clean(input.filters);
  if ('loan' in input && input.loan) {
    const l = input.loan;
    w.loan = { loanPct: l.loanPct === 'max' ? 'max' : Number(l.loanPct) || 0, interestRate: Number(l.interestRate) || CarCosts.DEFAULTS.interestRate, loanYears: Number(l.loanYears) || 7, insuranceOverride: Number(l.insuranceOverride) || null };
  }
  w.everyHours = Math.min(48, Math.max(1, w.everyHours || 6));
  if (w.notifyNew == null) w.notifyNew = true;
  if (w.notifyDrops == null) w.notifyDrops = true;
  if (w.enabled == null) w.enabled = true;
  return w;
}

class Watchlist {
  constructor(file) {
    this.file = file;
    this.data = { watches: [], alerts: [], notify: {} };
    try {
      this.data = { watches: [], alerts: [], notify: {}, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch {}
    // A private, hard-to-guess ntfy topic by default (anyone who knows the
    // topic name can read its messages, so it must not be guessable).
    if (!this.data.notify.ntfyTopic) {
      this.data.notify = { ntfyEnabled: false, ntfyServer: 'https://ntfy.sh', ntfyTopic: `carcompare-${crypto.randomBytes(8).toString('hex')}`, telegramEnabled: false, macEnabled: false, ...this.data.notify };
      this.save();
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    fs.renameSync(tmp, this.file);
  }

  list() {
    return this.data.watches.map((w) => ({ ...w, seen: undefined, seenCount: Object.keys(w.seen || {}).length, summary: describe(w) }));
  }

  get(id) {
    return this.data.watches.find((w) => w.id === id);
  }

  add(input) {
    const w = cleanWatch(input, { id: newId(), createdAt: Date.now(), seen: {}, initialized: false, lastCheck: null });
    if (!w.q) throw new Error('Give the watch a car model to look for.');
    this.data.watches.push(w);
    this.save();
    return w;
  }

  update(id, input) {
    const i = this.data.watches.findIndex((w) => w.id === id);
    if (i < 0) return null;
    const before = this.data.watches[i];
    const w = cleanWatch(input, before);
    // Rules changed: start fresh so the next check reports what matches now,
    // instead of flooding alerts for cars that were already listed.
    const rulesChanged = ['q', 'sources', ...WATCH_FIELDS.numbers.filter((k) => k !== 'everyHours'), 'includeRunning', 'filters'].some(
      (k) => JSON.stringify(before[k]) !== JSON.stringify(w[k])
    );
    if (rulesChanged) Object.assign(w, { seen: {}, initialized: false });
    this.data.watches[i] = w;
    this.save();
    return w;
  }

  remove(id) {
    this.data.watches = this.data.watches.filter((w) => w.id !== id);
    this.save();
  }

  /** Record (or clear) a failed check. Still counts as a check, so blocked sites aren't retried every few minutes. */
  noteFailure(id, message, now = Date.now()) {
    const w = this.get(id);
    if (!w) return;
    w.lastError = message;
    if (message) w.lastCheck = now;
    this.save();
  }

  due(now = Date.now()) {
    return this.data.watches.filter((w) => w.enabled && (!w.lastCheck || now - w.lastCheck >= w.everyHours * HOUR));
  }

  /**
   * Compare current listings with what each watch has seen.
   * @param {object[]} listings cars from a search
   * @param {object} opts { watchIds: only these watches, fullCheck: mark lastCheck }
   * @returns {object[]} new alerts (also stored)
   */
  evaluate(listings, { watchIds = null, fullCheck = false, now = Date.now() } = {}) {
    const created = [];
    for (const w of this.data.watches) {
      if (!w.enabled || (watchIds && !watchIds.includes(w.id))) continue;
      const hits = listings.filter((l) => matches(w, l, now));
      w.seen = w.seen || {};
      const fresh = [];
      const drops = [];
      for (const l of hits) {
        const prev = w.seen[l.id];
        if (!prev) {
          if (w.initialized) fresh.push(l);
        } else if (l.price != null && prev.price != null && l.price < prev.price) {
          drops.push({ l, from: prev.price });
        }
        w.seen[l.id] = { price: l.price ?? prev?.price ?? null, at: now };
      }

      if (!w.initialized && fullCheck) {
        // First check: one summary instead of an alert per car already listed.
        created.push(this.pushAlert({ watchId: w.id, kind: 'start', title: `Watching ${w.name}`, body: hits.length ? `${hits.length} car${hits.length === 1 ? '' : 's'} match right now. You'll be told about new ones and price drops.` : `Nothing matches yet. You'll be told as soon as something does.`, cars: hits.slice(0, 5).map(carRef), at: now }));
        w.initialized = true;
      }
      if (fresh.length && w.notifyNew) {
        created.push(this.pushAlert({ watchId: w.id, kind: 'new', title: `${fresh.length} new: ${w.name}`, body: fresh.slice(0, 3).map((l) => `${l.title} · ${fmt(l.price)}`).join('\n') + (fresh.length > 3 ? `\n+${fresh.length - 3} more` : ''), cars: fresh.slice(0, 10).map(carRef), at: now }));
      }
      if (drops.length && w.notifyDrops) {
        created.push(this.pushAlert({ watchId: w.id, kind: 'drop', title: `Price drop: ${w.name}`, body: drops.slice(0, 3).map(({ l, from }) => `${l.title}: ${fmt(from)} → ${fmt(l.price)}`).join('\n') + (drops.length > 3 ? `\n+${drops.length - 3} more` : ''), cars: drops.slice(0, 10).map(({ l, from }) => ({ ...carRef(l), from })), at: now }));
      }
      if (fullCheck) w.lastCheck = now;
    }
    this.save();
    return created;
  }

  pushAlert(a) {
    const alert = { id: newId(), read: false, ...a };
    this.data.alerts.unshift(alert);
    this.data.alerts = this.data.alerts.slice(0, MAX_ALERTS);
    return alert;
  }

  alerts() {
    return this.data.alerts;
  }

  markRead(ids = null) {
    for (const a of this.data.alerts) if (!ids || ids.includes(a.id)) a.read = true;
    this.save();
  }

  unread() {
    return this.data.alerts.filter((a) => !a.read).length;
  }

  // ---------- notification settings ----------
  getNotify({ reveal = false } = {}) {
    const n = { ...this.data.notify };
    if (!reveal && n.telegramToken) n.telegramToken = '••••' + n.telegramToken.slice(-4); // never send the full token back to the page
    return n;
  }

  setNotify(input) {
    const n = this.data.notify;
    for (const k of ['ntfyEnabled', 'telegramEnabled', 'macEnabled']) if (k in input) n[k] = !!input[k];
    if (input.ntfyServer) n.ntfyServer = String(input.ntfyServer).replace(/\/+$/, '');
    if (input.ntfyTopic && /^[A-Za-z0-9_-]{6,64}$/.test(input.ntfyTopic)) n.ntfyTopic = input.ntfyTopic;
    if (input.telegramToken && !input.telegramToken.startsWith('••••')) n.telegramToken = String(input.telegramToken).trim();
    if ('telegramChatId' in input) n.telegramChatId = String(input.telegramChatId || '').trim();
    this.save();
    return this.getNotify();
  }
}

function carRef(l) {
  return { id: l.id, title: l.title, price: l.price, url: l.url, source: l.source, image: l.image || null };
}

function fmt(n) {
  return n == null ? '—' : 'S$' + Math.round(n).toLocaleString('en-SG');
}

module.exports = { Watchlist, matches, describe, cleanWatch };
