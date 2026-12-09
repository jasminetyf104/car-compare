// sgcarmart adapter.
// Checked Dec 2026: sgcarmart's current site searches at
//   /used-cars/listing?q=Honda%20Vezel
// and car pages live at /used-cars/info/<name>-<id>. The old
// /used_cars/listing.php?MOD=… address is kept only as a fallback, since it
// can now answer "not found" (404). Edit SEARCH_URLS if the site changes again.

const { fetchText, canRender } = require('../fetcher');
const { listingsFromPage, listingFromDetailPage, listingsFromLinks } = require('./common');

const BASE = 'https://www.sgcarmart.com';
const NAME = 'sgcarmart';

function SEARCH_URLS(q, { minPrice, maxPrice } = {}) {
  const current = new URL('/used-cars/listing', BASE);
  current.searchParams.set('q', q);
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

function parse(html, pageUrl) {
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
    // With a helper that can run JavaScript, go straight to that: one request instead of two.
    if (canRender()) return parse(await fetchText(current, { render: true }), current);
    const found = parse(await fetchText(current), current);
    if (found.length) return found;
    return parse(await fetchText(current, { render: true }), current); // explains that a helper is needed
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

async function fetchListing(url) {
  const html = await fetchText(url);
  return listingFromDetailPage(html, NAME, url);
}

module.exports = { name: NAME, label: 'sgcarmart', search, fetchListing, matchesUrl, _fromListingHtml: fromListingHtml, _urls: SEARCH_URLS };
