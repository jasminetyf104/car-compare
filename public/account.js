// Accounts in the browser: the sign-in screen, the account sheet and the admin tools.
// Loaded before app.js; uses its helpers ($, api, esc, toast…) only after the page has loaded.

const Account = (() => {
  let me = null; // { accounts, user, needsSetup, setupCodeNeeded }
  let mode = 'signin';

  // ---------- start-up ----------
  async function boot(startApp) {
    try {
      me = await fetch('/api/me', { headers: { Accept: 'application/json' } }).then((r) => r.json());
    } catch {
      me = { accounts: false };
    }
    if (me.accounts && !me.user) return showAuth();
    if (me.user) showAccountButton();
    startApp();
  }

  // Called when the server says the session has ended.
  function signedOut() {
    if (!me?.accounts || !$('#auth').hidden) return;
    me.user = null;
    showAuth('You’ve been signed out. Please sign in again.');
  }

  // ---------- sign-in screen ----------
  const COPY = {
    signin: { title: 'Sign in', lead: '', submit: 'Sign in' },
    join: { title: 'Create your account', lead: 'Use the invite code a friend sent you. Your compare list, watchlist and alerts are your own.', submit: 'Create account' },
    setup: { title: 'Set up Car Compare', lead: 'No one has an account yet. The first account is the admin: it can invite friends and reset passwords.', submit: 'Create admin account' },
  };

  function setMode(m) {
    mode = m;
    const f = $('#auth-form');
    $('#auth-title').textContent = COPY[m].title;
    $('#auth-lead').textContent = COPY[m].lead;
    $('#auth-lead').hidden = !COPY[m].lead;
    $('#auth-submit').textContent = COPY[m].submit;
    $('.auth-switch').hidden = m === 'setup';
    $$('.auth-switch [data-mode]').forEach((b) => {
      b.setAttribute('aria-selected', b.dataset.mode === m);
      b.classList.toggle('on', b.dataset.mode === m);
    });
    $$('[data-for]', f).forEach((el) => (el.hidden = !el.dataset.for.split(' ').includes(m)));
    if (m === 'setup' && !me.setupCodeNeeded) $('#setup-code-field').hidden = true;
    f.elements.password.autocomplete = m === 'signin' ? 'current-password' : 'new-password';
    f.elements.invite.required = m === 'join';
    showError('');
  }

  function showError(msg) {
    $('#auth-error').textContent = msg;
    $('#auth-error').hidden = !msg;
  }

  function showAuth(message = '') {
    document.body.classList.add('signed-out');
    $('#auth').hidden = false;
    const invite = new URLSearchParams(location.search).get('invite');
    setMode(me.needsSetup ? 'setup' : invite ? 'join' : 'signin');
    if (invite) $('#auth-form').elements.invite.value = invite.toUpperCase();
    if (message) showError(message);
    const first = me.needsSetup || invite ? 'name' : 'email';
    setTimeout(() => $('#auth-form').elements[first].focus(), 50);
  }

  function wireAuth() {
    $$('.auth-switch [data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
    $('.pw-show').addEventListener('click', (e) => {
      const input = $('#auth-form').elements.password;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      e.currentTarget.textContent = show ? 'Hide' : 'Show';
      e.currentTarget.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
    $('#auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget.elements;
      const body = { email: f.email.value.trim(), password: f.password.value };
      if (!body.email || !body.password) return showError('Enter your email and password.');
      if (mode !== 'signin') {
        if (body.password.length < 8) return showError('Use a password of at least 8 characters.');
        body.name = f.name.value.trim();
        body.invite = mode === 'join' ? f.invite.value.trim() : f.setup.value.trim();
        if (mode === 'join' && !body.invite) return showError('Enter the invite code you were sent.');
      }
      const btn = $('#auth-submit');
      btn.disabled = true;
      const label = btn.textContent;
      btn.textContent = mode === 'signin' ? 'Signing in…' : 'Creating account…';
      try {
        const r = await fetch(mode === 'signin' ? '/api/login' : '/api/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Something went wrong. Try again.');
        // Start fresh with this person's data; drop the invite from the address.
        sessionStorage.removeItem('cc-last');
        if (data.first) sessionStorage.setItem('cc-welcome', 'admin');
        else if (mode === 'join') sessionStorage.setItem('cc-welcome', 'friend');
        location.replace(location.pathname);
      } catch (err) {
        showError(err.message);
        btn.disabled = false;
        btn.textContent = label;
      }
    });
  }

  // ---------- account button + sheet ----------
  function showAccountButton() {
    const b = $('#account-btn');
    b.hidden = false;
    $('#account-initial').textContent = (me.user.name || me.user.email).trim()[0].toUpperCase();
    b.addEventListener('click', openSheet);
    const welcome = sessionStorage.getItem('cc-welcome');
    sessionStorage.removeItem('cc-welcome');
    if (welcome === 'admin') setTimeout(() => toast('You’re the admin. Invite friends from your account.', 'Invite', openSheet, 6000), 600);
    if (welcome === 'friend') setTimeout(() => toast(`Welcome, ${me.user.name}! Search a model to get started.`), 600);
  }

  async function openSheet() {
    $('#ac-title').textContent = me.user.name;
    $('#ac-email').textContent = me.user.email + (me.user.admin ? ' · Admin' : '');
    renderSheet();
    $('#account-sheet').showModal();
    if (me.user.admin) loadAdmin();
  }

  function renderSheet() {
    $('#ac-body').innerHTML = `
      <section class="ac-section">
        <h3>Your details</h3>
        <form class="ac-form" id="ac-name">
          <label>Name <input name="name" value="${esc(me.user.name)}" maxlength="60" autocomplete="name" /></label>
          <button class="btn small" type="submit">Save name</button>
        </form>
        <details class="ac-pw">
          <summary>Change password</summary>
          <form class="ac-form" id="ac-password">
            <label>Current password <input name="current" type="password" autocomplete="current-password" required /></label>
            <label>New password <input name="next" type="password" autocomplete="new-password" minlength="8" required /><small>At least 8 characters.</small></label>
            <button class="btn small primary" type="submit">Change password</button>
          </form>
        </details>
      </section>
      ${me.user.admin ? `<section class="ac-section" id="ac-admin"><h3>Friends</h3><p class="muted">Loading…</p></section>` : ''}
      <button class="btn block ac-signout" type="button" id="ac-signout">Sign out</button>`;

    $('#ac-name').addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await api('/api/account', { method: 'PATCH', body: { name: e.currentTarget.elements.name.value } }).catch((err) => toast(err.message));
      if (!r) return;
      me.user = r.user;
      $('#ac-title').textContent = me.user.name;
      $('#account-initial').textContent = me.user.name.trim()[0].toUpperCase();
      toast('Name saved');
    });
    $('#ac-password').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget.elements;
      try {
        await api('/api/password', { method: 'POST', body: { current: f.current.value, next: f.next.value } });
        e.currentTarget.reset();
        e.currentTarget.closest('details').open = false;
        toast('Password changed');
      } catch (err) {
        toast(err.message);
      }
    });
    $('#ac-signout').addEventListener('click', async () => {
      await fetch('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' } }).catch(() => {});
      sessionStorage.removeItem('cc-last');
      location.replace(location.pathname);
    });
  }

  // ---------- admin: invites and people ----------
  const when = (t) => new Date(t).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' });
  const inviteLink = (code) => `${location.origin}/?invite=${encodeURIComponent(code)}`;

  async function loadAdmin() {
    let data;
    try {
      data = await api('/api/admin');
    } catch (e) {
      $('#ac-admin').innerHTML = `<h3>Friends</h3><p class="muted">${esc(e.message)}</p>`;
      return;
    }
    const open = data.invites.filter((i) => !i.usedBy);
    $('#ac-admin').innerHTML = `
      <h3>Friends</h3>
      <form class="invite-new" id="ac-invite">
        <label>Invite someone <input name="note" placeholder="Who it’s for, e.g. Ben" maxlength="60" /></label>
        <button class="btn primary" type="submit">Create invite</button>
      </form>
      ${open.length ? `<p class="ac-sub">Invites not used yet</p><ul class="ac-list">${open.map((i) => `
        <li><div><b class="code">${esc(i.code)}</b><small>${esc(i.note || 'No note')} · made ${when(i.createdAt)}</small></div>
          <span class="ac-acts"><button class="btn small" data-share="${esc(i.code)}" data-note="${esc(i.note)}">Send</button>
          <button class="btn small ghost" data-cancel="${esc(i.code)}" aria-label="Cancel invite ${esc(i.code)}">Cancel</button></span></li>`).join('')}</ul>` : ''}
      <p class="ac-sub">People (${data.users.length})</p>
      <ul class="ac-list">${data.users.map((u) => `
        <li><div><b>${esc(u.name)}${u.admin ? ' <span class="ac-tag">Admin</span>' : ''}${u.id === me.user.id ? ' <span class="ac-tag you">You</span>' : ''}</b>
          <small>${esc(u.email)} · ${u.lastSeenAt ? 'last used ' + when(u.lastSeenAt) : 'joined ' + when(u.createdAt)}</small></div>
          ${u.id === me.user.id ? '' : `<span class="ac-acts"><button class="btn small" data-reset="${u.id}" data-name="${esc(u.name)}">Reset password</button>
          <button class="btn small ghost danger" data-remove="${u.id}" data-name="${esc(u.name)}">Remove</button></span>`}</li>`).join('')}</ul>
      ${searchHealth(data.search)}`;

    $('#ac-invite').addEventListener('submit', async (e) => {
      e.preventDefault();
      const note = e.currentTarget.elements.note.value;
      const inv = await api('/api/admin/invites', { method: 'POST', body: { note } }).catch((err) => toast(err.message));
      if (!inv) return;
      await loadAdmin();
      shareInvite(inv.code, inv.note);
    });
    $$('[data-share]', $('#ac-admin')).forEach((b) => b.addEventListener('click', () => shareInvite(b.dataset.share, b.dataset.note)));
    $$('[data-cancel]', $('#ac-admin')).forEach((b) =>
      b.addEventListener('click', async () => {
        await api('/api/admin/invites/' + b.dataset.cancel, { method: 'DELETE' }).catch((err) => toast(err.message));
        loadAdmin();
      })
    );
    $$('[data-reset]', $('#ac-admin')).forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirmInline(b, `Reset ${b.dataset.name}’s password?`)) return;
        const r = await api(`/api/admin/users/${b.dataset.reset}/reset`, { method: 'POST' }).catch((err) => toast(err.message));
        if (!r) return;
        const li = b.closest('li');
        li.insertAdjacentHTML('beforeend', `<div class="ac-temp">New password for ${esc(b.dataset.name)}: <b>${esc(r.password)}</b>
          <button class="btn small" type="button">Copy</button><small>Send it to them. They’re signed out everywhere and can change it in their account.</small></div>`);
        $('.ac-temp button', li).addEventListener('click', async () => toast((await copyText(r.password)) ? 'Password copied' : 'Copy didn’t work. Press and hold to copy.'));
        b.remove();
      })
    );
    $$('[data-remove]', $('#ac-admin')).forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirmInline(b, `Remove ${b.dataset.name}? Their compare list and watches are deleted.`)) return;
        await api('/api/admin/users/' + b.dataset.remove, { method: 'DELETE' }).catch((err) => toast(err.message));
        toast(`${b.dataset.name} removed`);
        loadAdmin();
      })
    );
  }

  // How searches are reaching the car sites, so the admin knows if a helper is needed or credits are running low.
  function searchHealth(info) {
    if (!info) return '';
    const u = info.usage;
    const month = new Date(u.month + '-01').toLocaleDateString('en-SG', { month: 'long' });
    const counts = `${month}: ${u.direct} direct${info.helper ? `, ${u.helper} through ${esc(info.helper.service)}` : ''}${u.blocked ? `, ${u.blocked} blocked` : ''}${u.helperRetry ? `, ${u.helperRetry} retried` : ''}${u.helperFailed ? `, ${u.helperFailed} failed after retries` : ''}${u.stale ? `, ${u.stale} shown from a recent copy` : ''}.`;
    const lead = info.helper
      ? `<b>Search helper: ${esc(info.helper.service)}</b>, used ${info.helper.mode === 'always' ? 'for every page' : 'only when a site blocks this server'}.`
      : u.blocked
        ? `<b>Sites are blocking this server.</b> Add a search helper so searches keep working (see DEPLOY.md, step 8).`
        : `<b>Searching directly.</b> No search helper set up, and none needed so far.`;
    const last = u.last && (u.blocked || u.helperFailed || u.helperRetry) ? `<small>Last: ${esc(u.last.host)}, ${esc(u.last.result)}, ${when(u.last.at)}.</small>` : '';
    return `<p class="ac-sub">Searching</p><div class="ac-health${!info.helper && u.blocked ? ' needs-helper' : ''}"><p>${lead}</p><small>${counts}</small>${last}</div>`;
  }

  // First tap arms the button and says what will happen; second tap does it.
  function confirmInline(btn, question) {
    if (btn.dataset.armed) return true;
    btn.dataset.armed = '1';
    btn.dataset.label = btn.textContent;
    btn.textContent = 'Tap again to confirm';
    btn.classList.add('armed');
    toast(question);
    setTimeout(() => {
      if (!btn.isConnected) return;
      delete btn.dataset.armed;
      btn.textContent = btn.dataset.label;
      btn.classList.remove('armed');
    }, 5000);
    return false;
  }

  function shareInvite(code, note) {
    const url = inviteLink(code);
    const text = `${note ? note + ', here' : 'Here'}’s an invite to Car Compare, for comparing used cars in Singapore. Open the link and create your account (invite code ${code}).`;
    if (navigator.share && window.isSecureContext) {
      navigator.share({ title: 'Car Compare invite', text, url }).catch((e) => e.name !== 'AbortError' && openShareSheet('Car Compare invite', `${text}\n${url}`, url));
    } else {
      openShareSheet('Car Compare invite', `${text}\n${url}`, url);
    }
    setTimeout(() => {
      $('#sh-title').textContent = 'Send invite';
      $('#sh-note').textContent = 'The link opens the sign-up page with the code filled in. Each code works once.';
    }, 0);
  }

  document.addEventListener('DOMContentLoaded', wireAuth);
  return { boot, signedOut, get me() { return me; } };
})();
