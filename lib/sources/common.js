// Shared listing-extraction pipeline used by every source adapter.

const { extractJsonBlobs, findListings, metaTags, stripTags } = require('../extract');
const { fromJsonObject, fromLabelledText, finalize, toNumber, toIsoDate, parseCoeLeft, postedFromObject, postedFromText } = require('../normalize');

// All string values inside an object, joined: lets us regex for "45,000 km",
// "Reg Date ..." etc. when the site puts specs in free-text card lines.
function allText(o, depth = 4) {
  if (o == null || depth < 0) return '';
  if (typeof o === 'string') return o;
  if (typeof o === 'number') return '';
  if (Array.isArray(o)) return o.map((v) => allText(v, depth - 1)).join(' | ');
  if (typeof o === 'object') return Object.values(o).map((v) => allText(v, depth - 1)).join(' | ');
  return '';
}

// Fill nulls in `a` from `b`.
function fillFrom(a, b) {
  // An engine size guessed from the model name gives way to one the page states.
  if (a.engineCcEstimated && b.engineCc != null) {
    a.engineCc = b.engineCc;
    a.engineCcEstimated = false;
  }
  for (const [k, v] of Object.entries(b)) if ((a[k] == null || a[k] === '') && v != null) a[k] = v;
  return a;
}

function looseSpecs(text) {
  const specs = fromLabelledText(text);
  if (specs.mileage == null) specs.mileage = toNumber((text.match(/([\d,.]+\s*k?)\s*km\b/i) || [])[1]);
  if (specs.coeYearsLeft == null) specs.coeYearsLeft = parseCoeLeft((text.match(/([^|()]*COE[^|()]*left)/i) || [])[1]);
  if (specs.regDate == null) specs.regDate = toIsoDate((text.match(/Reg[^|]*?(\d{1,2}[\s-/][A-Za-z0-9]{2,3}[\s-/]\d{4})/i) || [])[1]);
  return specs;
}

/** Listings from a search-results page. */
function listingsFromPage(html, source, pageUrl, { urlFilter } = {}) {
  const results = [];
  for (const blob of extractJsonBlobs(html)) {
    for (const obj of findListings(blob)) {
      const l = fromJsonObject(obj, source, pageUrl);
      fillFrom(l, looseSpecs(allText(obj)));
      if (!l.postedAt) l.postedAt = postedFromObject(obj) || postedFromObject(obj.listing || obj.listingCard || obj.attributes) || postedFromText(allText(obj));
      if (urlFilter && !urlFilter(l.url)) continue;
      results.push(finalize(l));
    }
  }
  return dedupe(results);
}

/** A single listing page (used for "add by URL"). */
function listingFromDetailPage(html, source, pageUrl) {
  const meta = metaTags(html);
  const blobs = extractJsonBlobs(html);
  // Prefer schema.org Car / Product / Vehicle data when present.
  let best = null;
  for (const blob of blobs) {
    const found = findListings(blob, 20);
    const typed = found.find((o) => /car|vehicle|product/i.test(String(o['@type'] || '')));
    best = best || typed || found[0];
  }
  const l = best
    ? fromJsonObject(best, source, pageUrl)
    : finalize({ id: `${source}:${pageUrl}`, source, title: '', url: pageUrl });
  l.url = pageUrl;
  l.id = `${source}:${pageUrl.replace(/[?#].*$/, '')}`;
  fillFrom(l, {
    title: meta['og:title'] || stripTags((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || ''),
    image: meta['og:image'] || null,
    price: toNumber(meta['product:price:amount']),
  });
  const text = stripTags(html);
  fillFrom(l, looseSpecs(text));
  if (!l.postedAt) l.postedAt = postedFromObject(best) || postedFromText(text);
  return finalize(l);
}

/**
 * Fallback for server-rendered listing pages: find every link matching
 * `linkRe` (first capture group = listing id) and read the spec text after it.
 */
function listingsFromLinks(html, source, pageUrl, linkRe) {
  const out = [];
  const seen = new Set();
  const re = new RegExp(`<a\\b[^>]*href=["']([^"']*${linkRe.source}[^"']*)["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi');
  let m;
  while ((m = re.exec(html))) {
    const [, href, id, inner] = m;
    const title = stripTags(inner);
    if (seen.has(id) || title.length < 3 || !/[a-z]/i.test(title) || /^\$/.test(title)) continue;
    seen.add(id);
    const chunk = html.slice(m.index, m.index + 4000);
    const text = stripTags(chunk);
    const img = (chunk.match(/<img\b[^>]*(?:data-src|src)=["']([^"']+)["']/i) || [])[1] || null;
    const l = { id: `${source}:${id}`, source, title, url: new URL(href, pageUrl).toString(), image: img };
    fillFrom(l, looseSpecs(text));
    // Only this card's text: stop where the next car's link starts.
    const after = m[0].length;
    const next = chunk.slice(after).search(new RegExp(`href=["'][^"']*${linkRe.source}`));
    l.postedAt = postedFromText(stripTags(next >= 0 ? chunk.slice(0, after + next) : chunk));
    if (l.price == null) l.price = Number(((text.match(/\$\s?([\d,]{4,})/) || [])[1] || '').replace(/,/g, '')) || null;
    out.push(finalize(l));
  }
  return out;
}

/** Try several search URLs in turn; return the first that yields listings. */
async function searchFirstWorking(urls, parse, fetchText) {
  let lastErr = null;
  for (const url of urls) {
    try {
      const html = await fetchText(url);
      const list = parse(html, url);
      if (list.length) return list;
    } catch (e) {
      lastErr = e;
      if (e.status === 403 || e.status === 429) throw e; // blocked: don't hammer
    }
  }
  if (lastErr) throw lastErr;
  return [];
}

/** Does a listing title contain every word the user typed? ("merc c200" matches "MERCEDES-BENZ C-CLASS C200") */
function matchesQuery(title, q) {
  const t = String(title || '').toLowerCase();
  const tw = t.split(/[^a-z0-9.]+/).filter(Boolean);
  const flat = t.replace(/[^a-z0-9]/g, '');
  return String(q || '')
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter(Boolean)
    .every((w) => tw.some((x) => x.startsWith(w)) || flat.includes(w.replace(/[^a-z0-9]/g, '')));
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((l) => {
    const key = l.url || l.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = { matchesQuery, listingsFromPage, listingFromDetailPage, listingsFromLinks, searchFirstWorking, looseSpecs, allText, fillFrom, dedupe };
