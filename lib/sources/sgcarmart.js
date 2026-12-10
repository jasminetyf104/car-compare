// sgcarmart adapter.
// Checked Dec 2026: sgcarmart's current site searches at
//   /used-cars/listing?q=Honda%20Vezel
// and car pages live at /used-cars/info/<name>-<id>. The old
// /used_cars/listing.php?MOD=… address is kept only as a fallback, since it
// can now answer "not found" (404). Edit SEARCH_URLS if the site changes again.

const { fetchText, canRender } = require('../fetcher');
const { listingsFromPage, listingFromDetailPage, listingsFromLinks } = require('./common');
const { finalize, toIsoDate, toNumber } = require('../normalize');

const BASE = 'https://www.sgcarmart.com';
const PAGE_SIZE = 100;
const MAX_PAGES = 5; // up to 500 cars per search; each page is one request (one helper credit)
const NAME = 'sgcarmart';

function SEARCH_URLS(q, { minPrice, maxPrice } = {}) {
  const current = new URL('/used-cars/listing', BASE);
  current.searchParams.set('q', q);
  current.searchParams.set('limit', String(PAGE_SIZE)); // 100 per page is sgcarmart's maximum (default 20)
  const legacy = new URL('/used_cars/listing.php', BASE);
  legacy.searchParams.set('MOD', q);
  legacy.searchParams.set('RPG', '60');
  if (minPrice) legacy.searchParams.set('PR1', String(minPrice));
  if (maxPrice) legacy.searchParams.set('PR2', String(maxPrice));
  // Price limits are also applied by the app after the results come back.
  return [current.toString(), legacy.toString()];
}

function matchesUrl(url) {
  return /(^|\.)sgcarmart\.com$/i.test(new URL(url).hostname);
}

// Car page links: new style /used-cars/info/honda-fit-13a-g-1486668, old style info.php?ID=1486668
const NEW_LINK = /\/used-cars\/info\/(?:[a-z0-9-]*?-)?(\d{5,})\/?/;
const OLD_LINK = /info\.php\?ID=(\d+)/;

// Checked Dec 2026: the results page is a Next.js app. The cars aren't in the HTML as links; they're in the
// page's data stream (self.__next_f.push([1,"..."]) chunks), one JSON record per car, e.g.
//   8a5:{"id":1554256,"link":".../used-cars/info/subaru-impreza-5d-20i-s-1554256/?dl=5088","car_model":"Subaru Impreza 5D 2.0i-S",
//        "price":33988,"depreciation":13350,"registration_date":"29-Dec-2018","engine_capacity":"1,995 cc","date":"10-Dec-2026",
//        "type":"Hatchback","mileage":109000,"fuel_type":"Petrol","transmission":"Auto","owners":"1 Owner",
//        "image":"https://i.i-sgcm.com/cars_used/...jpg","coeLeft":"2y ","make":"Subaru","model":"Impreza"}
function fromDataStream(html) {
  const chunks = [];
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    try {
      chunks.push(JSON.parse('"' + m[1] + '"'));
    } catch {}
  }
  const stream = chunks.join('');
  const out = [];
  // Paging info sits next to the cars: {"current_page":1,...,"last_page":3,...,"per_page":20,...,"total":60}
  out.lastPage = Number((stream.match(/"last_page":(\d+)/) || [])[1]) || 1;
  out.total = Number((stream.match(/"per_page":\d+,"to":\d+,"total":(\d+)/) || [])[1]) || null;
  const seen = new Set();
  for (const line of stream.split('\n')) {
    const j = line.indexOf(':{"id":');
    if (j < 0 || !/^[0-9a-f]+$/i.test(line.slice(0, j))) continue;
    let r;
    try {
      r = JSON.parse(line.slice(j + 1));
    } catch {
      continue;
    }
    if (!r.id || !/used-cars\/info\//.test(r.link || '') || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(fromRecord(r));
  }
  return out;
}

const num = (v) => (typeof v === 'number' ? v : toNumber(String(v ?? '').replace(/n\.?a\.?/i, '')));
function coeYears(s) {
  const m = String(s || '').match(/(?:(\d+)\s*y)?\s*(?:(\d+)\s*m)?/i);
  if (!m || (!m[1] && !m[2])) return null;
  return Math.round(((+m[1] || 0) + (+m[2] || 0) / 12) * 100) / 100;
}

function fromRecord(r) {
  const posted = toIsoDate(r.date || '');
  return finalize({
    id: `${NAME}:${r.id}`,
    source: NAME,
    title: String(r.car_model || [r.make, r.model].filter(Boolean).join(' ')).trim(),
    url: r.link,
    image: typeof r.image === 'string' && r.image.startsWith('http') ? r.image : null,
    price: num(r.price),
    depreciation: num(r.depreciation),
    regDate: toIsoDate(r.registration_date || r.first_registration_date || '') || null,
    coeYearsLeft: coeYears(r.coeLeft),
    mileage: num(r.mileage),
    owners: num(String(r.owners || '').match(/\d+/)?.[0]),
    engineCc: num(String(r.engine_capacity || '').replace(/[^\d.]/g, '')),
    transmission: r.transmission || null,
    fuelType: r.fuel_type || null,
    vehicleType: r.type || null,
    // The date sgcarmart shows on the card (posted or last updated).
    postedAt: posted ? new Date(posted + 'T00:00:00+08:00').toISOString() : null,
  });
}

function parse(html, pageUrl) {
  const streamed = fromDataStream(html);
  if (streamed.length) return streamed;
  let results = listingsFromPage(html, NAME, pageUrl).map((l) => {
    const id = l.id.split(':')[1];
    if (!l.url && /^\d+$/.test(id)) l.url = `${BASE}/used_cars/info.php?ID=${id}`;
    return l;
  });
  if (!results.length) results = fromListingHtml(html, pageUrl);
  return results;
}

// Since its 2026 redesign, sgcarmart's results page draws the cars with JavaScript: a plain download has
// none. So the page is first read as-is (cheap; works if they ever render on the server again), and if
// no cars are in it, read again with the search helper running its JavaScript.
async function search(q, opts) {
  const [current, legacy] = SEARCH_URLS(q, opts);
  try {
    // The cars are in the page's data stream, so a plain download is enough (cheap, fast).
    const html = await fetchText(current);
    const found = parse(html, current);
    // Cars found, or the page's data stream is there and simply has none (a search with no results).
    if (found.length || html.includes('self.__next_f.push')) return found.length ? withMorePages(found, current) : found;
    // Only if the page has no cars at all: a search with no results, or sgcarmart changed again.
    // Retrying with JavaScript run costs more credits, so do it only when a helper can.
    if (canRender()) return parse(await fetchText(current, { render: true }), current);
    return found;
  } catch (e) {
    // Only the "page not found" case is worth the old address; anything else (blocked, slow) would just repeat.
    if (e.status !== 404) throw e;
    return parse(await fetchText(legacy), legacy);
  }
}

// Fallback for server-rendered listing pages: read each car link and the text after it.
function fromListingHtml(html, pageUrl) {
  const fresh = listingsFromLinks(html, NAME, pageUrl, NEW_LINK);
  return fresh.length ? fresh : listingsFromLinks(html, NAME, pageUrl, OLD_LINK);
}

// The first page says how many pages there are; fetch the rest (two at a time) up to MAX_PAGES.
async function withMorePages(first, firstUrl) {
  const last = Math.min(first.lastPage || 1, MAX_PAGES);
  const pages = [];
  for (let n = 2; n <= last; n++) {
    const u = new URL(firstUrl);
    u.searchParams.set('page', String(n));
    pages.push(u.toString());
  }
  const all = [...first];
  const seen = new Set(first.map((l) => l.id));
  for (let i = 0; i < pages.length; i += 2) {
    const got = await Promise.allSettled(pages.slice(i, i + 2).map(async (u) => parse(await fetchText(u), u)));
    for (const g of got) {
      if (g.status !== 'fulfilled') continue; // one missing page shouldn't lose the rest
      for (const l of g.value) if (!seen.has(l.id)) (seen.add(l.id), all.push(l));
    }
  }
  all.total = first.total;
  all.shown = all.length;
  return all;
}

async function fetchListing(url) {
  const html = await fetchText(url);
  return listingFromDetailPage(html, NAME, url);
}

module.exports = { name: NAME, label: 'sgcarmart', search, fetchListing, matchesUrl, _fromListingHtml: fromListingHtml, _fromDataStream: fromDataStream, _urls: SEARCH_URLS };
