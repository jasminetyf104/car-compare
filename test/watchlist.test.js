const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Watchlist, matches, describe } = require('../lib/watchlist');
const { sendAlert } = require('../lib/notify');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-w-')), 'watchlist.json');
const yearsAgo = (y) => new Date(Date.now() - y * 365.25 * 864e5).toISOString().slice(0, 10);
const car = (id, price, extra = {}) => ({ id, source: 'sgcarmart', title: 'Honda Vezel 1.5A X', url: 'https://x/' + id, price, mileage: 50000, regDate: yearsAgo(4), coeYearsLeft: 6, engineCc: 1496, omv: 19800, ...extra });

test('rules: model words, price, mileage, COE, reg year, monthly', () => {
  const w = { q: 'honda vezel', maxPrice: 80000, maxMileage: 80000, minCoeYears: 4, minRegYear: 2020 };
  assert.ok(matches(w, car('a', 75000)));
  assert.ok(!matches(w, car('b', 85000)));
  assert.ok(!matches(w, car('c', 75000, { title: 'Honda Jazz 1.5A' })));
  assert.ok(!matches(w, car('d', 75000, { mileage: 120000 })));
  assert.ok(!matches(w, car('e', 75000, { coeYearsLeft: 2 })));
  assert.ok(!matches(w, car('f', 75000, { regDate: '2018-05-01' })));
  assert.ok(matches({ q: 'vezel', maxMonthly: 1000 }, car('g', 75000)));     // ~S$840 instalment
  assert.ok(!matches({ q: 'vezel', maxMonthly: 700 }, car('h', 75000)));
  assert.match(describe(w), /under S\$80,000 · under 80,000 km · 4\+ yrs COE · reg 2020 or later/);
});

test('first check summarises; later checks alert new cars and price drops only', () => {
  const wl = new Watchlist(tmp());
  const w = wl.add({ q: 'Honda Vezel', maxPrice: 80000 });
  const a1 = wl.evaluate([car('1', 70000), car('2', 78000)], { watchIds: [w.id], fullCheck: true });
  assert.deepStrictEqual(a1.map((a) => a.kind), ['start']);
  assert.match(a1[0].body, /2 cars match/);

  const a2 = wl.evaluate([car('1', 70000), car('2', 78000)], { fullCheck: true });
  assert.strictEqual(a2.length, 0); // nothing changed

  const a3 = wl.evaluate([car('1', 66000), car('2', 78000), car('3', 72000), car('4', 90000)], { fullCheck: true });
  assert.deepStrictEqual(a3.map((a) => a.kind).sort(), ['drop', 'new']);
  assert.match(a3.find((a) => a.kind === 'drop').body, /S\$70,000 → S\$66,000/);
  assert.strictEqual(a3.find((a) => a.kind === 'new').cars.length, 1); // car 4 is over budget
  assert.strictEqual(wl.unread(), 3);
  wl.markRead();
  assert.strictEqual(wl.unread(), 0);
});

test('changing the rules starts the watch fresh (no flood of old cars)', () => {
  const wl = new Watchlist(tmp());
  const w = wl.add({ q: 'Vezel', maxPrice: 70000 });
  wl.evaluate([car('1', 65000)], { fullCheck: true });
  wl.update(w.id, { maxPrice: 90000 });
  const a = wl.evaluate([car('1', 65000), car('2', 85000)], { fullCheck: true });
  assert.deepStrictEqual(a.map((x) => x.kind), ['start']);
  wl.update(w.id, { everyHours: 12 }); // schedule only: keeps its memory
  assert.strictEqual(wl.evaluate([car('1', 65000), car('2', 85000)], { fullCheck: true }).length, 0);
});

test('watches come due on their own schedule; ntfy topic is random', () => {
  const wl = new Watchlist(tmp());
  const w = wl.add({ q: 'Vezel', everyHours: 6 });
  assert.strictEqual(wl.due().length, 1);
  wl.evaluate([], { fullCheck: true });
  assert.strictEqual(wl.due().length, 0);
  assert.strictEqual(wl.due(Date.now() + 6.1 * 3600e3).length, 1);
  assert.match(wl.getNotify().ntfyTopic, /^carcompare-[a-f0-9]{16}$/);
});

test('telegram token is never sent back in full', () => {
  const wl = new Watchlist(tmp());
  wl.setNotify({ telegramToken: '123456:ABCDEFsecret', telegramChatId: '42' });
  assert.strictEqual(wl.getNotify().telegramToken, '••••cret');
  wl.setNotify({ telegramToken: '••••cret' }); // saving the masked value keeps the real one
  assert.strictEqual(wl.getNotify({ reveal: true }).telegramToken, '123456:ABCDEFsecret');
});

test('ntfy and telegram messages', async () => {
  const calls = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, status: 200 };
  };
  try {
    const alert = { kind: 'drop', title: 'Price drop: Vezel', body: 'Honda Vezel: S$70,000 → S$66,000', cars: [{ title: 'Honda Vezel', url: 'https://www.sgcarmart.com/x', image: 'https://img/x.jpg' }] };
    const out = await sendAlert({ ntfyEnabled: true, ntfyServer: 'https://ntfy.sh', ntfyTopic: 'carcompare-abc', telegramEnabled: true, telegramToken: 'T', telegramChatId: '42' }, alert, 'http://192.168.1.5:3000');
    assert.deepStrictEqual(out, { ntfy: 'ok', telegram: 'ok' });
    const ntfy = calls.find((c) => c.url === 'https://ntfy.sh').body;
    assert.strictEqual(ntfy.topic, 'carcompare-abc');
    assert.strictEqual(ntfy.click, 'https://www.sgcarmart.com/x');
    assert.strictEqual(ntfy.attach, 'https://img/x.jpg');
    const tg = calls.find((c) => c.url.includes('api.telegram.org/botT/sendMessage')).body;
    assert.strictEqual(tg.chat_id, '42');
    assert.match(tg.text, /Price drop: Vezel[\s\S]*https:\/\/www\.sgcarmart\.com\/x/);
  } finally {
    global.fetch = realFetch;
  }
});

test('a check where no site answered is recorded as a failure, not "nothing matches"', () => {
  const wl = new Watchlist(tmp());
  const w = wl.add({ q: 'Vezel' });
  wl.noteFailure(w.id, 'No site could be reached');
  assert.strictEqual(wl.alerts().length, 0);
  assert.strictEqual(wl.due().length, 0); // waits for its next slot
  assert.strictEqual(wl.get(w.id).initialized, false); // first real check will still summarise
});
