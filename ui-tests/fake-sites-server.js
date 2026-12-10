// Runs the real app with sgcarmart, Carousell and data.gov.sg replaced by fake pages, so the phone UI
// tests are repeatable and never touch the real sites. Usage: PORT=3988 node ui-tests/fake-sites-server.js
// The fake pages copy the shapes the app reads (sgcarmart's data stream, Carousell's initialState), with
// made-up cars chosen to hit awkward cases: long names, no photo, COE ending, renewed COE, EVs.

const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'cc-ui-'));
process.env.ACCOUNTS = process.env.ACCOUNTS || 'on';
process.env.SETUP_CODE = process.env.SETUP_CODE || 'ui-test';

const yearsAgo = (y) => {
  const d = new Date(Date.now() - y * 365.25 * 864e5);
  return `${String(d.getUTCDate()).padStart(2, '0')}-${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}-${d.getUTCFullYear()}`;
};
const coe = (years) => (years < 1 ? `${Math.round(years * 12)}m` : `${Math.floor(years)}y ${Math.round((years % 1) * 12)}m`);
const today = yearsAgo(0);

const SG_CARS = [
  { car_model: 'Honda Vezel 1.5X Honda Sensing', price: 96800, depreciation: 14010, age: 3.2, mileage: 42000, owners: '1 Owner', type: 'SUV', fuel: 'Petrol', cc: '1,496 cc' },
  { car_model: 'Honda Vezel 1.5 e:HEV RS Hybrid', price: 128800, depreciation: 15900, age: 1.6, mileage: 18000, owners: '1 Owner', type: 'SUV', fuel: 'Petrol-Electric', cc: '1,496 cc' },
  { car_model: 'Mercedes-Benz GLC-Class GLC300 4MATIC Coupe AMG Line Premium Plus Panoramic Sunroof (OPC)', price: 248888, depreciation: 31120, age: 2.4, mileage: 26000, owners: '1 Owner', type: 'SUV', fuel: 'Petrol', cc: '1,999 cc' },
  { car_model: 'Toyota Sienta Hybrid 1.5A G', price: 78800, depreciation: 12800, age: 4.1, mileage: 61000, owners: '2 Owners', type: 'MPV', fuel: 'Petrol-Electric', cc: '1,496 cc' },
  { car_model: 'Subaru Impreza 4D 1.6i-S', price: 14500, depreciation: 10850, age: 9.3, coeLeft: 0.67, mileage: 130000, owners: '4 Owners', type: 'Sedan', fuel: 'Petrol', cc: '1,600 cc' },
  { car_model: 'Subaru Impreza 5D 2.0A S-GT (COE till 11/2028)', price: 28000, depreciation: 14170, age: 18, coeLeft: 1.92, mileage: 'N.A.', owners: '5 Owners', type: 'Hatchback', fuel: 'Petrol', cc: '1,994 cc' },
  { car_model: 'BYD Atto 3 Electric Extended Range', price: 118000, depreciation: 15200, age: 2.6, mileage: 28000, owners: '1 Owner', type: 'SUV', fuel: 'Electric', cc: 'N.A.', noImage: true },
  { car_model: 'Honda Fit 1.3A G F-Package', price: 58800, depreciation: 13300, age: 7.9, mileage: 88000, owners: '3 Owners', type: 'Hatchback', fuel: 'Petrol', cc: '1,317 cc' },
];

function sgcarmartPage(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const cars = SG_CARS.map((c, i) => ({ ...c, id: 1500001 + i })).filter((c) => words.every((w) => c.car_model.toLowerCase().includes(w) || (w === 'merc' && /mercedes/i.test(c.car_model))));
  const lines = cars.map((c, i) =>
    `${(0x8a0 + i).toString(16)}:${JSON.stringify({
      id: c.id,
      link: `https://www.sgcarmart.com/used-cars/info/${c.car_model.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${c.id}/?dl=1`,
      car_model: c.car_model,
      price: c.price,
      depreciation: c.depreciation,
      registration_date: yearsAgo(c.age),
      engine_capacity: c.cc,
      date: today,
      type: c.type,
      mileage: c.mileage,
      fuel_type: c.fuel,
      transmission: 'Auto',
      owners: c.owners,
      image: c.noImage ? null : `https://i.i-sgcm.com/cars_used/test/${c.id}_1.jpg`,
      coeLeft: coe(c.coeLeft ?? 10 - c.age),
    })}`
  );
  lines.push(`m:{"current_page":1,"from":1,"last_page":1,"per_page":100,"to":${cars.length},"total":${cars.length}}`);
  const stream = lines.join('\n') + '\n';
  return `<html><body><div id="__next"></div><script>self.__next_f.push([1,${JSON.stringify(stream)}])</script></body></html>`;
}

const CS_CARS = [
  { title: 'Honda Vezel 1.5X (A) good condition, 1 owner', price: 'S$92,000', age: 3.5 },
  { title: 'Subaru Impreza 2.0R hatchback, renewed COE', price: 'S$28,000', age: 17 },
  { title: 'Toyota Sienta 1.5 G hybrid 7 seater', price: 'S$76,500', age: 4.4 },
  { title: 'Honda Fit 1.3 G', price: 'S$55,000', age: 8.2 },
];
function carousellPage(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const cards = CS_CARS.map((c, i) => ({ id: String(1400000001 + i), title: c.title, price: c.price, description: `Registered ${yearsAgo(c.age)}`, time_created: new Date(Date.now() - (i + 1) * 86400000).toISOString() }))
    .filter((c) => words.every((w) => c.title.toLowerCase().includes(w)));
  return `<html><script>window.initialState = ${JSON.stringify({ cards })};</script></html>`;
}

function coeData() {
  const records = [];
  const now = new Date();
  for (let m = 24; m >= 1; m--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - m, 1));
    const month = d.toISOString().slice(0, 7);
    for (const round of [1, 2])
      for (const [cat, base] of [['A', 95000], ['B', 110000], ['E', 112000]])
        records.push({ month, bidding_no: String(round), vehicle_class: `Category ${cat}`, premium: String(base + m * 500 + round * 300), quota: '1000', bids_received: '1500' });
  }
  return { result: { records } };
}

const ok = (body, type = 'text/html') => new Response(body, { status: 200, headers: { 'Content-Type': type } });
global.fetch = async (url) => {
  const u = new URL(String(url));
  await new Promise((r) => setTimeout(r, u.hostname.includes('carousell') ? 600 : 200)); // sites answer at different speeds
  if (u.hostname.endsWith('sgcarmart.com')) return ok(sgcarmartPage(u.searchParams.get('q') || ''));
  if (u.hostname.endsWith('carousell.sg')) return ok(carousellPage(decodeURIComponent(u.pathname.split('/search/')[1] || '').replace(/\/$/, '')));
  if (u.hostname === 'data.gov.sg') return ok(JSON.stringify(coeData()), 'application/json');
  return new Response('not found', { status: 404 });
};

const { server } = require('../server');
const port = Number(process.env.PORT || 3988);
server.listen(port, '127.0.0.1', () => console.log(`fake-sites app on http://127.0.0.1:${port} (data: ${process.env.DATA_DIR})`));
