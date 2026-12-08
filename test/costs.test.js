const test = require('node:test');
const assert = require('node:assert');
const C = require('../public/costs');

const yearsAgo = (y) => new Date(Date.now() - y * 365.25 * 864e5).toISOString().slice(0, 10);

test('road tax by engine capacity (LTA formula, annual)', () => {
  assert.strictEqual(Math.round(C.roadTaxByCc(1598)), 742);   // ~$742 for a 1.6L
  assert.strictEqual(Math.round(C.roadTaxByCc(1998)), 1210);
  assert.strictEqual(Math.round(C.roadTaxByCc(996)), 390);
  assert.strictEqual(C.roadTax({ engineCc: 1598, regDate: yearsAgo(3) }).amount, 742);
});

test('road tax: age surcharge and EVs', () => {
  const old = C.roadTax({ engineCc: 1598, regDate: yearsAgo(12.5) });
  assert.strictEqual(old.amount, Math.round(C.roadTaxByCc(1598) * 1.3));
  const ev = C.roadTax({ fuelType: 'Electric', powerKw: 150, regDate: yearsAgo(1) });
  assert.strictEqual(ev.amount, Math.round((250 + 3.75 * 120) * 0.782 * 2 + 700));
});

test('PARF schedules and caps', () => {
  assert.strictEqual(C.parfRebate(20000, '2020-01-01', 10), 10000);        // old: 50%
  assert.strictEqual(C.parfRebate(200000, '2024-01-01', 4), 60000);       // 75% capped $60k
  assert.strictEqual(C.parfRebate(40000, '2026-03-01', 10), 2000);        // new: 5%
  assert.strictEqual(C.parfRebate(200000, '2026-03-01', 4), 30000);       // new: 30% capped $30k
  assert.strictEqual(C.parfRebate(20000, '2010-01-01', 11), 0);
});

test('MAS loan limits', () => {
  const big = C.loan({ price: 100000, omv: 30000, regDate: yearsAgo(3), coeYearsLeft: 7 });
  assert.strictEqual(big.maxPct, 60);
  const small = C.loan({ price: 60000, omv: 30000, regDate: yearsAgo(4), coeYearsLeft: 6 }); // applicable OMV 18k
  assert.strictEqual(small.maxPct, 70);
  assert.strictEqual(small.years, 6); // capped by COE left
  assert.strictEqual(small.principal, 42000);
  assert.strictEqual(small.monthly, Math.round((42000 + 42000 * 0.0248 * 6) / 72));
});

test('ownership totals add up', () => {
  const o = C.ownership({ price: 80000, depreciation: 11000, engineCc: 1496, regDate: yearsAgo(4), coeYearsLeft: 6, mileage: 60000 });
  const sum = Object.values(o.yearly).reduce((a, b) => a + (b || 0), 0);
  assert.strictEqual(o.totalPerYear, Math.round(sum));
  assert.ok(Math.abs(o.kmPerYear - 15000) < 20);
  assert.ok(o.insurance.estimated && o.fuel.estimated);
});

test('monthly budget: instalment only vs with insurance + road tax', () => {
  const car = { price: 72800, omv: 19800, engineCc: 1496, regDate: yearsAgo(5), coeYearsLeft: 5 };
  const s = { ...C.DEFAULTS, insuranceOverride: 1800 };
  const loanOnly = C.monthlyBudget(car, s, false);
  const full = C.monthlyBudget(car, s, true);
  assert.strictEqual(loanOnly.total, C.loan(car, s).monthly);
  assert.strictEqual(full.insurance, 150);
  assert.strictEqual(full.roadTax, Math.round(C.roadTax(car).amount / 12));
  assert.strictEqual(full.total, loanOnly.total + 150 + full.roadTax);
});

test('price bound for a monthly budget never cuts off a car that fits', () => {
  const cap = C.maxPriceForMonthly(1500, C.DEFAULTS);
  // A car just under the cap, on the cheapest terms (60% over 7 yrs), costs <= $1,500/mth
  const m = C.monthlyBudget({ price: cap - 100, omv: 40000, regDate: yearsAgo(0.5), coeYearsLeft: 9.5 }, C.DEFAULTS).total;
  assert.ok(m <= 1500, `got ${m}`);
  assert.strictEqual(C.maxPriceForMonthly(1500, { ...C.DEFAULTS, loanPct: 0 }), null);
});

test('engine size from model name', () => {
  const { ccFromTitle } = require('../lib/normalize');
  assert.strictEqual(ccFromTitle('Honda Vezel 1.5A X'), 1500);
  assert.strictEqual(ccFromTitle('BMW 320i M Sport'), null);
});

test('maintenance by brand, age, fuel and workshop', () => {
  const m = (title, years, extra = {}, s) => C.maintenance({ title, regDate: yearsAgo(years), ...extra }, s);
  const vezel = m('Honda Vezel 1.5G', 4), bmw = m('BMW 320i', 4), oldBmw = m('BMW 320i', 9);
  assert.ok(vezel.amount >= 600 && vezel.amount <= 1100, `mainstream ${vezel.amount}`);
  assert.ok(bmw.amount > vezel.amount * 1.6, 'continental costs more');
  assert.ok(oldBmw.amount > bmw.amount, 'older costs more');
  assert.strictEqual(m('Honda Vezel', 1).parts.repairs, 0); // under warranty
  const ev = m('BYD Atto 3', 4, { fuelType: 'Electric' });
  assert.ok(ev.parts.servicing < vezel.parts.servicing && ev.parts.brakes < vezel.parts.brakes);
  assert.ok(m('BMW 320i', 4, {}, { workshop: 'dealer' }).parts.servicing > bmw.parts.servicing);
  assert.strictEqual(m('BMW 320i', 4, { maintenance: 1234 }).amount, 1234);
  assert.strictEqual(m('BMW 320i', 4, {}, { maintenanceOverride: 999 }).amount, 999);
  const o = C.ownership({ title: 'Honda Vezel 1.5G', price: 90000, depreciation: 12000, regDate: yearsAgo(4), coeYearsLeft: 6, engineCc: 1496 });
  assert.strictEqual(o.yearly.maintenance, o.maintenance.amount);
});
