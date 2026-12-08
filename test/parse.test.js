const test = require('node:test');
const assert = require('node:assert');
const { parseCoeLeft, toIsoDate, computeDepreciation, toNumber } = require('../lib/normalize');
const { listingsFromPage, listingFromDetailPage } = require('../lib/sources/common');
const sgcarmart = require('../lib/sources/sgcarmart');

test('number / date / COE parsing', () => {
  assert.strictEqual(toNumber('S$45,800'), 45800);
  assert.strictEqual(toNumber('62k km'), 62000);
  assert.strictEqual(toIsoDate('12-Mar-2019'), '2019-03-12');
  assert.strictEqual(toIsoDate('05/11/2020'), '2020-11-05');
  assert.strictEqual(parseCoeLeft('5yrs 6mths 0days COE left'), 5.5);
  assert.strictEqual(computeDepreciation(60000, 5, 10000), 10000);
});

test('Carousell-style embedded state', () => {
  const state = { listings: { cards: [
    { id: '1300001', title: 'Honda Vezel 1.5A X', price: 'S$72,800', belowFold: ['Reg 03/04/2019', '61,000 km', '1 owner'], photoUrls: ['https://img/x.jpg'], seller: { username: 'autodeals' } },
    { id: '1300002', title: 'Toyota Corolla Altis 1.6A', price: 'S$48,000', belowFold: ['88k km'] },
  ] } };
  const html = `<html><script>window.initialState = ${JSON.stringify(state)};</script></html>`;
  const out = listingsFromPage(html, 'carousell', 'https://www.carousell.sg/search/x');
  assert.strictEqual(out.length, 2);
  const v = out[0];
  assert.strictEqual(v.price, 72800);
  assert.strictEqual(v.mileage, 61000);
  assert.strictEqual(v.regDate, '2019-04-03');
  assert.strictEqual(v.seller, 'autodeals');
  assert.strictEqual(v.image, 'https://img/x.jpg');
  assert.ok(v.coeYearsLeft != null && v.depreciationComputed);
  assert.strictEqual(out[1].mileage, 88000);
});

test('sgcarmart classic listing HTML fallback', () => {
  const html = `<table><tr><td><a href="info.php?ID=1234567&DL=1">Honda Civic 1.6A VTi</a>
    <img src="https://i.sgcarmart.com/a.jpg"></td><td>$85,800</td>
    <td>Depreciation $11,420 /yr</td><td>Reg Date 15-Jun-2020 (3yrs 6mths 8days COE left)</td>
    <td>Mileage 45,000 km</td></tr></table>`;
  const [l] = sgcarmart._fromListingHtml(html, 'https://www.sgcarmart.com/used_cars/listing.php');
  assert.strictEqual(l.id, 'sgcarmart:1234567');
  assert.strictEqual(l.price, 85800);
  assert.strictEqual(l.depreciation, 11420);
  assert.strictEqual(l.depreciationComputed, false);
  assert.strictEqual(l.regDate, '2020-06-15');
  assert.strictEqual(l.mileage, 45000);
  assert.strictEqual(l.url, 'https://www.sgcarmart.com/used_cars/info.php?ID=1234567&DL=1');
});

test('detail page via JSON-LD + og tags', () => {
  const ld = { '@type': 'Car', name: 'Mazda 3 1.5A', offers: { price: 55000 }, mileageFromOdometer: { value: 30000 } };
  const html = `<head><meta property="og:image" content="https://img/m.jpg"><script type="application/ld+json">${JSON.stringify(ld)}</script></head>
    <body>No. of Owners 2 Engine Cap 1,496 cc</body>`;
  const l = listingFromDetailPage(html, 'sgcarmart', 'https://www.sgcarmart.com/used_cars/info.php?ID=9');
  assert.strictEqual(l.title, 'Mazda 3 1.5A');
  assert.strictEqual(l.price, 55000);
  assert.strictEqual(l.owners, 2);
  assert.strictEqual(l.engineCc, 1496);
  assert.strictEqual(l.image, 'https://img/m.jpg');
});

test('posted date: from site data, dates and "x ago" text, not seller info', () => {
  const { postedFromObject, postedFromText } = require('../lib/normalize');
  const { listingsFromLinks } = require('../lib/sources/common');
  const now = Date.parse('2026-12-08T10:00:00Z');
  assert.strictEqual(postedFromObject({ time_created: '2026-12-06T08:00:00Z' }, now), '2026-12-06T08:00:00.000Z');
  assert.strictEqual(postedFromObject({ createdAt: 1796600000 }, now), new Date(1796600000 * 1000).toISOString(), 'seconds');
  assert.strictEqual(postedFromObject({ createdAt: 1999999999 }, now), null, 'future dates ignored');
  assert.strictEqual(postedFromText('Posted on 05-Dec-2026', now), '2026-12-05T00:00:00.000Z');
  assert.strictEqual(postedFromText('Honda Fit · 3 days ago', now), '2026-12-05T10:00:00.000Z');
  assert.strictEqual(postedFromText('Seller joined 3 years ago · 2 hours ago', now), '2026-12-08T08:00:00.000Z', 'skips "joined 3 years ago"');
  assert.strictEqual(postedFromText('Reg Date 01-Mar-2020', now), null, 'registration date is not a posted date');
  // Each card only reads its own text, not the next car's.
  const html = `<a href="/used-cars/info/a-1000001">Car A</a><span>$50,000</span>
    <a href="/used-cars/info/b-1000002">Car B</a><span>$60,000</span><span>Posted on 01-Dec-2026</span>`;
  const list = listingsFromLinks(html, 'sgcarmart', 'https://www.sgcarmart.com/', /\/used-cars\/info\/[a-z0-9-]*?-(\d{5,})\/?/);
  assert.strictEqual(list[0].postedAt, null);
  assert.strictEqual(list[1].postedAt, '2026-12-01T00:00:00.000Z');
});
