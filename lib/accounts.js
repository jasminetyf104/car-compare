// Accounts: email + password sign-in, invite-only sign-up, cookie sessions.
// Uses only Node's built-in crypto. Stored in <data>/users.json:
//   users:    [{ id, email, name, salt, hash, admin, createdAt, lastSeenAt }]
//   invites:  [{ code, note, createdBy, createdAt, usedBy, usedAt }]
//   sessions: { sha256(token): { uid, createdAt, expiresAt } }   (the raw token only lives in the cookie)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SESSION_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
const MIN_PASSWORD = 8;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newId = () => crypto.randomBytes(6).toString('hex');
const normEmail = (e) => String(e || '').trim().toLowerCase();

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }).toString('hex');
  return { salt, hash };
}

function samePassword(password, user) {
  const { hash } = hashPassword(password, user.salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Easy to read aloud or type on a phone: no 0/O or 1/I/L.
function inviteCode() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  const s = [...bytes].map((b) => abc[b % abc.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

// A temporary password an admin can read out to a friend.
function tempPassword() {
  const words = ['coe', 'parf', 'omv', 'road', 'plate', 'gear', 'wheel', 'brake', 'diesel', 'hybrid', 'sedan', 'hatch', 'turbo', 'clutch', 'mirror', 'bonnet'];
  const pick = () => words[crypto.randomInt(words.length)];
  return `${pick()}-${pick()}-${crypto.randomInt(100, 1000)}`;
}

class AccountError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

class Accounts {
  constructor(file, { setupCode = null } = {}) {
    this.file = file;
    this.setupCode = setupCode ? String(setupCode).trim() : null;
    this.data = { users: [], invites: [], sessions: {} };
    try {
      this.data = { users: [], invites: [], sessions: {}, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch {}
    this.failures = new Map(); // ip, or 'email:…' -> [timestamps] of failed sign-ins
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  get needsSetup() {
    return this.data.users.length === 0;
  }

  publicUser(u) {
    return u && { id: u.id, email: u.email, name: u.name, admin: !!u.admin, createdAt: u.createdAt, lastSeenAt: u.lastSeenAt || null };
  }

  userById(id) {
    return this.data.users.find((u) => u.id === id) || null;
  }

  // ---------- sign-up / sign-in ----------

  signUp({ email, password, name, invite }, now = Date.now()) {
    email = normEmail(email);
    name = String(name || '').trim().slice(0, 60);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AccountError('Enter a valid email address.');
    if (String(password || '').length < MIN_PASSWORD) throw new AccountError(`Use a password of at least ${MIN_PASSWORD} characters.`);
    if (this.data.users.some((u) => u.email === email)) throw new AccountError('There is already an account with that email. Sign in instead.', 409);
    const code = String(invite || '').trim().toUpperCase();
    const first = this.needsSetup;
    let inv = null;
    if (first) {
      // The first account becomes the admin. On a public server, SETUP_CODE stops a stranger getting there first.
      if (this.setupCode && code !== this.setupCode.toUpperCase()) throw new AccountError('Enter the setup code from your server settings (SETUP_CODE).', 403);
    } else {
      inv = this.data.invites.find((i) => i.code === code && !i.usedBy);
      if (!inv) throw new AccountError('That invite code isn’t valid or has already been used. Ask for a new one.', 403);
    }
    const user = { id: newId(), email, name: name || email.split('@')[0], ...hashPassword(password), admin: first, createdAt: now };
    this.data.users.push(user);
    if (inv) Object.assign(inv, { usedBy: user.id, usedAt: now });
    this.save();
    return { user, first };
  }

  signIn({ email, password }, ip = '?', now = Date.now()) {
    const WINDOW = 15 * 60 * 1000;
    for (const [k, times] of this.failures) if (now - times[times.length - 1] >= WINDOW) this.failures.delete(k);
    const recentFor = (k) => (this.failures.get(k) || []).filter((t) => now - t < WINDOW);
    // Counted per place, and (more loosely) per account, so changing address doesn't allow endless guesses.
    const mailKey = 'email:' + normEmail(email);
    const recent = recentFor(ip);
    const recentMail = recentFor(mailKey);
    if (recent.length >= 10 || recentMail.length >= 30) throw new AccountError('Too many tries. Wait 15 minutes and try again.', 429);
    const user = this.data.users.find((u) => u.email === normEmail(email));
    if (!user || !samePassword(password, user)) {
      recent.push(now);
      this.failures.set(ip, recent);
      this.failures.set(mailKey, [...recentMail, now]);
      throw new AccountError('That email and password don’t match.', 401);
    }
    this.failures.delete(ip);
    this.failures.delete(mailKey);
    return user;
  }

  // ---------- sessions ----------

  startSession(uid, now = Date.now()) {
    const token = crypto.randomBytes(32).toString('base64url');
    this.pruneSessions(now);
    this.data.sessions[sha(token)] = { uid, createdAt: now, expiresAt: now + SESSION_DAYS * DAY };
    this.save();
    return token;
  }

  userForToken(token, now = Date.now()) {
    if (!token) return null;
    const s = this.data.sessions[sha(token)];
    if (!s || s.expiresAt < now) return null;
    const user = this.userById(s.uid);
    if (!user) return null;
    // Note activity at most hourly so the file isn't rewritten on every request.
    if (!user.lastSeenAt || now - user.lastSeenAt > 60 * 60 * 1000) {
      user.lastSeenAt = now;
      s.expiresAt = now + SESSION_DAYS * DAY; // stay signed in while you keep using it
      this.save();
    }
    return user;
  }

  endSession(token) {
    if (token && this.data.sessions[sha(token)]) {
      delete this.data.sessions[sha(token)];
      this.save();
    }
  }

  endAllSessions(uid) {
    for (const [k, s] of Object.entries(this.data.sessions)) if (s.uid === uid) delete this.data.sessions[k];
  }

  pruneSessions(now = Date.now()) {
    for (const [k, s] of Object.entries(this.data.sessions)) if (s.expiresAt < now) delete this.data.sessions[k];
  }

  // ---------- account changes ----------

  // Signs you out on every other device; `keepToken` is the one you're using now.
  changePassword(uid, current, next, keepToken = null) {
    const user = this.userById(uid);
    if (!user || !samePassword(current, user)) throw new AccountError('Your current password isn’t right.', 401);
    if (String(next || '').length < MIN_PASSWORD) throw new AccountError(`Use a password of at least ${MIN_PASSWORD} characters.`);
    Object.assign(user, hashPassword(next));
    const keep = keepToken ? sha(keepToken) : null;
    for (const [k, s] of Object.entries(this.data.sessions)) if (s.uid === uid && k !== keep) delete this.data.sessions[k];
    this.save();
  }

  updateProfile(uid, { name }) {
    const user = this.userById(uid);
    if (name != null) user.name = String(name).trim().slice(0, 60) || user.name;
    this.save();
    return user;
  }

  // ---------- admin ----------

  createInvite(byUid, note = '', now = Date.now()) {
    const inv = { code: inviteCode(), note: String(note || '').trim().slice(0, 60), createdBy: byUid, createdAt: now, usedBy: null, usedAt: null };
    this.data.invites.push(inv);
    this.save();
    return inv;
  }

  deleteInvite(code) {
    this.data.invites = this.data.invites.filter((i) => i.code !== code || i.usedBy);
    this.save();
  }

  // Returns a temporary password to pass on; signs the person out everywhere.
  resetPassword(uid) {
    const user = this.userById(uid);
    if (!user) throw new AccountError('No such person.', 404);
    const pw = tempPassword();
    Object.assign(user, hashPassword(pw));
    this.endAllSessions(uid);
    this.save();
    return pw;
  }

  removeUser(uid, byUid) {
    if (uid === byUid) throw new AccountError('You can’t remove your own account here.');
    const user = this.userById(uid);
    if (!user) throw new AccountError('No such person.', 404);
    this.data.users = this.data.users.filter((u) => u.id !== uid);
    this.endAllSessions(uid);
    this.save();
    return user;
  }

  setAdmin(uid, admin, byUid) {
    if (uid === byUid && !admin) throw new AccountError('You can’t remove your own admin rights.');
    const user = this.userById(uid);
    if (!user) throw new AccountError('No such person.', 404);
    user.admin = !!admin;
    this.save();
    return user;
  }

  overview() {
    const names = Object.fromEntries(this.data.users.map((u) => [u.id, u.name]));
    return {
      users: this.data.users.map((u) => this.publicUser(u)).sort((a, b) => a.createdAt - b.createdAt),
      invites: this.data.invites
        .map((i) => ({ ...i, usedByName: i.usedBy ? names[i.usedBy] || 'Removed account' : null }))
        .sort((a, b) => b.createdAt - a.createdAt),
    };
  }
}

// ---------- cookies ----------
const COOKIE = 'cc_session';

function readCookie(req, name = COOKIE) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function sessionCookie(token, { secure = false, clear = false } = {}) {
  return [
    `${COOKIE}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    secure && 'Secure',
    `Max-Age=${clear ? 0 : SESSION_DAYS * 24 * 60 * 60}`,
  ]
    .filter(Boolean)
    .join('; ');
}

module.exports = { Accounts, AccountError, readCookie, sessionCookie, hashPassword, inviteCode, MIN_PASSWORD, COOKIE };
