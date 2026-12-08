const test = require('node:test');
const assert = require('node:assert');
const F = require('../public/filters');

const car = (title, extra = {}) => ({ id: title, title, price: 60000, ...extra });
const names = (list, f) => list.filter((l) => F.passes(l, f)).map((l) => l.title);

const cars = [
  car('Honda Vezel 1.5G CVT', { engineCc: 1496, mileage: 40000, coeYearsLeft: 7, regDate: '2023-02-02' }),
  car('Toyota Sienta Hybrid 1.5A G', { mileage: 90000, coeYearsLeft: 3, regDate: '2019-05-01' }),
  car('BYD Atto 3 Extended Range', { mileage: 20000, coeYearsLeft: 8, regDate: '2024-01-01' }),
  car('Toyota Alphard 2.5A SC', { mileage: 60000, coeYearsLeft: 5, regDate: '2021-01-01' }),
  car('Honda Fit 1.3 G F-Package', { engineCc: 1317, mileage: 70000, coeYearsLeft: 4, regDate: '2020-01-01' }),
  car('Mercedes-Benz E200 Avantgarde', { mileage: 50000, coeYearsLeft: 6, regDate: '2022-01-01' }),
  car('Toyota Corolla Altis 1.6M Classic', { mileage: 120000, coeYearsLeft: 1, regDate: '2016-01-01' }),
  car('Nissan Serena e-Power Welcab wheelchair', { mileage: 30000, coeYearsLeft: 7, regDate: '2023-01-01' }),
];

test('power: electric and hybrid from model, title or fuel type', () => {
  assert.deepStrictEqual(names(cars, { power: ['Electric'] }), ['BYD Atto 3 Extended Range']);
  assert.deepStrictEqual(names(cars, { power: ['Hybrid'] }), ['Toyota Sienta Hybrid 1.5A G', 'Nissan Serena e-Power Welcab wheelchair']);
  assert.strictEqual(F.traitsOf(car('Kia Niro', { fuelType: 'Petrol-Electric' })).power, 'Hybrid');
});

test('fuel efficient: EV, hybrid, 17+ km/L or small engine', () => {
  assert.deepStrictEqual(names(cars, { needs: ['efficient'] }), ['Toyota Sienta Hybrid 1.5A G', 'BYD Atto 3 Extended Range', 'Honda Fit 1.3 G F-Package', 'Nissan Serena e-Power Welcab wheelchair']);
  assert.ok(F.passes(car('Toyota Vios 1.5A', { fuelEconomy: 18.5 }), { needs: ['efficient'] }));
});

test('large boot, 7 seats, wheelchair friendly, easy to park', () => {
  assert.deepStrictEqual(names(cars, { needs: ['bigBoot'] }), ['Toyota Sienta Hybrid 1.5A G', 'BYD Atto 3 Extended Range', 'Toyota Alphard 2.5A SC', 'Mercedes-Benz E200 Avantgarde', 'Nissan Serena e-Power Welcab wheelchair']);
  assert.deepStrictEqual(names(cars, { needs: ['sevenSeats'] }), ['Toyota Sienta Hybrid 1.5A G', 'Toyota Alphard 2.5A SC', 'Nissan Serena e-Power Welcab wheelchair']);
  assert.deepStrictEqual(names(cars, { needs: ['wheelchair'] }), ['Toyota Sienta Hybrid 1.5A G', 'Toyota Alphard 2.5A SC', 'Nissan Serena e-Power Welcab wheelchair']);
  assert.ok(F.traitsOf(cars[7]).wheelchairMentioned);
  assert.deepStrictEqual(names(cars, { needs: ['easyPark'] }), ['Honda Vezel 1.5G CVT', 'Honda Fit 1.3 G F-Package']);
});

test('body, gearbox, mileage, COE and year; filters combine', () => {
  assert.deepStrictEqual(names(cars, { body: ['MPV'] }), ['Toyota Sienta Hybrid 1.5A G', 'Toyota Alphard 2.5A SC', 'Nissan Serena e-Power Welcab wheelchair']);
  assert.ok(!names(cars, { autoOnly: true }).includes('Toyota Corolla Altis 1.6M Classic'));
  assert.deepStrictEqual(names(cars, { body: ['MPV'], minCoeYears: 4, maxMileage: 70000 }), ['Toyota Alphard 2.5A SC', 'Nissan Serena e-Power Welcab wheelchair']);
  assert.deepStrictEqual(names(cars, { minRegYear: 2023 }), ['Honda Vezel 1.5G CVT', 'BYD Atto 3 Extended Range', 'Nissan Serena e-Power Welcab wheelchair']);
  assert.strictEqual(F.count(F.clean({ power: ['Hybrid', 'Nope'], needs: ['bigBoot'], autoOnly: true })), 3);
  assert.deepStrictEqual(F.chips({ needs: ['wheelchair'], minCoeYears: 5 }).map((c) => c.label), ['Wheelchair friendly', '5+ yrs COE']);
});

test('watches apply filters too', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { Watchlist, matches, describe } = require('../lib/watchlist');
  const wl = new Watchlist(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-f-')), 'w.json'));
  const w = wl.add({ q: 'Toyota', filters: { needs: ['wheelchair'], power: ['Hybrid'] } });
  assert.ok(matches(w, car('Toyota Sienta Hybrid 1.5A G')));
  assert.ok(!matches(w, car('Toyota Alphard 2.5A SC'))); // wheelchair friendly but not hybrid
  assert.ok(!matches(w, car('Toyota Corolla Altis Hybrid'))); // hybrid but no sliding doors
  assert.match(describe(w), /Hybrid · Wheelchair friendly/);
});

test('details a listing does not state never hide it', () => {
  const unknown = car('Mystery Motors Roadster 2.0', {}); // model not in our list, nothing stated
  for (const f of [{ power: ['Electric'] }, { body: ['MPV'] }, { needs: ['bigBoot', 'wheelchair', 'sevenSeats', 'easyPark', 'efficient'] }, { autoOnly: true }, { maxMileage: 50000, minCoeYears: 5, minRegYear: 2022, maxOwners: 1 }]) {
    assert.ok(F.passes(unknown, f), JSON.stringify(f));
  }
  assert.deepStrictEqual(F.unconfirmed(unknown, { maxOwners: 1, needs: ['bigBoot'] }), ['large boot', 'owners']);
  // but a known mismatch is still hidden
  assert.ok(!F.passes(car('Honda Fit 1.3 G', { owners: 3 }), { maxOwners: 2 }));
  assert.ok(!F.passes(car('Honda Fit 1.3 G'), { needs: ['bigBoot'] }));
  assert.ok(!F.passes(car('Toyota Corolla Altis 1.6M'), { autoOnly: true }));
  // SUV of unknown size: large boot can't be ruled out
  assert.ok(F.passes(car('Mystery SUV', { vehicleType: 'SUV' }), { needs: ['bigBoot'] }));
});

test('number of owners', () => {
  const list = [car('Honda Vezel', { owners: 1 }), car('Honda Jazz', { owners: 2 }), car('Honda Civic', { owners: 4 }), car('Honda City')];
  assert.deepStrictEqual(names(list, { maxOwners: 1 }), ['Honda Vezel', 'Honda City']);
  assert.deepStrictEqual(names(list, { maxOwners: 2 }), ['Honda Vezel', 'Honda Jazz', 'Honda City']);
  assert.deepStrictEqual(F.chips({ maxOwners: 1 }).map((c) => c.label), ['1 owner only']);
});
