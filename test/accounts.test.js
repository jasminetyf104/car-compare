// Sign-up, sign-in and keeping each person's data separate, through the real HTTP API.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-acc-'));
// Data saved before accounts were switched on: the first account should take it over.
fs.writeFileSync(path.join(dir, 'shortlist.json'), JSON.stringify([{ id: 'manual:old', title: 'Old Mac car', price: 50000 }]));
process.env.DATA_DIR = dir;
process.env.ACCOUNTS = 'on';
process.env.SETUP_CODE = 'first-run';

const { server, accounts } = require('../server');
let base;
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${server.address().port}`), r()))));
test.after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// A tiny browser: keeps its own cookie.
function browser() {
  let cookie = '';
  return async (method, p, body, headers = {}) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null), setCookie: set };
  };
}

test('accounts: setup, invites, sign-in, separate lists, admin tools', async () => {
  const admin = browser();
  const friend = browser();
  const stranger = browser();

  let r = await admin('GET', '/api/me');
  assert.deepStrictEqual([r.body.accounts, r.body.needsSetup, r.body.user], [true, true, null]);
  assert.strictEqual((await admin('GET', '/api/shortlist')).status, 401, 'data needs sign-in');
  assert.strictEqual((await admin('GET', '/healthz')).status, 200);

  // First account needs the setup code, then becomes admin and inherits the old data.
  r = await admin('POST', '/api/signup', { email: 'Jas@Example.com', password: 'longenough', name: 'Jasmine', invite: 'wrong' });
  assert.strictEqual(r.status, 403);
  r = await admin('POST', '/api/signup', { email: 'Jas@Example.com', password: 'longenough', name: 'Jasmine', invite: 'FIRST-RUN' });
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.user.admin && r.body.first);
  assert.match(r.setCookie, /HttpOnly/);
  assert.match(r.setCookie, /SameSite=Lax/);
  assert.deepStrictEqual((await admin('GET', '/api/shortlist')).body.map((c) => c.title), ['Old Mac car']);

  // Without an invite nobody else can join.
  r = await stranger('POST', '/api/signup', { email: 'x@y.co', password: 'longenough' });
  assert.strictEqual(r.status, 403);

  const inv = (await admin('POST', '/api/admin/invites', { note: 'For Ben' })).body;
  assert.match(inv.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.strictEqual((await friend('POST', '/api/admin/invites', {})).status, 401);
  r = await friend('POST', '/api/signup', { email: 'ben@example.com', password: 'short', invite: inv.code });
  assert.strictEqual(r.status, 400, 'short password refused');
  r = await friend('POST', '/api/signup', { email: 'ben@example.com', password: 'benpassword', name: 'Ben', invite: inv.code.toLowerCase() });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.user.admin, false);
  r = await stranger('POST', '/api/signup', { email: 'z@y.co', password: 'longenough', invite: inv.code });
  assert.strictEqual(r.status, 403, 'an invite works once');

  // Each person has their own compare list, watchlist and saved searches.
  await friend('POST', '/api/shortlist', { title: 'Ben’s Vezel', price: 90000 });
  assert.deepStrictEqual((await friend('GET', '/api/shortlist')).body.map((c) => c.title), ['Ben’s Vezel']);
  assert.deepStrictEqual((await admin('GET', '/api/shortlist')).body.map((c) => c.title), ['Old Mac car']);
  await friend('POST', '/api/searches', { q: 'honda vezel', sources: ['sgcarmart'] });
  assert.strictEqual((await friend('GET', '/api/searches')).body.length, 1);
  assert.strictEqual((await admin('GET', '/api/searches')).body.length, 0);
  const benTopic = (await friend('GET', '/api/notify')).body.ntfyTopic;
  assert.notStrictEqual(benTopic, (await admin('GET', '/api/notify')).body.ntfyTopic, 'each person gets a private ntfy topic');
  assert.strictEqual((await friend('GET', '/api/admin')).status, 403, 'friends are not admins');

  // Sign out, wrong password, sign back in.
  await friend('POST', '/api/logout');
  assert.strictEqual((await friend('GET', '/api/shortlist')).status, 401);
  assert.strictEqual((await friend('POST', '/api/login', { email: 'ben@example.com', password: 'nope-nope' })).status, 401);
  assert.strictEqual((await friend('POST', '/api/login', { email: 'BEN@example.com', password: 'benpassword' })).status, 200);

  // Admin resets Ben's password: old sessions end, the temporary one works.
  const ben = (await admin('GET', '/api/admin')).body.users.find((u) => u.email === 'ben@example.com');
  const temp = (await admin('POST', `/api/admin/users/${ben.id}/reset`)).body.password;
  assert.match(temp, /^[a-z]+-[a-z]+-\d{3}$/);
  assert.strictEqual((await friend('GET', '/api/shortlist')).status, 401, 'reset signs Ben out');
  assert.strictEqual((await friend('POST', '/api/login', { email: 'ben@example.com', password: temp })).status, 200);
  assert.strictEqual((await friend('POST', '/api/password', { current: temp, next: 'newbenpass' })).status, 200);

  // Other sites can't post with your cookie.
  assert.strictEqual((await admin('POST', '/api/shortlist', { title: 'x' }, { Origin: 'https://evil.example' })).status, 403);

  // Removing Ben deletes his data and his saved searches.
  assert.strictEqual((await admin('DELETE', `/api/admin/users/${ben.id}`)).status, 200);
  assert.ok(!fs.existsSync(path.join(dir, 'users', ben.id)));
  assert.strictEqual(accounts.data.users.length, 1);
  assert.strictEqual(Object.values(require('../server').history.data.searches).filter((s) => s.saved).length, 0);

  // The password file never holds a password or a raw session token.
  const raw = fs.readFileSync(path.join(dir, 'users.json'), 'utf8');
  assert.ok(!raw.includes('longenough') && !raw.includes('newbenpass'));
});

test('too many wrong passwords from one place are slowed down', async () => {
  const b = browser();
  let last;
  for (let i = 0; i < 11; i++) last = await b('POST', '/api/login', { email: 'jas@example.com', password: 'wrong-' + i });
  assert.strictEqual(last.status, 429);
});
