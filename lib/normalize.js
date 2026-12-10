// One common shape for a car listing, whichever site it came from,
// plus Singapore-specific maths (COE left, annual depreciation).

const { deepGet, pickKey, stripTags, TITLE_KEYS, PRICE_KEYS } = require('./extract');
const CarCosts = require('../public/costs');

/**
 * @typedef {Object} Listing
 * @property {string} id          source:id, unique across sources
 * @property {'sgcarmart'|'carousell'|'manual'} source
 * @property {string} title
 * @property {string} url
 * @property {string|null} image
 * @property {number|null} price          SGD
 * @property {number|null} depreciation   SGD per year (site-stated or computed)
 * @property {boolean} depreciationComputed
 * @property {string|null} regDate        YYYY-MM-DD
 * @property {number|null} coeYearsLeft
 * @property {number|null} mileage        km
 * @property {number|null} owners
 * @property {number|null} engineCc
 * @property {string|null} transmission
 * @property {number|null} parf           SGD, if known
 * @property {string|null} seller
 */

function toNumber(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/,/g, '');
  const m = s.match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  let n = parseFloat(m[0]);
  if (/\d\s*k\b/i.test(s)) n *= 1000; // "45k km"
  return n;
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function toIsoDate(v) {
  if (!v) return null;
  if (typeof v === 'number') {
    const d = new Date(v > 1e12 ? v : v * 1000);
    return isNaN(d) ? null : d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  // 12-Mar-2019 / 12 Mar 2019
  let m = s.match(/(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-](\d{4})/);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
    return new Date(Date.UTC(+m[3], MONTHS[m[2].toLowerCase()], +m[1])).toISOString().slice(0, 10);
  }
  // 12/03/2019 (SG day-first)
  m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])).toISOString().slice(0, 10);
  // ISO
  m = s.match(/\d{4}-\d{2}-\d{2}/);
  if (m) return m[0];
  return null;
}

// "5yrs 2mths 3days COE left" -> 5.17
function parseCoeLeft(s) {
  if (!s) return null;
  const str = String(s);
  const y = +(str.match(/(\d+)\s*y/i) || [])[1] || 0;
  const mo = +(str.match(/(\d+)\s*m(?:th|o)/i) || [])[1] || 0;
  const d = +(str.match(/(\d+)\s*d/i) || [])[1] || 0;
  if (!y && !mo && !d) return null;
  return round(y + mo / 12 + d / 365, 2);
}

// Without a stated COE expiry, assume the original 10-year COE from reg date.
function coeLeftFromReg(regDate, now = new Date()) {
  if (!regDate) return null;
  const reg = new Date(regDate);
  const expiry = new Date(reg);
  expiry.setUTCFullYear(expiry.getUTCFullYear() + 10);
  const years = (expiry - now) / (365.25 * 24 * 3600 * 1000);
  return years > 0 ? round(years, 2) : 0;
}

// Annual depreciation = (price - PARF) / years of COE remaining.
function computeDepreciation(price, coeYearsLeft, parf = 0) {
  if (!price || !coeYearsLeft || coeYearsLeft <= 0) return null;
  return Math.round((price - (parf || 0)) / coeYearsLeft);
}

// "23/09/2030" -> years from now until then
function yearsUntil(d) {
  const iso = toIsoDate(d);
  if (!iso) return null;
  const y = (new Date(iso) - Date.now()) / (365.25 * 24 * 3600 * 1000);
  return y > 0 ? round(y, 2) : 0;
}

function round(n, dp) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

// Pull "Label value" pairs out of page text, e.g. sgcarmart's spec table.
function fromLabelledText(text) {
  const t = stripTags(text);
  const grab = (re) => (t.match(re) || [])[1];
  return {
    price: toNumber(grab(/Price\s*\$?\s*([\d,]+)/i) || grab(/\$\s?([\d,]{4,})\s+(?:\d+\s+)?Instl/i)),
    depreciation: toNumber(grab(/Depreciation\s*\$?\s*([\d,]+)\s*\/\s*yr/i) || grab(/\$\s?([\d,]+)\s*\/\s*yr\s*depre/i)),
    regDate: toIsoDate(grab(/Reg(?:istration)?\s*Date\s*([0-9]{1,2}[\s-][A-Za-z]{3}[\s-][0-9]{4}|[0-9]{1,2}\/[0-9]{1,2}\/[0-9]{4})/i)),
    coeYearsLeft: parseCoeLeft(grab(/\(([^)]*COE left)\)/i)) ?? yearsUntil(grab(/COE\s*Expiry\s*Date\s*([0-9]{1,2}\/[0-9]{1,2}\/[0-9]{4})/i)),
    mileage: toNumber(grab(/Mileage\s*([\d,]+)\s*km/i)),
    owners: toNumber(grab(/(?:No\.?\s*of\s*Owners|Ownership)\s*(\d+)/i)),
    engineCc: toNumber(grab(/Engine\s*Cap(?:acity)?\s*([\d,]+)\s*cc/i)),
    transmission: grab(/Transmission\s*(Auto|Manual)/i) || null,
    parf: toNumber(grab(/PARF\s*(?:Rebate)?\s*\$?\s*([\d,]+)/i)),
    omv: toNumber(grab(/\bOMV\s*\$?\s*([\d,]+)/i)),
    arf: toNumber(grab(/\bARF\s*\$?\s*([\d,]+)/i)),
    coePaid: toNumber(grab(/\bCOE\s*(?:Price|Paid)?\s*\$\s*([\d,]+)/i)),
    roadTaxStated: toNumber(grab(/Road\s*Tax(?:\s*Payable)?\s*\$?\s*([\d,]+)\s*\/\s*yr/i)),
    powerKw: toNumber(grab(/Power\s*([\d.]+)\s*kW/i)),
    powerBhp: toNumber(grab(/([\d.]+)\s*bhp/i)),
    torqueNm: toNumber(grab(/Torque\s*([\d,.]+)\s*Nm/i)),
    accel: toNumber(grab(/(?:0-100|Acceleration)[^\d]{0,20}([\d.]+)\s*s/i)),
    topSpeed: toNumber(grab(/Top\s*Speed\s*([\d,]+)\s*km/i)),
    fuelEconomy: toNumber(grab(/Fuel\s*(?:Economy|Consumption)\s*([\d.]+)\s*km\s*\/\s*L/i)),
    kmPerKwh: toNumber(grab(/([\d.]+)\s*km\s*\/\s*kWh/i)),
    curbWeight: toNumber(grab(/(?:Curb|Kerb)\s*Weight\s*([\d,]+)\s*kg/i)),
    seats: toNumber(grab(/(?:Seating\s*Capacity|Seats)\s*(\d{1,2})\b/i)),
    manufactured: toNumber(grab(/Manufactured\s*(\d{4})/i)),
    vehicleType: grab(/Type\s*of\s*(?:Veh(?:icle)?)\s*([A-Za-z /-]{3,30}?)(?=\s{1,}[A-Z][a-z]|\s*$|\s*\|)/) || null,
    fuelType: grab(/Fuel\s*Type\s*(Petrol-Electric|Diesel-Electric|Petrol|Diesel|Electric|Hybrid)/i) || null,
    category: grab(/COE\s*Cat(?:egory)?\.?\s*(Cat\s*[A-E]|[A-E])\b/i) || null,
  };
}

// Turn an arbitrary listing-shaped JSON object into a Listing.
function fromJsonObject(o, source, baseUrl) {
  const title = String(pickKey(o, TITLE_KEYS) || '').trim();
  let price = pickKey(o, PRICE_KEYS);
  if (price === undefined && o.offers) price = o.offers.price ?? o.offers.lowPrice;
  if (price && typeof price === 'object') price = price.amount ?? price.value ?? price.formatted;

  const idRaw = o.id ?? o.listing_id ?? o.listingId ?? o.ID ?? o.sku ?? o.productID;
  let url = o.url ?? o.link ?? o.listing_url ?? o.permalink ?? o.href;
  if (url && baseUrl && !/^https?:/i.test(url)) url = new URL(url, baseUrl).toString();

  let image = o.image ?? o.photo ?? o.thumbnail ?? o.thumbnailURL ?? o.primary_photo_url ?? o.photoUrls;
  if (Array.isArray(image)) image = image[0];
  if (image && typeof image === 'object') image = image.url ?? image.thumbnail_url ?? image.src;

  const regDate = toIsoDate(deepGet(o, /^(reg(istration)?_?date|regDate|registered)/i));
  const coeYearsLeft =
    parseCoeLeft(deepGet(o, /coe.*left|remaining.*coe/i)) ?? coeLeftFromReg(regDate);

  const tr = deepGet(o, /transmission/i);
  return finalize({
    id: `${source}:${idRaw ?? hash(title + price)}`,
    source,
    title: stripTags(title),
    url: url || '',
    image: typeof image === 'string' ? image : null,
    price: toNumber(price),
    depreciation: toNumber(deepGet(o, /^depreciation|dep_?value/i)),
    regDate,
    coeYearsLeft,
    mileage: toNumber(deepGet(o, /mileage|odometer|km/i)),
    owners: toNumber(deepGet(o, /owners/i)),
    engineCc: toNumber(deepGet(o, /engine.*(cap|cc)|capacity/i)),
    transmission: tr != null ? String(tr) : null,
    parf: toNumber(deepGet(o, /parf/i)),
    omv: toNumber(deepGet(o, /^omv$/i)),
    arf: toNumber(deepGet(o, /^arf$/i)),
    roadTaxStated: toNumber(deepGet(o, /road_?tax/i)),
    powerKw: toNumber(deepGet(o, /power.*kw|^power$/i)),
    fuelEconomy: toNumber(deepGet(o, /fuel_?(economy|consumption)/i)),
    fuelType: stringOrNull(deepGet(o, /fuel_?type|fuelType/i)),
    vehicleType: stringOrNull(deepGet(o, /vehicle_?type|body_?type|bodyType/i)),
    manufactured: toNumber(deepGet(o, /manufactur|model_?year|vehicleModelDate/i)),
    seats: toNumber(deepGet(o, /seat/i)),
    seller: stringOrNull(o.seller?.username ?? o.seller?.name ?? o.dealer_name ?? o.seller),
  });
}

function stringOrNull(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

// "COE till 11/2028", "COE until Nov 2028", "COE exp 2029", "renewed COE till 03/30" -> years left.
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function coeFromText(text, now = Date.now()) {
  const m = String(text || '').match(/\bcoe\b[^.\n]{0,25}?\b(?:till|until|to|exp(?:iry|ires?|iring)?|ends?|valid(?: till)?)\s*:?\s*(?:(\d{1,2})[\/.-]|([a-z]{3})[a-z]*\.?\s+)?((?:19|20)\d{2}|\d{2})\b/i);
  if (!m) return null;
  let year = Number(m[3]);
  if (year < 100) year += 2000;
  const month = m[1] ? Number(m[1]) : m[2] ? MON[m[2].toLowerCase()] : 12;
  if (!month || month > 12 || year < 2000 || year > 2045) return null;
  const end = Date.UTC(year, month, 0); // last day of that month
  const years = (end - now) / (365.25 * 864e5);
  return years > -1 ? Math.max(0, round(years, 2)) : null;
}

function finalize(l) {
  const out = {
    image: null, price: null, depreciation: null, regDate: null, coeYearsLeft: null, postedAt: null,
    mileage: null, owners: null, engineCc: null, transmission: null, parf: null, seller: null,
    ...SPEC_DEFAULTS,
    ...l,
  };
  if (out.coeYearsLeft == null) out.coeYearsLeft = coeFromText(`${out.title || ''} ${out.description || ''}`);
  if (out.coeYearsLeft == null) {
    // No stated COE: assume the original 10-year COE from the registration date. Past 10 years the
    // COE must have been renewed (5 or 10 more years), so its end is unknown rather than "0 left".
    const fromReg = coeLeftFromReg(out.regDate);
    out.coeYearsLeft = fromReg === 0 ? null : fromReg;
    if (fromReg != null) out.coeAssumed = true;
  }
  if (out.engineCc == null && !/electric/i.test(out.fuelType || '')) {
    const cc = ccFromTitle(out.title);
    if (cc) {
      out.engineCc = cc;
      out.engineCcEstimated = true;
    }
  }
  out.parfComputed = false;
  if (out.parf == null && out.arf != null) {
    out.parf = CarCosts.parfAtCoeEnd(out);
    out.parfComputed = out.parf != null;
  }
  if (out.fuelType) out.fuelType = normFuel(out.fuelType);
  if (out.vehicleType) out.vehicleType = String(out.vehicleType).trim();
  const wasComputed = l.depreciationComputed === true;
  out.depreciationComputed = false;
  if (out.depreciation == null || wasComputed) {
    out.depreciation = computeDepreciation(out.price, out.coeYearsLeft, out.parf);
    out.depreciationComputed = out.depreciation != null;
  }
  return out;
}

const SPEC_DEFAULTS = {
  omv: null, arf: null, coePaid: null, roadTaxStated: null, insurance: null,
  powerKw: null, powerBhp: null, torqueNm: null, accel: null, topSpeed: null,
  fuelEconomy: null, kmPerKwh: null, curbWeight: null, seats: null, manufactured: null,
  vehicleType: null, fuelType: null, category: null,
};

// "Honda Vezel 1.5A X" -> 1500. Model names put the engine size in litres.
function ccFromTitle(title) {
  const m = String(title || '').match(/(?:^|\s)([0-6]\.\d)\s*(?:[A-Z]{0,4}\b|$)/);
  if (!m) return null;
  const litres = parseFloat(m[1]);
  return litres >= 0.6 && litres <= 6.5 ? Math.round(litres * 1000) : null;
}

function normFuel(f) {
  const s = String(f).toLowerCase();
  if (/petrol.?electric|hybrid/.test(s)) return 'Hybrid';
  if (/diesel.?electric/.test(s)) return 'Diesel hybrid';
  if (/electric|ev\b/.test(s)) return 'Electric';
  if (/diesel/.test(s)) return 'Diesel';
  if (/petrol|gasoline/.test(s)) return 'Petrol';
  return String(f);
}

function hash(s) {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h).toString(36);
}

// ---------- when a listing was posted ----------
// Sites give this as a timestamp field in their data, a date ("Posted on 05-Dec-2026"),
// or relative text ("3 days ago"). Returns an ISO time, or null.
const POSTED_KEY = /^(time_?created|created_?(at|on|time|date)?|date_?created|posted_?(at|on|date|time)?|date_?posted|listed_?(at|on|date)?|date_?listed|publish(ed)?_?(at|on|date|time)?|bump(ed)?_?(at|time)?|start_?date)$/i;

function toTime(v, now = Date.now()) {
  if (v == null || v === '') return null;
  if (typeof v === 'object') v = v.seconds ?? v.value ?? v.time ?? null;
  let t = null;
  if (typeof v === 'number' || /^\d{9,13}$/.test(String(v))) {
    const n = Number(v);
    t = n < 1e12 ? n * 1000 : n; // seconds or milliseconds
  } else if (typeof v === 'string') {
    const iso = toIsoDate(v);
    t = Date.parse(/^\d{4}-\d\d-\d\dT/.test(v) ? v : iso || v);
  }
  // Sanity: within the last 5 years and not in the future.
  if (!Number.isFinite(t) || t > now + 36e5 || t < now - 5 * 365 * 864e5) return null;
  return new Date(t).toISOString();
}

function postedFromObject(obj, now = Date.now()) {
  if (!obj || typeof obj !== 'object') return null;
  for (const [k, v] of Object.entries(obj)) if (POSTED_KEY.test(k)) {
    const t = toTime(v, now);
    if (t) return t;
  }
  return null;
}

const UNIT = { minute: 6e4, min: 6e4, hour: 36e5, hr: 36e5, day: 864e5, week: 6048e5, month: 2592e6, year: 31536e6 };
function postedFromText(text, now = Date.now()) {
  const s = String(text || '');
  const on = s.match(/\b(?:posted|listed|published)\s*(?:on|:)?\s*(\d{1,2}[\s/-][A-Za-z0-9]{2,9}[\s/-]\d{2,4})/i);
  if (on) {
    const t = toTime(toIsoDate(on[1]), now);
    if (t) return t;
  }
  if (/\b(just now|moments? ago)\b/i.test(s)) return new Date(now).toISOString();
  if (/\b(?:posted|listed)?\s*yesterday\b/i.test(s) && /\b(posted|listed|ago|yesterday)\b/i.test(s)) {
    const y = s.match(/\byesterday\b/i);
    if (y) return new Date(now - 864e5).toISOString();
  }
  // "3 days ago", but not "joined 3 years ago" / "active 2 hours ago" (that's about the seller).
  const relRe = /\b(an?|\d+)\s*(minute|min|hour|hr|day|week|month|year)s?\s+ago\b/gi;
  let rel = null;
  for (let m; (m = relRe.exec(s)); ) {
    if (/(joined|member|active|seen|replies|responds?|since)\W*(\w+\W*){0,2}$/i.test(s.slice(Math.max(0, m.index - 30), m.index))) continue;
    rel = m;
    break;
  }
  if (rel) {
    const n = /^an?$/i.test(rel[1]) ? 1 : Number(rel[1]);
    return new Date(now - n * UNIT[rel[2].toLowerCase()]).toISOString();
  }
  return null;
}

module.exports = {
  coeFromText,
  postedFromObject,
  postedFromText,
  toNumber,
  toIsoDate,
  parseCoeLeft,
  coeLeftFromReg,
  computeDepreciation,
  fromLabelledText,
  fromJsonObject,
  finalize,
  ccFromTitle,
  hash,
  SPEC_DEFAULTS,
};
