// Carousell (Singapore) adapter.
// Carousell renders search results from an embedded state blob; the generic
// JSON walker in common.js picks listing cards out of it.

const { fetchText } = require('../fetcher');
const { listingsFromPage, listingFromDetailPage } = require('./common');

const BASE = 'https://www.carousell.sg';
const SEARCH_URL = (q, { minPrice, maxPrice } = {}) => {
  const u = new URL(`/search/${encodeURIComponent(q)}`, BASE);
  u.searchParams.set('addRecent', 'false');
  u.searchParams.set('canChangeKeyword', 'false');
  u.searchParams.set('includeSuggestions', 'false');
  if (minPrice) u.searchParams.set('price_start', String(minPrice));
  if (maxPrice) u.searchParams.set('price_end', String(maxPrice));
  return u.toString();
};

const NAME = 'carousell';

function matchesUrl(url) {
  return /(^|\.)carousell\.(sg|com)$/i.test(new URL(url).hostname);
}

async function search(q, opts) {
  const url = SEARCH_URL(q, opts);
  const html = await fetchText(url);
  return listingsFromPage(html, NAME, url).map((l) => {
    // Card ids come without a URL on some layouts; rebuild the product link.
    if (!l.url || !/\/p\//.test(l.url)) {
      const id = l.id.split(':')[1];
      if (/^\d+$/.test(id)) l.url = `${BASE}/p/${id}/`;
    }
    return l;
  });
}

async function fetchListing(url) {
  const html = await fetchText(url);
  return listingFromDetailPage(html, NAME, url);
}

module.exports = { name: NAME, label: 'Carousell', search, fetchListing, matchesUrl };
