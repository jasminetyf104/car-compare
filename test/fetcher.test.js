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

test('sgcarmart: cars are read from the page data stream with one plain request', async () => {
  const sg = require('../lib/sources/sgcarmart');
  // Shaped like sgcarmart's Dec 2026 results page: no car links in the HTML, records in __next_f chunks.
  const rec = (id, extra) => JSON.stringify({ id, link: `https://www.sgcarmart.com/used-cars/info/subaru-impreza-${id}/?dl=1`, ...extra });
  const stream = `8a5:${rec(1554256, { car_model: 'Subaru Impreza 5D 2.0i-S EyeSight', price: 33988, depreciation: 13350, registration_date: '29-Dec-2018', engine_capacity: '1,995 cc', date: '10-Dec-2026', type: 'Hatchback', mileage: 109000, fuel_type: 'Petrol', transmission: 'Auto', owners: '1 Owner', image: 'https://i.i-sgcm.com/cars_used/202611/1554256_1.jpg', coeLeft: '2y ', make: 'Subaru', model: 'Impreza' })}\n8a6:{"dealer_code":5088,"name":"A Dealer"}\n8b1:${rec(1446039, { car_model: 'Subaru Impreza 5D 2.0A', price: 29800, mileage: 'N.A.', owners: '5 Owners', coeLeft: '1y 11m' })}\n`;
  const half = Math.floor(stream.length / 2);
  const push = (t) => `<script>self.__next_f.push([1,${JSON.stringify(t)}])</script>`;
  const PAGE = `<html><div id="__next"></div>${push(stream.slice(0, half))}${push(stream.slice(half))}</html>`;

  f._clearCache();
  f._setHelper(f._helperFromEnv({ SCRAPERAPI_KEY: 'key' }));
  const calls = mock((u) => (u.startsWith('https://api.scraperapi.com') ? ok(PAGE) : status(403)));
  const cars = await sg.search('Subaru Impreza', {});
  assert.ok(calls.every((u) => !u.includes('render=true')), 'no expensive JavaScript rendering');
  assert.strictEqual(cars.length, 2);
  const [a, b] = cars;
  assert.deepStrictEqual(
    [a.id, a.title, a.price, a.depreciation, a.regDate, a.engineCc, a.mileage, a.owners, a.coeYearsLeft, a.transmission, a.vehicleType, a.postedAt],
    ['sgcarmart:1554256', 'Subaru Impreza 5D 2.0i-S EyeSight', 33988, 13350, '2018-12-29', 1995, 109000, 1, 2, 'Auto', 'Hatchback', '2026-12-09T16:00:00.000Z']
  );
  assert.strictEqual(a.image, 'https://i.i-sgcm.com/cars_used/202611/1554256_1.jpg');
  assert.strictEqual(b.mileage, null, '"N.A." mileage is unknown, not zero');
  assert.strictEqual(b.owners, 5);
  assert.strictEqual(b.coeYearsLeft, 1.92);

  // A page with the data stream but no cars is a real "no results": no paid retry.
  f._clearCache();
  const calls2 = mock((u) => (u.startsWith('https://api.scraperapi.com') ? ok(`<html>${push('0:{"x":1}\n')}</html>`) : status(403)));
  assert.deepStrictEqual(await sg.search('Nothing Like This', {}), []);
  assert.ok(calls2.every((u) => !u.includes('render=true')));
  f._setHelper(null);
});

test('sgcarmart: asks for 100 per page and fetches the remaining pages', async () => {
  const sg = require('../lib/sources/sgcarmart');
  const push = (t) => `<script>self.__next_f.push([1,${JSON.stringify(t)}])</script>`;
  const page = (n, ids) =>
    `<html>${push(ids.map((id) => `${id.toString(16)}:${JSON.stringify({ id, link: `https://www.sgcarmart.com/used-cars/info/subaru-impreza-${id}/`, car_model: 'Subaru Impreza ' + id, price: 30000 + id % 1000 })}`).join('\n') + `\nm:{"current_page":${n},"from":1,"last_page":3,"per_page":100,"to":100,"total":250}\n`)}</html>`;
  const ids = (from, count) => Array.from({ length: count }, (_, i) => 1500000 + from + i);
  f._clearCache();
  f._setHelper(null);
  const calls = mock((u) => {
    const p = Number(new URL(u).searchParams.get('page') || 1);
    return ok(page(p, p === 1 ? ids(0, 100) : p === 2 ? ids(100, 100) : ids(200, 50)));
  });
  const cars = await sg.search('Subaru Impreza', {});
  assert.strictEqual(new URL(calls[0]).searchParams.get('limit'), '100');
  assert.strictEqual(calls.length, 3);
  assert.strictEqual(cars.length, 250);
  assert.strictEqual(new Set(cars.map((c) => c.id)).size, 250);
});

test('a helper failure (e.g. ScraperAPI 500) is retried, and a recent copy is used if all tries fail', async () => {
  f._clearCache();
  f._setHelper(f._helperFromEnv({ SCRAPERAPI_KEY: 'key', FETCH_HELPER: 'always' }));
  let tries = 0;
  mock(() => (++tries < 3 ? status(500, 'Request failed') : ok(LISTING)));
  assert.strictEqual(await f.fetchText('https://www.sgcarmart.com/flaky'), LISTING);
  assert.strictEqual(tries, 3, 'two failures, then success');

  // All tries fail, nothing saved: a clear error.
  f._clearCache();
  tries = 0;
  mock(() => (++tries, status(500)));
  await assert.rejects(f.fetchText('https://www.sgcarmart.com/down'), (e) => e.helper && /Try again/.test(e.message));
  assert.strictEqual(tries, 3);

  // A bad key is not retried.
  tries = 0;
  mock(() => (++tries, status(401, 'Invalid API key')));
  await assert.rejects(f.fetchText('https://www.sgcarmart.com/key'), /Check the API key/);
  assert.strictEqual(tries, 1);
  f._setHelper(null);
});

test('if a fresh read fails, a copy from the last few hours is shown instead of nothing', async () => {
  f._clearCache();
  f._setHelper(f._helperFromEnv({ SCRAPERAPI_KEY: 'key', FETCH_HELPER: 'always' }));
  mock(() => ok(LISTING));
  await f.fetchText('https://www.sgcarmart.com/stale');
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * 60 * 60 * 1000; // two hours later: the 30-minute copy has expired
  try {
    mock(() => status(500));
    assert.strictEqual(await f.fetchText('https://www.sgcarmart.com/stale'), LISTING);
  } finally {
    Date.now = realNow;
    f._setHelper(null);
  }
});
