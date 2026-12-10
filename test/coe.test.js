// Cars near or past the end of their COE: loans, depreciation and the monthly budget.
const test = require('node:test');
const assert = require('node:assert');
const CarCosts = require('../public/costs');
const { finalize } = require('../lib/normalize');

const yearsAgo = (y) => new Date(Date.now() - y * 365.25 * 864e5).toISOString().slice(0, 10);

test('loan runs only as long as the COE, counted in months', () => {
  const car = { price: 40000, regDate: yearsAgo(8.1), coeYearsLeft: 1 + 11 / 12 + 0.01 };
  const l = CarCosts.loan(car, CarCosts.DEFAULTS);
  assert.strictEqual(l.months, 23, '1y 11m left allows 23 months, not "1 year"');
  assert.ok(Math.abs(l.monthly - Math.round((l.principal + l.interestTotal) / 23)) <= 1);
});

test('under a year of COE, expired, or renewed with no end date: pay in full, not "$0 a month"', () => {
  const s = CarCosts.DEFAULTS;
  for (const car of [
    { price: 14500, regDate: yearsAgo(9.3), coeYearsLeft: 8 / 12 }, // 8 months left
    { price: 9000, regDate: yearsAgo(10.05), coeYearsLeft: 0 }, // expired
    { price: 28000, regDate: yearsAgo(17), coeYearsLeft: null }, // renewed, end not stated
  ]) {
    const b = CarCosts.monthlyBudget(car, s, true);
    assert.ok(b.cashOnly, JSON.stringify(car));
    assert.strictEqual(b.total, null, 'no monthly figure, so it never looks like the cheapest car');
    assert.match(b.reason, /paying in full/);
  }
  assert.strictEqual(CarCosts.coeStatus({ regDate: yearsAgo(9.3), coeYearsLeft: 0.67 }).state, 'ending');
  assert.strictEqual(CarCosts.coeStatus({ regDate: yearsAgo(17), coeYearsLeft: null }).state, 'unknown');
});

test('renewed COE: a stated end date is used; otherwise it is unknown, not "0 left"', () => {
  const stated = finalize({ id: 'x:1', source: 'x', title: 'Subaru Impreza 5D 2.0A S-GT (COE till 11/2030)', price: 28000, regDate: '2008-12-23' });
  assert.ok(stated.coeYearsLeft > 3.5 && stated.coeYearsLeft < 4.2);
  assert.ok(stated.depreciation > 0, 'depreciation over the renewed COE');
  const unstated = finalize({ id: 'x:2', source: 'x', title: 'Subaru Impreza 2.0R', price: 28000, regDate: '2008-12-23' });
  assert.strictEqual(unstated.coeYearsLeft, null);
  assert.strictEqual(unstated.depreciation, null, 'no made-up depreciation');
  const young = finalize({ id: 'x:3', source: 'x', title: 'Honda Fit', price: 50000, regDate: yearsAgo(3) });
  assert.ok(young.coeAssumed && young.coeYearsLeft > 6.9);
});
