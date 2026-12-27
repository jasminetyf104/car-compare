// COE left counting down on saved cars, what a COE renewal costs, and a few safety fixes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-imp-'));
const daysAgo = (d) => new Date(Date.now() - d * 864e5).toISOString();
fs.writeFileSync(path.join(dir, 'shortlist.json'), JSON.stringify([
  { id: 'manual:a', title: 'Honda Vezel 1.5A', price: 60000, regDate: daysAgo(5 * 365.25).slice(0, 10), coeYearsLeft: 5.5, depreciation: 10909, depreciationComputed: true, addedAt: daysAgo(183) },
  { id: 'manual:b', title: 'Stated figures', price: 60000, coeYearsLeft: 5, depreciation: 9000, depreciationComputed: false, addedAt: daysAgo(0) },
]));
process.env.DATA_DIR = dir;
process.env.ACCOUNTS = 'off';

const { server } = require('../server');
const CarCosts = require('../public/costs');
const { matches } = require('../lib/watchlist');
const { Accounts } = require('../lib/accounts');
let base;
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${server.address().port}`), r()))));
test.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const call = (method, p, body, headers = {}) => fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : body && JSON.stringify(body) });

test('a car saved six months ago has six months less COE, and its depreciation is redone', async () => {
  const [a, b] = await (await call('GET', '/api/shortlist')).json();
  assert.strictEqual(a.coeYearsLeft, 5);
  assert.strictEqual(a.depreciation, 12000);
  assert.strictEqual(b.coeYearsLeft, 5, 'saved today: unchanged');
  assert.strictEqual(b.depreciation, 9000);
  // Saving an edit must not count the same months twice.
  await call('PATCH', '/api/shortlist/manual:a', { notes: 'nice' });
  assert.strictEqual((await (await call('GET', '/api/shortlist')).json())[0].coeYearsLeft, 5);
  assert.strictEqual(CarCosts.coeLeftNow(0.2, daysAgo(365)), 0, 'never below zero');
});

test('correcting the registration date redoes an assumed COE; typing a COE figure keeps it', async () => {
  const car = await (await call('POST', '/api/shortlist', { title: 'Mazda 3', price: 50000, regDate: daysAgo(4 * 365.25).slice(0, 10) })).json();
  assert.ok(car.coeAssumed && Math.abs(car.coeYearsLeft - 6) < 0.03);
  const url = '/api/shortlist/' + encodeURIComponent(car.id);
  const moved = await (await call('PATCH', url, { regDate: daysAgo(7 * 365.25).slice(0, 10), coeYearsLeft: String(car.coeYearsLeft) })).json();
  assert.ok(Math.abs(moved.coeYearsLeft - 3) < 0.03);
  const typed = await (await call('PATCH', url, { coeYearsLeft: '2.5' })).json();
  assert.strictEqual(typed.coeYearsLeft, 2.5);
  assert.strictEqual(typed.coeAssumed, false);
});

test('COE renewal: average of the last 3 full months, half for 5 years', () => {
  const rows = [['2026-08', 1], ['2026-09', 90000], ['2026-10', 100000], ['2026-11', 110000], ['2026-12', 999999]]
    .flatMap(([month, premium]) => [1, 2].flatMap((round) => [{ month, round, category: 'A', premium }, { month, round, category: 'B', premium: premium + 5000 }]));
  const now = new Date('2026-12-15T00:00:00Z');
  const r = CarCosts.renewal({ price: 20000, coeYearsLeft: 1, engineCc: 1496, fuelType: 'Petrol' }, rows, now);
  assert.strictEqual(r.pqp, 100000);
  assert.deepStrictEqual(r.months, ['2026-09', '2026-10', '2026-11']);
  assert.deepStrictEqual(r.options.map((o) => [o.years, o.cost, o.perYear]), [[10, 100000, 10909], [5, 50000, 11667]]);
  assert.ok(r.estimated, 'power unknown, so Cat A is only likely');
  assert.strictEqual(CarCosts.renewal({ engineCc: 1998 }, rows, now).pqp, 105000);
  assert.strictEqual(CarCosts.coeCategory({ engineCc: 1498, powerKw: 110 }).category, 'B');
  assert.strictEqual(CarCosts.coeCategory({ fuelType: 'Electric', powerKw: 110 }).category, 'A');
  assert.strictEqual(CarCosts.renewal({ fuelType: 'Electric' }, rows, now), null);
});

test('listed road tax is used in the total, and missing costs are named', () => {
  const car = { title: 'Honda Vezel', price: 60000, regDate: daysAgo(1500).slice(0, 10), coeYearsLeft: 5, engineCc: 1496 };
  assert.strictEqual(CarCosts.ownership({ ...car, roadTaxStated: 1234 }).yearly.roadTax, 1234);
  assert.deepStrictEqual(CarCosts.ownership(car).missing, []);
  assert.deepStrictEqual(CarCosts.ownership({ ...car, engineCc: null }).missing, ['road tax']);
});

test('a monthly-budget watch ignores cars that must be paid in full', () => {
  const car = { source: 'sgcarmart', title: 'Subaru Impreza', price: 14500, regDate: daysAgo(9.4 * 365.25).slice(0, 10), coeYearsLeft: 0.6, engineCc: 1600 };
  assert.ok(!matches({ q: 'impreza', maxMonthly: 800 }, car));
  assert.ok(matches({ q: 'impreza', maxPrice: 20000 }, car));
});

test('changing your password signs out other devices only; guesses are limited per account', () => {
  const acc = new Accounts(path.join(dir, 'u.json'));
  const { user } = acc.signUp({ email: 'a@b.co', password: 'longenough' });
  const here = acc.startSession(user.id);
  const other = acc.startSession(user.id);
  acc.changePassword(user.id, 'longenough', 'evenlonger', here);
  assert.ok(acc.userForToken(here));
  assert.strictEqual(acc.userForToken(other), null);
  for (let i = 0; i < 30; i++) assert.throws(() => acc.signIn({ email: 'a@b.co', password: 'nope' }, 'ip' + i), /don’t match/);
  assert.throws(() => acc.signIn({ email: 'a@b.co', password: 'evenlonger' }, 'new-ip'), /Too many tries/);
  assert.ok(acc.signIn({ email: 'a@b.co', password: 'evenlonger' }, 'new-ip', Date.now() + 16 * 60 * 1000));
});

test('bad requests get a plain 400 or 403, and home-screen files are served', async () => {
  assert.strictEqual((await call('POST', '/api/shortlist', '{oops')).status, 400);
  assert.strictEqual((await call('POST', '/api/shortlist', {}, { Origin: 'null' })).status, 403);
  assert.strictEqual((await call('GET', '/icons/icon-180.png')).headers.get('content-type'), 'image/png');
  assert.strictEqual((await call('GET', '/app.webmanifest')).status, 200);
});
