// Polite HTTP fetcher: browser-like headers, timeout, small in-memory cache,
// and a minimum gap between requests to the same host.
//
// Search helper (optional): sgcarmart and Carousell often block cloud servers.
// Set ONE of these and blocked requests are retried through a scraping service
// that uses home-style internet connections:
//   SCRAPERAPI_KEY    scraperapi.com
//   SCRAPINGBEE_KEY   scrapingbee.com
//   ZENROWS_KEY       zenrows.com
//   FETCH_VIA         any other service: a URL with {url} where the page address goes
// FETCH_HELPER=always sends every request through the helper (default: only when blocked).
// FETCH_HELPER_PARAMS adds extra options to the helper URL, e.g. "premium_proxy=true".

const fs = require('fs');
const path = require('path');

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const HELPER_CACHE_TTL_MS = 30 * 60 * 1000; // pages fetched through the helper are slow and cost credits: keep them longer
const STICKY_MS = 6 * 60 * 60 * 1000;
const STALE_MS = 6 * 60 * 60 * 1000; // if a fresh read fails, a copy up to 6 hours old is used instead // once a site blocks us, go straight to the helper for 6 hours
const MIN_GAP_MS = 1500; // per host
const TIMEOUT_MS = 15000;
const HELPER_TIMEOUT_MS = 70000; // helpers retry and rotate connections, so they're slower

const cache = new Map(); // url -> { at, body, ttl }
const blockedUntil = new Map(); // host -> time to try direct again
const lastHit = new Map(); // host -> timestamp

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-SG,en;q=0.9',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enc = encodeURIComponent;

// ---------- search helper ----------
const SERVICES = {
  // render: run the page's JavaScript in a real browser first (needed for pages that draw their listings with
  // JavaScript, like sgcarmart's results since its 2026 redesign). Costs more credits per page.
  scraperapi: { label: 'ScraperAPI', env: 'SCRAPERAPI_KEY', url: (k, u, render) => `https://api.scraperapi.com/?api_key=${enc(k)}&url=${enc(u)}${render ? '&render=true' : ''}` },
  scrapingbee: { label: 'ScrapingBee', env: 'SCRAPINGBEE_KEY', url: (k, u, render) => `https://app.scrapingbee.com/api/v1/?api_key=${enc(k)}&url=${enc(u)}&render_js=${render ? 'true&wait=2000' : 'false'}` },
  zenrows: { label: 'ZenRows', env: 'ZENROWS_KEY', url: (k, u, render) => `https://api.zenrows.com/v1/?apikey=${enc(k)}&url=${enc(u)}${render ? '&js_render=true&wait=2000' : ''}` },
};

function helperFromEnv(env = process.env) {
  const extra = env.FETCH_HELPER_PARAMS ? '&' + String(env.FETCH_HELPER_PARAMS).replace(/^[?&]/, '') : '';
  const mode = env.FETCH_HELPER === 'always' ? 'always' : 'fallback';
  for (const [id, s] of Object.entries(SERVICES)) {
    if (env[s.env]) return { id, label: s.label, mode, canRender: true, url: (u, render) => s.url(env[s.env], u, render) + extra };
  }
  if (env.FETCH_VIA && env.FETCH_VIA.includes('{url}')) {
    const renderExtra = env.FETCH_VIA_RENDER ? '&' + String(env.FETCH_VIA_RENDER).replace(/^[?&]/, '') : '';
    return { id: 'custom', label: new URL(env.FETCH_VIA.replace('{url}', '')).hostname, mode, canRender: !!renderExtra, url: (u, render) => env.FETCH_VIA.replace('{url}', enc(u)) + extra + (render ? renderExtra : '') };
  }
  return null;
}

let helper = helperFromEnv();

// Usage this month, so the admin can keep an eye on credits.
const usage = { month: new Date().toISOString().slice(0, 7), direct: 0, helper: 0, blocked: 0, helperFailed: 0, last: null };
let usageFile = null;
function trackUsageIn(dir) {
  usageFile = path.join(dir, 'fetch-usage.json');
  try {
    const saved = JSON.parse(fs.readFileSync(usageFile, 'utf8'));
    if (saved.month === usage.month) Object.assign(usage, saved);
  } catch {}
}
function count(key, note) {
  const month = new Date().toISOString().slice(0, 7);
  if (usage.month !== month) Object.assign(usage, { month, direct: 0, helper: 0, blocked: 0, helperFailed: 0 });
  usage[key] = (usage[key] || 0) + 1;
  if (note) usage.last = { ...note, at: Date.now() };
  if (usageFile) fs.promises.writeFile(usageFile, JSON.stringify(usage)).catch(() => {});
}

function helperStatus() {
  const now = Date.now();
  const sticky = [...blockedUntil].filter(([, t]) => t > now).map(([h]) => h);
  return { helper: helper ? { service: helper.label, mode: helper.mode, goingStraightTo: sticky } : null, usage: { ...usage } };
}

// A page that came back but is really a "you're a robot" wall.
const WALL = /cf-chl|challenge-platform|just a moment\.\.\.|attention required|verify you are (a )?human|are you a robot|captcha|access denied|request blocked|unusual traffic|perimeterx|px-captcha|datadome/i;
function looksBlocked(status, body = '') {
  if (status === 403 || status === 429 || status === 503) return true;
  if (status === 200 && body.length < 60000 && WALL.test(body.slice(0, 60000)) && !/<a [^>]*href=[^>]*(info|\/p\/)/i.test(body)) return true;
  return false;
}

async function timedFetch(url, ms, headers) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal, redirect: 'follow' });
    return { status: res.status, ok: res.ok, body: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

function httpError(message, status, extra = {}) {
  const err = new Error(message);
  err.status = status;
  Object.assign(err, extra);
  return err;
}

// Scraping services sometimes fail a request (ScraperAPI answers 500 when its attempt at the site didn't
// work; failed requests cost no credits). That's usually luck of the connection it picked, so try again:
// up to HELPER_TRIES times, within HELPER_BUDGET_MS in total.
const HELPER_TRIES = 3;
const HELPER_BUDGET_MS = 100000;
const retryable = (status) => status >= 500 || status === 408 || status === 429;

async function viaHelper(url, host, render = false) {
  const started = Date.now();
  let last = null;
  for (let attempt = 1; attempt <= HELPER_TRIES; attempt++) {
    const left = HELPER_BUDGET_MS - (Date.now() - started);
    if (attempt > 1 && left < 15000) break; // not enough time for another real try
    try {
      return await helperOnce(url, host, render, Math.min(HELPER_TIMEOUT_MS, left));
    } catch (e) {
      last = e;
      if (!e.retry) throw e; // bad key, no credits: trying again won't help
      count('helperRetry', { host, result: `helper attempt ${attempt} failed (${e.status}), ${attempt < HELPER_TRIES ? 'retrying' : 'giving up'}` });
      if (attempt < HELPER_TRIES) await sleep(800 * attempt);
    }
  }
  count('helperFailed', { host, result: `helper failed ${HELPER_TRIES}× (${last?.status})` });
  throw last;
}

async function helperOnce(url, host, render, timeoutMs) {
  let r;
  try {
    r = await timedFetch(helper.url(url, render), timeoutMs, { Accept: HEADERS.Accept });
  } catch (e) {
    throw httpError(`The search helper (${helper.label}) took too long.`, 504, { helper: true, retry: true });
  }
  if (r.status === 401 || r.status === 403 && /key|auth|credit|plan|quota/i.test(r.body.slice(0, 500))) {
    count('helperFailed', { host, result: `helper refused (${r.status})` }, true);
    throw httpError(`The search helper (${helper.label}) refused the request. Check the API key and remaining credits.`, 402, { helper: true });
  }
  if (r.status === 402 || r.status === 429 && /credit|limit|quota|plan/i.test(r.body.slice(0, 500))) {
    count('helperFailed', { host, result: 'helper out of credits' }, true);
    throw httpError(`The search helper (${helper.label}) is out of credits for this month.`, 402, { helper: true });
  }
  if (!r.ok || looksBlocked(r.status, r.body)) {
    const status = r.status === 200 ? 403 : r.status;
    // A robot-check page or 5xx may clear on the next attempt (a different connection); a 404 won't.
    throw httpError(`${host} couldn’t be reached through ${helper.label} (it answered ${r.status}). Try again in a minute.`, status, { helper: true, retry: retryable(status) || status === 403 });
  }
  count('helper', { host, result: render ? 'ok via helper (with JavaScript)' : 'ok via helper' });
  return r.body;
}

// render: true asks the helper to run the page's JavaScript first (see SERVICES). Without a helper that can,
// it fails with needsHelper, because a plain download of such a page has no listings in it.
async function fetchText(url, { render = false } = {}) {
  const cacheKey = render ? 'render:' + url : url;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.body;
  try {
    return await fetchFresh(url, render, cacheKey);
  } catch (e) {
    // The site or helper failed, but we read this page in the last few hours: better to show that
    // than nothing. (Search results then may be up to STALE_MS old.)
    if (hit && Date.now() - hit.at < STALE_MS) {
      count('stale', { host: new URL(url).host, result: `used a copy from ${Math.round((Date.now() - hit.at) / 60000)} min ago (${e.status || e.message})` });
      return hit.body;
    }
    throw e;
  }
}

async function fetchFresh(url, render, cacheKey) {
  const host = new URL(url).host;
  // Skip the direct attempt (and its wait) when we already know this site blocks us.
  const knownBlocked = !render && helper && (helper.mode === 'always' || (blockedUntil.get(host) || 0) > Date.now());
  if (!knownBlocked && !render) {
    const wait = (lastHit.get(host) || 0) + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastHit.set(host, Date.now());
  }

  let body;
  let ttl = CACHE_TTL_MS;
  if (render) {
    if (!helper?.canRender) throw httpError(`${host} draws its listings with JavaScript, so a search helper is needed to read them.`, 424, { needsHelper: true });
    body = await viaHelper(url, host, true);
    ttl = HELPER_CACHE_TTL_MS;
  } else if (knownBlocked) {
    body = await viaHelper(url, host);
    ttl = HELPER_CACHE_TTL_MS;
  } else {
    let r = null;
    try {
      r = await timedFetch(url, TIMEOUT_MS, HEADERS);
    } catch (e) {
      if (!helper) throw e;
    }
    if (r && r.ok && !looksBlocked(r.status, r.body)) {
      count('direct');
      body = r.body;
    } else if (r && !looksBlocked(r.status, r.body)) {
      throw httpError(`${host} responded ${r.status}`, r.status); // e.g. 404: a helper wouldn't fix it
    } else if (helper) {
      if (r) count('blocked', { host, result: `blocked (${r.status}), retried via ${helper.label}` });
      blockedUntil.set(host, Date.now() + STICKY_MS);
      body = await viaHelper(url, host);
      ttl = HELPER_CACHE_TTL_MS;
    } else {
      count('blocked', { host, result: `blocked (${r.status})` });
      throw httpError(`${host} responded ${r.status === 200 ? 403 : r.status}`, r.status === 200 ? 403 : r.status, { blocked: true });
    }
  }
  cache.set(cacheKey, { at: Date.now(), body, ttl });
  if (cache.size > 300) cache.delete(cache.keys().next().value); // keep memory small
  return body;
}

module.exports = {
  fetchText,
  canRender: () => !!helper?.canRender,
  helperStatus,
  trackUsageIn,
  looksBlocked,
  _setHelper: (h) => (helper = h),
  _helperFromEnv: helperFromEnv,
  _clearCache: () => (cache.clear(), lastHit.clear(), blockedUntil.clear()),
};
