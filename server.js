// Car Compare: search sgcarmart and Carousell; shortlist cars,
// compare them side by side, and build up a price history over time.
// Zero dependencies: needs only Node 20+.  Run: node server.js

const http = require('http');
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');
const os = require('os');

const { finalize, toNumber, toIsoDate } = require('./lib/normalize');
const NUMERIC_SPECS = ['omv', 'arf', 'coePaid', 'roadTaxStated', 'insurance', 'maintenance', 'powerKw', 'powerBhp', 'torqueNm', 'accel', 'topSpeed', 'fuelEconomy', 'kmPerKwh', 'curbWeight', 'seats', 'manufactured'];
const sources = ['sgcarmart', 'carousell'].map((n) => require(`./lib/sources/${n}`));
const { History, searchKey, DAY } = require('./lib/history');
const market = require('./lib/market');
const { Watchlist, matches: matchesWatch } = require('./lib/watchlist');
const { sendAlert } = require('./lib/notify');
const { Accounts, AccountError, readCookie, sessionCookie } = require('./lib/accounts');
const { helperStatus, trackUsageIn } = require('./lib/fetcher');
const CarCosts = require('./public/costs');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0'; // reachable from your phone on the same Wi-Fi
const PUBLIC_DIR = path.join(__dirname, 'public');
// Where everything is saved. On a server, point DATA_DIR at a persistent volume (e.g. /data).
const DATA_DIR = path.resolve(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data'));
const history = new History(path.join(DATA_DIR, 'history.json'));
const COE_CACHE = path.join(DATA_DIR, 'coe.json');
trackUsageIn(DATA_DIR);
const accounts = new Accounts(path.join(DATA_DIR, 'users.json'), { setupCode: process.env.SETUP_CODE });
const ON_A_HOST = !!(process.env.RAILWAY_ENVIRONMENT || process.env.FLY_APP_NAME || process.env.RENDER);
// Accounts are on when asked for, on a hosting service, or once anyone has an account.
// Without them, everything belongs to one person ('local'), as on your own Mac.
const ACCOUNTS_ON = process.env.ACCOUNTS === 'on' || (process.env.ACCOUNTS !== 'off' && (ON_A_HOST || !accounts.needsSetup));
const PUBLIC_URL = process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : null);
let APP_URL = PUBLIC_URL || `http://localhost:${PORT}`; // replaced with the Wi-Fi address at start-up
// Saved searches marked "daily" rerun automatically while the server is running.
const AUTO_RUN_EVERY_MS = DAY;
const SCHEDULER_TICK_MS = 15 * 60 * 1000;

// ---------- each person's own data ----------
// Compare list, watchlist, alerts and notification settings are per person.
// Price history, saved-search runs, COE and auction data are shared by everyone.
function userDir(uid) {
  return uid === 'local' ? DATA_DIR : path.join(DATA_DIR, 'users', uid.replace(/[^a-z0-9]/gi, ''));
}
function readShortlist(uid = 'local') {
  try {
    return JSON.parse(fs.readFileSync(path.join(userDir(uid), 'shortlist.json'), 'utf8')).map(upToDate);
  } catch {
    return [];
  }
}
// "COE left" was true on the day the car was saved. Count it down to today, and redo what depends on it.
function upToDate(l) {
  const left = CarCosts.coeLeftNow(l.coeYearsLeft, l.coeAsOf || l.addedAt);
  return left === l.coeYearsLeft ? l : cleanListing({ ...l, coeYearsLeft: left });
}
function writeShortlist(list, uid = 'local') {
  const file = path.join(userDir(uid), 'shortlist.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(list, null, 2));
  fs.renameSync(file + '.tmp', file);
}

const watchlists = new Map();
function watchlistFor(uid = 'local') {
  if (!watchlists.has(uid)) watchlists.set(uid, new Watchlist(path.join(userDir(uid), 'watchlist.json')));
  return watchlists.get(uid);
}
function everyone() {
  return ACCOUNTS_ON ? accounts.data.users.map((u) => u.id) : ['local'];
}

// The first account takes over what was saved before accounts were switched on.
function adoptLocalData(uid) {
  for (const f of ['shortlist.json', 'watchlist.json']) {
    const from = path.join(DATA_DIR, f);
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(userDir(uid), { recursive: true });
    fs.copyFileSync(from, path.join(userDir(uid), f)); // the original stays as a backup
  }
  history.moveSaved('local', uid);
}

// ---------- helpers ----------
// Responses are gzipped when the browser accepts it (much faster on mobile data).
function send(res, status, body, type = 'application/json', extraHeaders = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', ...extraHeaders };
  if (buf.length > 1024 && /\bgzip\b/.test(res.req?.headers['accept-encoding'] || '') && /json|text|javascript|svg/.test(type)) {
    res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
    return res.end(zlib.gzipSync(buf));
  }
  res.writeHead(status, headers);
  res.end(buf);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(Object.assign(new Error('That request could not be read.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function serveStatic(req, res, pathname) {
  const file = path.normalize(path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden', 'text/plain');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Not found', 'text/plain');
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    // Fonts never change; the app's own files are re-checked so updates show up at once.
    const cache = /\.(woff2?|png|svg|ico)$/.test(file) ? 'public, max-age=604800' : 'no-cache';
    send(res, 200, buf, type, { 'Cache-Control': cache });
  });
}

// ---------- search (shared by the API and the daily scheduler) ----------
function searchParamsFrom(input) {
  const names = sources.map((s) => s.name);
  const wanted = (Array.isArray(input.sources) ? input.sources : String(input.sources || names.join(',')).split(','))
    .map((x) => x.trim())
    .filter((x) => names.includes(x));
  return {
    q: String(input.q || '').trim(),
    sources: wanted.length ? wanted : names,
    minPrice: toNumber(input.minPrice),
    maxPrice: toNumber(input.maxPrice),
  };
}

// onSite(name, results, error) is called as each site answers, so the page can show results early.
async function runSearch(params, onSite = null) {
  const active = sources.filter((s) => params.sources.includes(s.name));
  const opts = { minPrice: params.minPrice, maxPrice: params.maxPrice };
  const inRange = (l) => (opts.minPrice == null || l.price == null || l.price >= opts.minPrice) && (opts.maxPrice == null || l.price == null || l.price <= opts.maxPrice);
  const settled = await Promise.allSettled(
    active.map((s) =>
      s.search(params.q, opts).then(
        (list) => (onSite?.(s.name, list.filter(inRange).map(withHistory), null), list),
        (e) => {
          onSite?.(s.name, [], siteError(e));
          throw e;
        }
      )
    )
  );
  const results = [];
  const errors = {};
  const ok = [];
  settled.forEach((r, i) => {
    const name = active[i].name;
    if (r.status === 'fulfilled') {
      results.push(...r.value);
      ok.push(name);
    } else {
      errors[name] = siteError(r.reason);
    }
  });
  // Apply the price filter here too, in case a site ignored it.
  const filtered = results.filter(inRange);
  const key = history.recordRun(params, filtered, ok);
  // Any search can turn up a car a watch is waiting for. Alerts go out in the background, so the search isn't held up.
  if (!params.skipWatch)
    (async () => {
      for (const uid of everyone()) await deliver(watchlistFor(uid).evaluate(filtered), watchlistFor(uid));
    })().catch((e) => console.log('[alert] ' + e.message));
  return { key, results: filtered.map(withHistory), errors };
}

// ---------- watchlist ----------
async function deliver(alerts, watchlist) {
  for (const a of alerts) {
    const result = await sendAlert(watchlist.getNotify({ reveal: true }), a, APP_URL);
    a.sent = result;
    const failed = Object.entries(result).filter(([, v]) => v !== 'ok');
    if (failed.length) console.log(`[alert] "${a.title}" not sent via ${failed.map(([k, v]) => `${k} (${v})`).join(', ')}`);
  }
  if (alerts.length) watchlist.save();
}

async function checkWatch(w, watchlist) {
  const allSources = sources.map((s) => s.name);
  const maxPrice = w.maxPrice || (w.maxMonthly ? CarCosts.maxPriceForMonthly(w.maxMonthly, w.loan || CarCosts.DEFAULTS) : null);
  const params = { q: w.q, sources: w.sources?.length ? w.sources : allSources, minPrice: w.minPrice || null, maxPrice, skipWatch: true };
  const out = await runSearch(params);
  const failed = Object.keys(out.errors);
  if (failed.length >= params.sources.length) {
    // No site answered: don't conclude anything (and don't say "nothing matches").
    watchlist.noteFailure(w.id, `No site could be reached (${failed.join(', ')})`);
    return { count: 0, matches: 0, alerts: 0, errors: out.errors };
  }
  watchlist.noteFailure(w.id, null);
  const alerts = watchlist.evaluate(out.results, { watchIds: [w.id], fullCheck: true });
  await deliver(alerts, watchlist);
  return { count: out.results.length, matches: out.results.filter((l) => matchesWatch(w, l)).length, alerts: alerts.length, errors: out.errors };
}

// A plain-language reason a site's search failed.
function siteError(e) {
  const status = e?.status;
  if (e?.helper) return e.message; // the search helper's own explanation (key, credits, still blocked)
  if (e?.needsHelper) return ON_A_HOST ? 'sgcarmart now loads its cars with JavaScript. Your admin needs a search helper for it (see DEPLOY.md).' : 'sgcarmart now loads its cars with JavaScript, which this app can only read through a search helper (see DEPLOY.md, step 8).';
  if (status === 403 || status === 429)
    return ON_A_HOST && !helperStatus().helper
      ? 'The site blocked this server. Your admin can switch on a search helper to fix this (see DEPLOY.md).'
      : 'The site blocked the search. Try again in a few minutes.';
  if (status === 404) return 'The site’s search page wasn’t found, so the site may have changed. Other sites’ results are still shown.';
  if (status >= 500) return 'The site had a problem. Try again in a few minutes.';
  if (e?.name === 'AbortError') return 'The site took too long to answer. Try again.';
  if (/fetch failed|ENOTFOUND|ECONNRESET|EAI_AGAIN/i.test(String(e?.message || e) + String(e?.cause?.code || ''))) return 'Couldn’t reach the site. Check your internet connection.';
  return String(e?.message || e);
}

function withHistory(l) {
  return { ...l, history: history.summary(l.id) };
}

// ---------- API ----------
async function handleSearch(url, res, uid) {
  const params = searchParamsFrom(Object.fromEntries(url.searchParams));
  if (!params.q) return send(res, 400, { error: 'Missing q' });
  if (url.searchParams.get('stream') === '1') {
    // One JSON line per site as it answers, then the full result.
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const line = (o) => res.write(JSON.stringify(o) + '\n');
    line({ type: 'start', sources: params.sources });
    const { key, results, errors } = await runSearch(params, (site, list, error) => line({ type: 'site', site, results: list, error }));
    line({ type: 'done', query: params.q, key, saved: history.isSaved(key, uid), count: results.length, results, errors });
    return res.end();
  }
  const { key, results, errors } = await runSearch(params);
  const saved = history.isSaved(key, uid);
  send(res, 200, { query: params.q, key, saved, count: results.length, results, errors });
}

async function handleImport(req, res) {
  const { url } = await readBody(req);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return send(res, 400, { error: 'That is not a valid link.' });
  }
  const src = sources.find((s) => s.matchesUrl(parsed.toString()));
  if (!src) return send(res, 400, { error: 'Only sgcarmart and Carousell links are supported.' });
  try {
    const listing = await src.fetchListing(parsed.toString());
    send(res, 200, withHistory(listing));
  } catch (e) {
    send(res, 502, { error: `Couldn't read that listing: ${e.message}` });
  }
}

// Manual entries and edits are re-normalised so depreciation stays consistent.
function cleanListing(input) {
  const l = {
    ...input,
    price: toNumber(input.price),
    mileage: toNumber(input.mileage),
    owners: toNumber(input.owners),
    engineCc: toNumber(input.engineCc),
    coeYearsLeft: toNumber(input.coeYearsLeft),
    ...Object.fromEntries(NUMERIC_SPECS.map((k) => [k, toNumber(input[k])])),
    depreciation: input.depreciationComputed ? null : toNumber(input.depreciation),
    parf: input.parfComputed ? null : toNumber(input.parf),
    regDate: toIsoDate(input.regDate) || input.regDate || null,
    source: input.source || 'manual',
    coeAsOf: new Date().toISOString(), // the day "COE left" is true for
  };
  delete l.history; // recomputed on every read, never stored
  l.id = l.id || `manual:${Date.now().toString(36)}`;
  l.title = String(l.title || 'Untitled car').slice(0, 200);
  return finalize(l);
}

// ---------- accounts API ----------
const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || !!req.socket.encrypted;
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';

function signedIn(res, req, user, extra = {}) {
  const token = accounts.startSession(user.id);
  res.setHeader('Set-Cookie', sessionCookie(token, { secure: isHttps(req) }));
  send(res, 200, { user: accounts.publicUser(user), ...extra });
}

async function routeAccounts(req, res, p, user) {
  const body = req.method === 'POST' || req.method === 'PATCH' ? await readBody(req) : {};
  if (p === '/api/me') return send(res, 200, { accounts: ACCOUNTS_ON, user: accounts.publicUser(user), needsSetup: ACCOUNTS_ON && accounts.needsSetup, setupCodeNeeded: !!accounts.setupCode || ON_A_HOST });
  if (p === '/api/signup' && req.method === 'POST') {
    if (!ACCOUNTS_ON) return send(res, 400, { error: 'Accounts are switched off on this server.' });
    if (accounts.needsSetup && ON_A_HOST && !accounts.setupCode) return send(res, 400, { error: 'Add a SETUP_CODE variable on the server first, then use it here. It stops anyone else becoming the admin.' });
    const { user: u, first } = accounts.signUp(body);
    if (first) adoptLocalData(u.id);
    return signedIn(res, req, u, { first });
  }
  if (p === '/api/login' && req.method === 'POST') return signedIn(res, req, accounts.signIn(body, clientIp(req)));
  if (p === '/api/logout' && req.method === 'POST') {
    accounts.endSession(readCookie(req));
    res.setHeader('Set-Cookie', sessionCookie('', { secure: isHttps(req), clear: true }));
    return send(res, 200, { ok: true });
  }
  if (!user) return send(res, 401, { error: 'Please sign in.', signIn: true });
  if (p === '/api/account' && req.method === 'PATCH') return send(res, 200, { user: accounts.publicUser(accounts.updateProfile(user.id, body)) });
  if (p === '/api/password' && req.method === 'POST') {
    accounts.changePassword(user.id, body.current, body.next, readCookie(req));
    return send(res, 200, { ok: true });
  }
  // admin only from here
  if (!user.admin) return send(res, 403, { error: 'Only an admin can do that.' });
  if (p === '/api/admin' && req.method === 'GET') return send(res, 200, { ...accounts.overview(), search: helperStatus() });
  if (p === '/api/admin/invites' && req.method === 'POST') return send(res, 200, accounts.createInvite(user.id, body.note));
  let m = p.match(/^\/api\/admin\/invites\/([A-Z0-9-]+)$/);
  if (m && req.method === 'DELETE') {
    accounts.deleteInvite(m[1]);
    return send(res, 200, { ok: true });
  }
  m = p.match(/^\/api\/admin\/users\/([a-f0-9]+)(\/reset|\/admin)?$/);
  if (m) {
    if (m[2] === '/reset' && req.method === 'POST') return send(res, 200, { password: accounts.resetPassword(m[1]) });
    if (m[2] === '/admin' && req.method === 'POST') return send(res, 200, accounts.publicUser(accounts.setAdmin(m[1], body.admin, user.id)));
    if (!m[2] && req.method === 'DELETE') {
      accounts.removeUser(m[1], user.id);
      history.moveSaved(m[1], null);
      watchlists.delete(m[1]);
      fs.rmSync(userDir(m[1]), { recursive: true, force: true });
      return send(res, 200, { ok: true });
    }
  }
  return send(res, 404, { error: 'Unknown endpoint' });
}

const ACCOUNT_PATHS = /^\/api\/(me|signup|login|logout|account|password|admin)(\/|$)/;

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;

  if (p === '/healthz') return send(res, 200, { ok: true });

  // Changes must come from this app's own pages (blocks other sites posting with your cookie).
  if (p.startsWith('/api/') && !['GET', 'HEAD'].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== req.headers.host)) return send(res, 403, { error: 'Request from another site was blocked.' });
  }

  const user = ACCOUNTS_ON ? accounts.userForToken(readCookie(req)) : null;
  if (ACCOUNT_PATHS.test(p)) {
    try {
      return await routeAccounts(req, res, p, user);
    } catch (e) {
      if (e instanceof AccountError) return send(res, e.status, { error: e.message });
      throw e;
    }
  }
  if (p.startsWith('/api/') && ACCOUNTS_ON && !user) return send(res, 401, { error: 'Please sign in.', signIn: true });
  const uid = user ? user.id : 'local';
  const watchlist = watchlistFor(uid);

  if (p === '/api/search' && req.method === 'GET') return handleSearch(url, res, uid);
  if (p === '/api/import' && req.method === 'POST') return handleImport(req, res);

  if (p === '/api/sources') return send(res, 200, sources.map((s) => ({ name: s.name, label: s.label, beta: !!s.beta })));

  // saved searches
  if (p === '/api/searches') {
    if (req.method === 'GET') return send(res, 200, history.listSearches(uid));
    if (req.method === 'POST') {
      const body = await readBody(req);
      const params = searchParamsFrom(body);
      if (!params.q) return send(res, 400, { error: 'Missing q' });
      return send(res, 200, history.saveSearch(params, { auto: body.auto !== false, uid }));
    }
  }
  let sm = p.match(/^\/api\/searches\/(.+?)(\/run)?$/);
  if (sm) {
    const key = decodeURIComponent(sm[1]);
    const s = history.data.searches[key];
    if (!s) return send(res, 404, { error: 'No such saved search' });
    if (sm[2] && req.method === 'POST') {
      const out = await runSearch(searchParamsFrom(s));
      refreshAuctions(s.q).catch(() => {});
      return send(res, 200, { count: out.results.length, errors: out.errors });
    }
    if (req.method === 'PATCH') return send(res, 200, history.updateSearch(key, await readBody(req), uid));
    if (req.method === 'DELETE') return send(res, 200, history.updateSearch(key, { saved: false }, uid));
  }

  // watchlist
  if (p === '/api/watches') {
    if (req.method === 'GET') return send(res, 200, watchlist.list());
    if (req.method === 'POST') {
      try {
        const w = watchlist.add(await readBody(req));
        checkWatch(w, watchlist).catch((e) => console.log(`[watch] first check failed: ${e.message}`)); // runs in background
        return send(res, 200, w);
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
  }
  const wm = p.match(/^\/api\/watches\/([a-f0-9]+)(\/check)?$/);
  if (wm) {
    const w = watchlist.get(wm[1]);
    if (!w) return send(res, 404, { error: 'No such watch' });
    if (wm[2] && req.method === 'POST') return send(res, 200, await checkWatch(w, watchlist));
    if (req.method === 'PATCH') return send(res, 200, watchlist.update(w.id, await readBody(req)));
    if (req.method === 'DELETE') {
      watchlist.remove(w.id);
      return send(res, 200, { ok: true });
    }
  }
  if (p === '/api/alerts') return send(res, 200, { unread: watchlist.unread(), alerts: watchlist.alerts() });
  if (p === '/api/alerts/read' && req.method === 'POST') {
    const { ids } = await readBody(req);
    watchlist.markRead(Array.isArray(ids) ? ids : null);
    return send(res, 200, { unread: watchlist.unread() });
  }
  if (p === '/api/notify') {
    if (req.method === 'GET') return send(res, 200, { ...watchlist.getNotify(), appUrl: APP_URL, isMac: process.platform === 'darwin' && !ON_A_HOST && (!ACCOUNTS_ON || !!user?.admin) });
    if (req.method === 'PATCH') return send(res, 200, watchlist.setNotify(await readBody(req)));
  }
  if (p === '/api/notify/test' && req.method === 'POST') {
    const result = await sendAlert(watchlist.getNotify({ reveal: true }), { kind: 'test', title: 'Test from Car Compare', body: 'Notifications are working. You will get alerts here for your watchlist.', cars: [] }, APP_URL);
    return send(res, 200, result);
  }

  // market data
  if (p === '/api/coe') {
    try {
      return send(res, 200, await market.coeResults(COE_CACHE));
    } catch (e) {
      return send(res, 502, { error: `Couldn't load COE results: ${e.message}` });
    }
  }
  if (p === '/api/market') {
    const key = url.searchParams.get('key');
    if (!key) return send(res, 400, { error: 'Missing key' });
    const m = history.market(key);
    const q = m.search?.q || key.split('|')[0];
    let auctionError = null;
    if (url.searchParams.get('refresh') === '1') {
      auctionError = await refreshAuctions(q).then(() => null, (e) => e.message);
    }
    const slug = market.quotzSlug(q);
    return send(res, 200, { ...m, auctions: history.auctions(slug), auctionsUrl: `https://www.quotz.com.sg/sell/${slug}`, auctionError });
  }
  const hm = p.match(/^\/api\/history\/(.+)$/);
  if (hm) return send(res, 200, history.summary(decodeURIComponent(hm[1])));

  if (p === '/api/shortlist') {
    if (req.method === 'GET') return send(res, 200, readShortlist(uid).map(withHistory));
    if (req.method === 'POST') {
      const listing = cleanListing(await readBody(req));
      const list = readShortlist(uid).filter((l) => l.id !== listing.id);
      list.push({ ...listing, addedAt: new Date().toISOString(), notes: listing.notes || '' });
      writeShortlist(list, uid);
      return send(res, 200, listing);
    }
  }
  const m = p.match(/^\/api\/shortlist\/(.+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const list = readShortlist(uid);
    if (req.method === 'DELETE') {
      writeShortlist(list.filter((l) => l.id !== id), uid);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'PATCH') {
      const i = list.findIndex((l) => l.id === id);
      if (i < 0) return send(res, 404, { error: 'Not in shortlist' });
      const patch = await readBody(req);
      // Values the app worked out (not stated by the listing or the user) are re-derived from the new data.
      const merged = { ...list[i], ...patch };
      if (!('depreciationComputed' in patch)) merged.depreciationComputed = list[i].depreciationComputed;
      if (!('parfComputed' in patch)) merged.parfComputed = list[i].parfComputed;
      if (merged.coeAssumed && 'coeYearsLeft' in patch) {
        if (toNumber(patch.coeYearsLeft) !== list[i].coeYearsLeft) merged.coeAssumed = false; // you've given the real figure
        else if ('regDate' in patch && patch.regDate !== list[i].regDate) merged.coeYearsLeft = null; // work it out from the new date
      }
      list[i] = cleanListing(merged);
      writeShortlist(list, uid);
      return send(res, 200, list[i]);
    }
  }

  if (p.startsWith('/api/')) return send(res, 404, { error: 'Unknown endpoint' });
  if (req.method === 'GET') return serveStatic(req, res, p);
  send(res, 405, 'Method not allowed', 'text/plain');
}

const server = http.createServer((req, res) => {
  route(req, res).catch((e) => {
    if (!e.status) console.error(e);
    if (res.headersSent) return res.end(); // a search already sending results: just stop
    send(res, e.status || 500, { error: e.message });
  });
});

// ---------- Quotz auctions + daily scheduler ----------
async function refreshAuctions(q) {
  const { slug, bids } = await market.quotzBids(q);
  if (bids.length) history.recordAuctions(slug, bids);
  return bids.length;
}

let schedulerBusy = false;
async function schedulerTick() {
  if (schedulerBusy) return;
  schedulerBusy = true;
  try {
    for (const uid of everyone()) {
      const watchlist = watchlistFor(uid);
      for (const w of watchlist.due()) {
        try {
          const r = await checkWatch(w, watchlist);
          console.log(`[watch] "${w.name}": ${r.matches} matching, ${r.alerts} alert(s)`);
        } catch (e) {
          console.log(`[watch] "${w.name}" failed: ${e.message}`);
        }
      }
    }
    for (const s of history.dueSearches(Date.now(), AUTO_RUN_EVERY_MS)) {
      try {
        const out = await runSearch(searchParamsFrom(s));
        await refreshAuctions(s.q).catch(() => {});
        console.log(`[daily] "${s.q}": ${out.results.length} cars${Object.keys(out.errors).length ? ', errors: ' + JSON.stringify(out.errors) : ''}`);
      } catch (e) {
        console.log(`[daily] "${s.q}" failed: ${e.message}`);
      }
    }
  } finally {
    schedulerBusy = false;
  }
}

if (require.main === module) {
  setTimeout(schedulerTick, 30 * 1000); // first check shortly after start
  setInterval(schedulerTick, SCHEDULER_TICK_MS);
  server.listen(PORT, HOST, () => {
    console.log(`\n  Car Compare running${ACCOUNTS_ON ? ' (sign-in required)' : ''}. Data folder: ${DATA_DIR}`);
    if (PUBLIC_URL) console.log(`    Public address: ${PUBLIC_URL}`);
    const hs = helperStatus().helper;
    if (hs) console.log(`    Search helper: ${hs.service} (${hs.mode === 'always' ? 'every request' : 'only when a site blocks'})`);
    if (process.env.RAILWAY_ENVIRONMENT && !process.env.RAILWAY_VOLUME_MOUNT_PATH && !process.env.DATA_DIR)
      console.log('    WARNING: no volume attached. Accounts and lists will be lost on the next deploy. Add a volume at /data.');
    if (ACCOUNTS_ON && accounts.needsSetup && !accounts.setupCode && ON_A_HOST)
      console.log('    WARNING: set SETUP_CODE so only you can create the first (admin) account.');
    if (ON_A_HOST) return;
    console.log(`    On this Mac:  http://localhost:${PORT}`);
    for (const nets of Object.values(os.networkInterfaces())) {
      for (const n of nets || []) {
        if (n.family === 'IPv4' && !n.internal) {
          if (!PUBLIC_URL && APP_URL.includes('localhost')) APP_URL = `http://${n.address}:${PORT}`;
          console.log(`    On your phone: http://${n.address}:${PORT}  (same Wi-Fi)`);
        }
      }
    }
    console.log('');
  });
}

module.exports = { server, cleanListing, runSearch, history, accounts, watchlistFor, checkWatch, ACCOUNTS_ON, DATA_DIR };
