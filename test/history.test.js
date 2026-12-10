const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { History, searchKey, DAY } = require('../lib/history');
const { parseQuotz } = require('../lib/market');
const sgcarmart = require('../lib/sources/sgcarmart');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-')), 'history.json');
const car = (n, price, source = 'sgcarmart') => ({ id: `${source}:${n}`, source, title: `Car ${n}`, url: `https://x/${n}`, price, regDate: '2020-01-01' });
const params = { q: 'Honda Vezel', sources: ['sgcarmart'] };

test('records listings, price drops and days listed', () => {
  const h = new History(tmp());
  const t0 = Date.UTC(2026, 10, 1);
  h.recordRun(params, [car(1, 80000), car(2, 70000)], ['sgcarmart'], t0);
  h.recordRun(params, [car(1, 77000), car(2, 70000)], ['sgcarmart'], t0 + 10 * DAY);
  const s = h.summary('sgcarmart:1', t0 + 10 * DAY);
  assert.strictEqual(s.priceChange, -3000);
  assert.strictEqual(s.drops, 1);
  assert.strictEqual(s.daysListed, 10);
  assert.strictEqual(h.summary('sgcarmart:2').prices.length, 1); // unchanged price not repeated
});

test('a car missing from reruns is marked as having left the market', () => {
  const file = tmp();
  const h = new History(file);
  const t0 = Date.UTC(2026, 10, 1);
  const five = [1, 2, 3, 4, 5].map((n) => car(n, 50000 + n));
  h.recordRun(params, [...five, car(9, 60000)], ['sgcarmart'], t0);
  h.recordRun(params, five, ['sgcarmart'], t0 + 2 * DAY); // miss 1
  assert.strictEqual(h.summary('sgcarmart:9').status, 'active');
  h.recordRun(params, five, ['sgcarmart'], t0 + 4 * DAY); // miss 2, >3 days
  assert.strictEqual(h.summary('sgcarmart:9').status, 'gone');
  const m = new History(file).market(searchKey(params), t0 + 4 * DAY); // reloads from disk
  assert.strictEqual(m.goneCount, 1);
  assert.strictEqual(m.recentlyGone[0].price, 60000);
  assert.strictEqual(m.activeCount, 5);
});

test('absences are not judged when the site failed or returned too few cars', () => {
  const h = new History(tmp());
  const t0 = Date.UTC(2026, 10, 1);
  h.recordRun(params, [1, 2, 3, 4, 5, 9].map((n) => car(n, 50000)), ['sgcarmart'], t0);
  h.recordRun(params, [], [], t0 + 5 * DAY); // site blocked
  h.recordRun(params, [car(1, 50000)], ['sgcarmart'], t0 + 9 * DAY); // only 1 result
  assert.strictEqual(h.summary('sgcarmart:9').status, 'active');
});

test('saved searches come due daily', () => {
  const h = new History(tmp());
  const s = h.saveSearch(params);
  assert.strictEqual(h.dueSearches(Date.now()).length, 1);
  h.recordRun(params, [], ['sgcarmart']);
  assert.strictEqual(h.dueSearches(Date.now()).length, 0);
  h.updateSearch(s.key, { auto: false });
  assert.strictEqual(h.dueSearches(Date.now() + 2 * DAY).length, 0);
});

test('Quotz final bids parse', () => {
  const html = `<div><h3>Toyota Corolla Altis 1.6 Cvt</h3><p>Reg: 19-Dec-2016</p><p>Final bid price: <b>$12,400</b></p><p>Auction Closed 11 days ago</p></div>
    <div><h3>Toyota Corolla Altis Elegance (auto)(2wd)</h3><p>Reg: 10-Jul-2023</p><p>Final bid price: <b>$110,000</b></p><p>Auction Closed 1 months ago</p></div>`;
  const now = Date.UTC(2026, 11, 7);
  const bids = parseQuotz(html, now);
  assert.strictEqual(bids.length, 2);
  assert.deepStrictEqual([bids[0].title, bids[0].regDate, bids[0].price], ['Toyota Corolla Altis 1.6 Cvt', '2016-12-19', 12400]);
  assert.strictEqual(bids[1].title, 'Toyota Corolla Altis Elegance (auto)(2wd)');
  assert.strictEqual(Math.round((now - bids[0].closedAt) / DAY), 11);
});

test('sgcarmart: current search address first, new-style car links parse', () => {
  const urls = sgcarmart._urls('Honda Vezel');
  assert.strictEqual(urls[0], 'https://www.sgcarmart.com/used-cars/listing?q=Honda+Vezel&limit=100');
  assert.ok(urls[1].includes('/used_cars/listing.php?MOD=Honda+Vezel')); // old address only as a fallback
  const html = `<div><a href="/used-cars/info/honda-fit-13a-g-1486668/?dl=2642">Honda Fit 1.3A G F-Package</a><span>$64,800</span>
      <span>Depreciation $13,300 /yr</span><span>Reg Date 01-May-2019 (2yrs 5mths COE left)</span><span>Mileage 88,000 km</span></div>
    <div><a href="https://www.sgcarmart.com/used-cars/info/byd-sealion-7-electric-1495126"><img src="https://i.i-sgcm.com/cars_used/202604/1495126_1.jpg"></a>
      <a href="https://www.sgcarmart.com/used-cars/info/byd-sealion-7-electric-1495126">BYD Sealion 7 Electric</a><span>$189,888</span></div>`;
  const list = sgcarmart._fromListingHtml(html, urls[0]);
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].id, 'sgcarmart:1486668');
  assert.strictEqual(list[0].url, 'https://www.sgcarmart.com/used-cars/info/honda-fit-13a-g-1486668/?dl=2642');
  assert.strictEqual(list[0].price, 64800);
  assert.strictEqual(list[0].depreciation, 13300);
  assert.strictEqual(list[1].title, 'BYD Sealion 7 Electric');
  assert.strictEqual(list[1].price, 189888);
});

test('listing text in other common label styles is read', () => {
  const { matchesQuery, listingFromDetailPage } = require('../lib/sources/common');
  assert.ok(matchesQuery('HONDA VEZEL 1.5G CVT', 'honda vezel'));
  assert.ok(matchesQuery('MERCEDES-BENZ C-CLASS C200 AVANTGARDE', 'merc c200'));
  assert.ok(!matchesQuery('PORSCHE CAYENNE TIPTRONIC', 'honda vezel'));
  const text = `<h1>HONDA VEZEL 1.5G CVT</h1> $119,800 18 Instl. $1,248/mth $17,967/yr depre Registration Date 02/02/2023 Ownership 1 Mileage 30,168 km
    COE $86,000 OMV $19,541 ARF $5,000 Min. PARF $2,500 Road Tax Payable $682 /yr COE Expiry Date 01/02/2033 Engine Capacity 1496 CC Power 87.0 kW (116 bhp)`;
  const l = listingFromDetailPage(text, 'sgcarmart', 'https://www.sgcarmart.com/used-cars/info/honda-vezel-15g-1500000');
  assert.strictEqual(l.price, 119800);
  assert.strictEqual(l.depreciation, 17967);
  assert.strictEqual(l.regDate, '2023-02-02');
  assert.strictEqual(l.owners, 1);
  assert.strictEqual(l.mileage, 30168);
  assert.strictEqual(l.omv, 19541);
  assert.strictEqual(l.roadTaxStated, 682);
  assert.strictEqual(l.engineCc, 1496);
  assert.ok(l.coeYearsLeft > 6 && l.coeYearsLeft < 6.3);
});
