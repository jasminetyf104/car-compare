// Price history: remembers every listing the app has seen, when, and at what
// asking price, so it can show price drops, days on market, and cars that
// have left the market (probably sold). Also keeps saved searches and Quotz
// dealer-auction results.
//
// Stored as one JSON file (data/history.json). Fine for tens of thousands of
// listings; no database needed.

const fs = require('fs');
const path = require('path');

const DAY = 24 * 3600 * 1000;
// A listing is treated as having left the market once a rerun of the same
// search has missed it this many times in a row, at least GONE_AFTER_DAYS
// after it was last seen.
const GONE_AFTER_MISSES = 2;
const GONE_AFTER_DAYS = 3;
const KEEP_DAYS = 400; // forget listings not seen for over a year
// Searches that return fewer cars than this from a source are too small to
// judge absences by (the site may have been half-loaded or blocked).
const MIN_RESULTS_TO_JUDGE = 5;

const SNAPSHOT_KEYS = ['regDate', 'mileage', 'engineCc', 'coeYearsLeft', 'depreciation', 'omv', 'arf', 'owners', 'fuelType', 'vehicleType', 'transmission'];

function searchKey({ q, sources = [], minPrice = null, maxPrice = null }) {
  return [String(q || '').trim().toLowerCase().replace(/\s+/g, ' '), [...sources].sort().join('+'), minPrice || '', maxPrice || ''].join('|');
}

class History {
  constructor(file) {
    this.file = file;
    this.data = { listings: {}, searches: {}, auctions: {} };
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.data = { listings: {}, searches: {}, auctions: {}, ...raw };
    } catch {}
    // Saved searches belong to people (savedBy: { userId: { auto } }). Older files
    // stored one shared flag; that becomes the 'local' (no-login) person's.
    for (const s of Object.values(this.data.searches)) {
      if (!s.savedBy) s.savedBy = s.saved ? { local: { auto: !!s.auto } } : {};
      syncFlags(s);
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file); // atomic: never leaves a half-written file
  }

  // ---------- listings ----------

  /**
   * Record the results of one search run.
   * @param {object} params   { q, sources, minPrice, maxPrice }
   * @param {object[]} results listings returned
   * @param {string[]} okSources sources that answered without error
   */
  recordRun(params, results, okSources, now = Date.now()) {
    const key = searchKey(params);
    const seenIds = new Set();
    for (const l of results) {
      seenIds.add(l.id);
      this.upsert(l, key, now);
    }

    // Absences: only for sources that answered properly this time.
    const countBySource = {};
    for (const l of results) countBySource[l.source] = (countBySource[l.source] || 0) + 1;
    for (const h of Object.values(this.data.listings)) {
      if (h.status !== 'active' || seenIds.has(h.id) || !h.queries.includes(key)) continue;
      if (!okSources.includes(h.source) || (countBySource[h.source] || 0) < MIN_RESULTS_TO_JUDGE) continue;
      h.missCount = (h.missCount || 0) + 1;
      if (h.missCount >= GONE_AFTER_MISSES && now - h.lastSeen >= GONE_AFTER_DAYS * DAY) {
        h.status = 'gone';
        h.goneAt = h.lastSeen; // last time we know it was still listed
      }
    }

    const s = this.data.searches[key] || { key, ...params, saved: false, auto: false, createdAt: now, runs: [] };
    s.lastRun = now;
    s.runs = [...(s.runs || []), { at: now, count: results.length, ok: okSources }].slice(-60);
    this.data.searches[key] = s;
    this.prune(now);
    this.save();
    return key;
  }

  upsert(l, key, now) {
    let h = this.data.listings[l.id];
    if (!h) {
      h = this.data.listings[l.id] = { id: l.id, source: l.source, firstSeen: now, prices: [], queries: [], status: 'active', missCount: 0 };
    }
    h.title = l.title;
    h.url = l.url;
    h.image = l.image || h.image || null;
    h.lastSeen = now;
    h.missCount = 0;
    if (h.status === 'gone') {
      h.status = 'active'; // came back (relisted, or we were wrong)
      delete h.goneAt;
    }
    if (!h.queries.includes(key)) h.queries.push(key);
    const last = h.prices[h.prices.length - 1];
    if (l.price != null && (!last || last.price !== l.price)) h.prices.push({ at: now, price: l.price });
    h.snapshot = { ...(h.snapshot || {}), ...Object.fromEntries(SNAPSHOT_KEYS.filter((k) => l[k] != null).map((k) => [k, l[k]])) };
  }

  prune(now) {
    for (const [id, h] of Object.entries(this.data.listings)) {
      if (now - h.lastSeen > KEEP_DAYS * DAY) delete this.data.listings[id];
    }
  }

  /** What we know about one listing's past, for badges and the compare table. */
  summary(id, now = Date.now()) {
    const h = this.data.listings[id];
    if (!h) return null;
    const first = h.prices[0];
    const last = h.prices[h.prices.length - 1];
    const drops = h.prices.slice(1).filter((p, i) => p.price < h.prices[i].price);
    return {
      firstSeen: h.firstSeen,
      lastSeen: h.lastSeen,
      daysListed: Math.max(0, Math.round(((h.status === 'gone' ? h.goneAt : now) - h.firstSeen) / DAY)),
      status: h.status,
      firstPrice: first ? first.price : null,
      priceChange: first && last ? last.price - first.price : 0,
      lastChangeAt: h.prices.length > 1 ? last.at : null,
      drops: drops.length,
      prices: h.prices,
    };
  }

  /** Market picture for one search: what's listed, what's gone, what's dropped. */
  market(key, now = Date.now()) {
    const all = Object.values(this.data.listings).filter((h) => h.queries.includes(key));
    const active = all.filter((h) => h.status === 'active');
    const gone = all.filter((h) => h.status === 'gone');
    const lastPrice = (h) => (h.prices.length ? h.prices[h.prices.length - 1].price : null);
    const view = (h) => ({ id: h.id, source: h.source, title: h.title, url: h.url, image: h.image, ...this.summary(h.id, now), price: lastPrice(h), snapshot: h.snapshot || {} });
    const median = (xs) => {
      const v = xs.filter((x) => x != null).sort((a, b) => a - b);
      if (!v.length) return null;
      const m = Math.floor(v.length / 2);
      return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
    };
    const goneViews = gone.map(view).sort((a, b) => b.lastSeen - a.lastSeen);
    return {
      key,
      search: this.data.searches[key] || null,
      tracked: all.length,
      activeCount: active.length,
      goneCount: gone.length,
      medianAsking: median(active.map(lastPrice)),
      medianLeftPrice: median(goneViews.map((g) => g.price)),
      medianDaysToLeave: median(goneViews.map((g) => g.daysListed)),
      recentlyGone: goneViews.slice(0, 30),
      priceDrops: active
        .map(view)
        .filter((v) => v.priceChange < 0)
        .sort((a, b) => a.priceChange - b.priceChange)
        .slice(0, 20),
      byRegYear: Object.entries(
        active.reduce((m, h) => {
          const y = (h.snapshot?.regDate || '').slice(0, 4);
          if (y) (m[y] = m[y] || []).push(lastPrice(h));
          return m;
        }, {})
      )
        .map(([year, prices]) => ({ year, count: prices.length, median: median(prices) }))
        .sort((a, b) => b.year.localeCompare(a.year)),
    };
  }

  // ---------- saved searches ----------

  listSearches(uid = 'local') {
    return Object.values(this.data.searches)
      .filter((s) => s.savedBy?.[uid])
      .map((s) => ({ ...s, savedBy: undefined, saved: true, auto: s.savedBy[uid].auto, runs: undefined, runCount: (s.runs || []).length, lastCount: (s.runs || []).slice(-1)[0]?.count ?? null, tracked: Object.values(this.data.listings).filter((h) => h.queries.includes(s.key)).length }))
      .sort((a, b) => a.q.localeCompare(b.q));
  }

  saveSearch(params, { auto = true, uid = 'local' } = {}) {
    const key = searchKey(params);
    const s = this.data.searches[key] || { key, ...params, createdAt: Date.now(), runs: [], savedBy: {} };
    s.savedBy = { ...s.savedBy, [uid]: { auto: !!auto } };
    syncFlags(s);
    this.data.searches[key] = s;
    this.save();
    return { ...s, savedBy: undefined, saved: true, auto: !!auto };
  }

  isSaved(key, uid = 'local') {
    return !!this.data.searches[key]?.savedBy?.[uid];
  }

  updateSearch(key, patch, uid = 'local') {
    const s = this.data.searches[key];
    if (!s) return null;
    const mine = s.savedBy[uid];
    if ('saved' in patch && !patch.saved) delete s.savedBy[uid];
    else if (mine && 'auto' in patch) mine.auto = !!patch.auto;
    else if (!mine && patch.saved) s.savedBy[uid] = { auto: !!patch.auto };
    syncFlags(s);
    this.save();
    const now = s.savedBy[uid];
    return { ...s, savedBy: undefined, saved: !!now, auto: !!now?.auto };
  }

  // When a person's account is removed or their data moves to a new account.
  moveSaved(fromUid, toUid) {
    for (const s of Object.values(this.data.searches)) {
      if (!s.savedBy?.[fromUid]) continue;
      if (toUid) s.savedBy[toUid] = s.savedBy[fromUid];
      delete s.savedBy[fromUid];
      syncFlags(s);
    }
    this.save();
  }

  dueSearches(now = Date.now(), everyMs = DAY) {
    return Object.values(this.data.searches).filter((s) => s.saved && s.auto && (!s.lastRun || now - s.lastRun >= everyMs));
  }

  // ---------- Quotz dealer auctions (real transacted prices) ----------

  recordAuctions(slug, bids, now = Date.now()) {
    for (const b of bids) {
      const id = `${slug}|${b.title}|${b.regDate}|${b.price}`;
      if (!this.data.auctions[id]) this.data.auctions[id] = { id, slug, ...b, recordedAt: now };
    }
    this.save();
  }

  auctions(slug) {
    return Object.values(this.data.auctions)
      .filter((a) => a.slug === slug)
      .sort((a, b) => (b.closedAt || b.recordedAt) - (a.closedAt || a.recordedAt));
  }
}

// 'saved' / 'auto' on a search mean "someone saved it" / "someone wants it rerun daily".
function syncFlags(s) {
  const owners = Object.values(s.savedBy || {});
  s.saved = owners.length > 0;
  s.auto = owners.some((o) => o.auto);
}

module.exports = { History, searchKey, DAY, GONE_AFTER_MISSES, GONE_AFTER_DAYS, MIN_RESULTS_TO_JUDGE };
