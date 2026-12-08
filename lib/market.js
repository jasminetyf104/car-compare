// Market data from outside the listing sites:
//  - COE bidding results from LTA via data.gov.sg (official, free, no key)
//  - Dealer auction final bids from Quotz (sgcarmart's auction site): these
//    are real transacted prices, though they're what dealers paid, so lower
//    than a retail asking price.

const fs = require('fs');
const path = require('path');
const { fetchText } = require('./fetcher');
const { stripTags } = require('./extract');
const { toIsoDate, toNumber } = require('./normalize');

const COE_DATASET = 'd_69b3380ad7e51aff3a7dcc84eba52b8a';
const COE_API = (offset, limit) =>
  `https://data.gov.sg/api/action/datastore_search?resource_id=${COE_DATASET}&limit=${limit}&offset=${offset}`;
const COE_REFRESH_MS = 12 * 3600 * 1000;

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`data.gov.sg responded ${res.status}`);
  return res.json();
}

/** All COE results for car categories A, B and E, oldest first. Cached on disk. */
async function coeResults(cacheFile) {
  let cached = null;
  try {
    cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (Date.now() - cached.fetchedAt < COE_REFRESH_MS) return cached;
  } catch {}
  try {
    const rows = [];
    const limit = 1000;
    for (let offset = 0; offset < 20000; offset += limit) {
      const page = await fetchJson(COE_API(offset, limit));
      const recs = page?.result?.records || [];
      rows.push(...recs);
      if (recs.length < limit) break;
    }
    const results = rows
      .map((r) => ({
        month: r.month,
        round: Number(r.bidding_no),
        category: String(r.vehicle_class || '').replace(/^Category\s*/i, ''),
        premium: Number(String(r.premium).replace(/,/g, '')),
        quota: Number(r.quota),
        bidsReceived: Number(String(r.bids_received).replace(/,/g, '')),
      }))
      .filter((r) => ['A', 'B', 'E'].includes(r.category) && r.premium > 0)
      .sort((a, b) => a.month.localeCompare(b.month) || a.round - b.round);
    const out = { fetchedAt: Date.now(), results };
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(out));
    return out;
  } catch (e) {
    if (cached) return { ...cached, stale: true, error: e.message };
    throw e;
  }
}

// ---------- Quotz ----------

function quotzSlug(q) {
  return String(q || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// "11 days ago" / "1 months ago" -> approximate timestamp
function agoToTime(s, now = Date.now()) {
  const m = String(s).match(/(\d+)\s*(minute|hour|day|week|month|year)s?\s*ago/i);
  if (!m) return null;
  const unit = { minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2.63e9, year: 3.156e10 }[m[2].toLowerCase()];
  return now - Number(m[1]) * unit;
}

/** Parse a Quotz /sell/<model> page into [{ title, regDate, price, closedAt }]. */
function parseQuotz(html, now = Date.now()) {
  const text = stripTags(html);
  const out = [];
  const re = /Reg:\s*(\d{1,2}-[A-Za-z]{3}-\d{4})\s*Final bid price:\s*\$\s*([\d,]+)\s*(?:Auction Closed\s*([^$]*?\bago\b))?/gi;
  let prevEnd = 0;
  let m;
  while ((m = re.exec(text))) {
    // The model name sits between the previous entry and this "Reg:".
    let title = text.slice(prevEnd, m.index).replace(/.*\bago\b/i, '').trim();
    title = title.split(/\s{2,}|\|/).pop().trim().slice(-90);
    prevEnd = re.lastIndex;
    const price = toNumber(m[2]);
    if (!price || !title) continue;
    out.push({ title, regDate: toIsoDate(m[1]), price, closedAt: m[3] ? agoToTime(m[3], now) : null });
  }
  return out;
}

async function quotzBids(q) {
  const slug = quotzSlug(q);
  if (!slug) return { slug, bids: [] };
  const url = `https://www.quotz.com.sg/sell/${slug}`;
  const html = await fetchText(url);
  return { slug, url, bids: parseQuotz(html) };
}

module.exports = { coeResults, quotzBids, parseQuotz, quotzSlug, agoToTime };
