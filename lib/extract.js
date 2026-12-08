// Generic, site-agnostic helpers for pulling listing data out of HTML.
// Both sgcarmart and Carousell render pages from embedded JSON, so the most
// durable approach is: find every JSON blob in the page, then walk it looking
// for objects that look like listings. CSS selectors break on every redesign;
// this degrades more gracefully.

function decodeEntities(s) {
  return String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function stripTags(s) {
  return decodeEntities(String(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// Read a balanced {...} or [...] starting at index i.
function readBalanced(src, i) {
  const open = src[i];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return src.slice(i, j + 1);
  }
  return null;
}

// Every JSON payload we can find: <script type="application/json">,
// __NEXT_DATA__, ld+json, and `window.X = {...}` assignments.
function extractJsonBlobs(html) {
  const blobs = [];
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptRe.exec(html))) {
    const attrs = m[1];
    const body = m[2].trim();
    if (!body) continue;
    if (/type=["']application\/(ld\+)?json["']/i.test(attrs)) {
      const v = safeParse(body);
      if (v !== undefined) blobs.push(v);
      continue;
    }
    // window.__INITIAL_STATE__ = {...}; / window.initialState = {...}
    const assignRe = /(?:window\.[\w$]+|var\s+[\w$]+)\s*=\s*([{[])/g;
    let a;
    while ((a = assignRe.exec(body))) {
      const start = a.index + a[0].length - 1;
      const raw = readBalanced(body, start);
      if (!raw) continue;
      const v = safeParse(raw);
      if (v !== undefined) blobs.push(v);
      assignRe.lastIndex = start + raw.length;
    }
    // JSON.parse("...") wrapped state
    const parseRe = /JSON\.parse\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g;
    while ((a = parseRe.exec(body))) {
      const inner = safeParse(`"${a[1]}"`);
      const v = inner && safeParse(inner);
      if (v !== undefined) blobs.push(v);
    }
  }
  return blobs;
}

const TITLE_KEYS = ['title', 'name', 'car_model', 'model_name', 'listing_title', 'carName'];
const PRICE_KEYS = ['price', 'price_formatted', 'priceFormatted', 'asking_price', 'selling_price', 'amount'];

function pickKey(obj, keys) {
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
  return undefined;
}

function looksLikeListing(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  const title = pickKey(o, TITLE_KEYS);
  const price = pickKey(o, PRICE_KEYS) ?? (o.offers && (o.offers.price ?? o.offers.lowPrice));
  return typeof title === 'string' && title.length > 2 && price !== undefined;
}

// Depth-first walk collecting listing-shaped objects (not descending into them).
function findListings(root, limit = 200) {
  const out = [];
  const seen = new Set();
  const stack = [root];
  while (stack.length && out.length < limit) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (looksLikeListing(node)) {
      out.push(node);
      continue;
    }
    const vals = Array.isArray(node) ? node : Object.values(node);
    for (let i = vals.length - 1; i >= 0; i--) stack.push(vals[i]);
  }
  return out;
}

// Search every string-ish field of an object (shallow + one level deep) for a key
// matching the regex. Used to pull mileage / reg date / COE etc. from unknown shapes.
function deepGet(obj, re, depth = 3) {
  if (!obj || typeof obj !== 'object' || depth < 0) return undefined;
  for (const [k, v] of Object.entries(obj)) {
    if (re.test(k) && (typeof v === 'string' || typeof v === 'number')) return v;
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object') {
      const r = deepGet(v, re, depth - 1);
      if (r !== undefined) return r;
    }
  }
  return undefined;
}

function metaTags(html) {
  const out = {};
  const re = /<meta\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const key = (tag.match(/(?:property|name)=["']([^"']+)["']/i) || [])[1];
    const val = (tag.match(/content=["']([^"']*)["']/i) || [])[1];
    if (key && val !== undefined) out[key.toLowerCase()] = decodeEntities(val);
  }
  return out;
}

module.exports = {
  decodeEntities,
  stripTags,
  extractJsonBlobs,
  findListings,
  deepGet,
  metaTags,
  pickKey,
  TITLE_KEYS,
  PRICE_KEYS,
};
