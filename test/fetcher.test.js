// The search helper: blocked requests are retried through a scraping service; others aren't.
const test = require('node:test');
const assert = require('node:assert');
const f = require('../lib/fetcher');

const ok = (body) => ({ ok: true, status: 200, text: async () => body });
const status = (n, body = '') => ({ ok: false, status: n, text: async () => body });
const LISTING = '<html><a href="/used-cars/info/honda-vezel-1500001">Honda Vezel</a> $88,800</html>';
const WALL = '<html><title>Just a moment...</title><script src="/cdn-cgi/challenge-platform/x.js"></script></html>';

function mock(handler) {
  const calls = [];
  global.fetch = async (url) => {
    calls.push(url);
    return handler(url);
  };
  return calls;
}

test.beforeEach(() => f._clearCache());

test('picks the helper from settings', () => {
  assert.strictEqual(f._helperFromEnv({}), null);
  const h = f._helperFromEnv({ SCRAPERAPI_KEY: 'k1' });
  assert.strictEqual(h.label, 'ScraperAPI');
  assert.strictEqual(h.mode, 'fallback');
  assert.strictEqual(h.url('https://www.sgcarmart.com/used-cars/listing?q=a b'), 'https://api.scraperapi.com/?api_key=k1&url=https%3A%2F%2Fwww.sgcarmart.com%2Fused-cars%2Flisting%3Fq%3Da%20b');
  assert.match(f._helperFromEnv({ SCRAPINGBEE_KEY: 'k2' }).url('https://x.sg/'), /^https:\/\/app\.scrapingbee\.com\/api\/v1\/\?api_key=k2&url=https%3A%2F%2Fx\.sg%2F&render_js=false$/);
  assert.match(f._helperFromEnv({ ZENROWS_KEY: 'k3', FETCH_HELPER_PARAMS: 'premium_proxy=true' }).url('https://x.sg/'), /apikey=k3&url=.*&premium_proxy=true$/);
  const custom = f._helperFromEnv({ FETCH_VIA: 'https://proxy.example/get?token=t&target={url}', FETCH_HELPER: 'always' });
  assert.strictEqual(custom.mode, 'always');
  assert.strictEqual(custom.url('https://x.sg/a'), 'https://proxy.example/get?token=t&target=https%3A%2F%2Fx.sg%2Fa');
});

test('no helper: a block is reported as blocked', async () => {
  f._setHelper(null);
  mock(() => status(403));
  await assert.rejects(f.fetchText('https://www.sgcarmart.com/a'), (e) => e.status === 403 && e.blocked);
  mock(() => ok(WALL));
  await assert.rejects(f.fetchText('https://www.sgcarmart.com/b'), (e) => e.status === 403, 'a robot-check page counts as blocked');
});

test('with a helper: only blocked requests use it', async () => {
  f._setHelper(f._helperFromEnv({ SCRAPERAPI_KEY: 'key' }));
  const before = f.helperStatus().usage.helper;

  let calls = mock(() => ok(LISTING));
  assert.strictEqual(await f.fetchText('https://www.sgcarmart.com/fine'), LISTING);
  assert.strictEqual(calls.length, 1, 'not blocked: no helper, no credits used');

  calls = mock((u) => (u.startsWith('https://api.scraperapi.com') ? ok(LISTING) : status(403)));
  assert.strictEqual(await f.fetchText('https://www.sgcarmart.com/blocked'), LISTING);
  assert.strictEqual(calls.length, 2);
  assert.ok(calls[1].includes(encodeURIComponent('https://www.sgcarmart.com/blocked')));

  calls = mock((u) => (u.startsWith('https://api.scraperapi.com') ? ok(LISTING) : ok(WALL)));
  assert.strictEqual(await f.fetchText('https://www.carousell.sg/wall'), LISTING, 'robot-check page retried via helper');

  f._clearCache(); // forget that sgcarmart blocked us above
  calls = mock(() => status(404));
  await assert.rejects(f.fetchText('https://www.sgcarmart.com/gone'), (e) => e.status === 404 && !e.helper);
  assert.strictEqual(calls.length, 1, '404 is not retried: a helper would get the same');

  f._clearCache();
  calls = mock((u) => (u.startsWith('https://api.scraperapi.com') ? ok(LISTING) : Promise.reject(new TypeError('fetch failed'))));
  assert.strictEqual(await f.fetchText('https://www.sgcarmart.com/conn'), LISTING, 'connection refused: helper tries');

  assert.strictEqual(f.helperStatus().usage.helper - before, 3);
  assert.strictEqual(f.helperStatus().helper.service, 'ScraperAPI');
});

test('helper problems get a clear message', async () => {
  f._setHelper(f._helperFromEnv({ SCRAPINGBEE_KEY: 'bad' }));
  mock((u) => (u.includes('scrapingbee') ? status(401, '{"message":"Invalid api key"}') : status(403)));
  await assert.rejects(f.fetchText('https://www.sgcarmart.com/k'), /refused the request. Check the API key/);
  mock((u) => (u.includes('scrapingbee') ? status(402, 'Monthly API calls limit reached') : status(403)));
  await assert.rejects(f.fetchText('https://www.sgcarmart.com/c'), /out of credits/);
  mock((u) => (u.includes('scrapingbee') ? ok(WALL) : status(403)));
  await assert.rejects(f.fetchText('https://www.sgcarmart.com/w'), (e) => e.helper && /through ScrapingBee/.test(e.message));
});

test('"always" mode sends everything through the helper', async () => {
  f._setHelper(f._helperFromEnv({ ZENROWS_KEY: 'z', FETCH_HELPER: 'always' }));
  const calls = mock(() => ok(LISTING));
  await f.fetchText('https://www.carousell.sg/x');
  assert.strictEqual(calls.length, 1);
  assert.ok(calls[0].startsWith('https://api.zenrows.com/v1/'));
  f._setHelper(null);
});

test('after a block, the next pages go straight to the helper', async () => {
  f._setHelper(f._helperFromEnv({ SCRAPERAPI_KEY: 'key' }));
  const calls = mock((u) => (u.startsWith('https://api.scraperapi.com') ? ok(LISTING) : status(403)));
  await f.fetchText('https://www.carousell.sg/one');
  await f.fetchText('https://www.carousell.sg/two');
  assert.deepStrictEqual(calls.map((u) => u.startsWith('https://api.scraperapi.com')), [false, true, true], 'second page skips the direct try');
  assert.deepStrictEqual(f.helperStatus().helper.goingStraightTo, ['www.carousell.sg']);
  f._setHelper(null);
});

test('sgcarmart: results drawn by JavaScript are read through the helper with rendering on', async () => {
  const sg = require('../lib/sources/sgcarmart');
  const SHELL = '<html><div id="__next"></div><script src="/_next/static/chunks/main.js"></script></html>';
  const RENDERED = `<div><a href="/used-cars/info/subaru-impreza-16i-1500001/">Subaru Impreza 1.6i</a><span>$68,800</span>
    <a href="/used-cars/info/1500002">Subaru Impreza 2.0i-S</a><span>$79,800</span></div>`;

  // No helper: a clear "needs a helper" error instead of silently finding nothing.
  f._setHelper(null);
  mock(() => ok(SHELL));
  await assert.rejects(sg.search('Subaru Impreza', {}), (e) => e.needsHelper);

  // ScraperAPI: one request, with render=true.
  f._clearCache();
  f._setHelper(f._helperFromEnv({ SCRAPERAPI_KEY: 'key' }));
  const calls = mock((u) => (u.includes('render=true') ? ok(RENDERED) : ok(SHELL)));
  const cars = await sg.search('Subaru Impreza', {});
  assert.strictEqual(calls.length, 1);
  assert.ok(calls[0].startsWith('https://api.scraperapi.com/') && calls[0].includes('render=true'));
  assert.deepStrictEqual(cars.map((c) => [c.id, c.price]), [['sgcarmart:1500001', 68800], ['sgcarmart:1500002', 79800]]);
  f._setHelper(null);
});
