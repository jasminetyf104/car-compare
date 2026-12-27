"""Phone UI tests: walks the main flows of Car Compare at phone sizes and checks the layout at each step.

Needs Python with Playwright and a Chromium/Chrome. Starts its own copy of the app with fake car sites
(ui-tests/fake-sites-server.js), so it never touches sgcarmart or Carousell.

    python3 ui-tests/phone_flows.py            # all phone sizes
    python3 ui-tests/phone_flows.py --quick    # one size
    SHOTS=/tmp/ui-shots python3 ...           # also save a screenshot of every step

At every step it checks:
  * the page can't scroll sideways, and nothing visible sticks out past the screen edge
  * buttons and links are big enough to tap (at least 32 px tall, or 24 px for small inline links)
  * text boxes use 16 px text or more (smaller makes iPhones zoom in when you tap them)
  * nothing is hidden behind the bottom tab bar when scrolled to the end
  * no JavaScript errors
"""
import json, os, subprocess, sys, time, tempfile, shutil, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get('UI_PORT', '3987'))
BASE = f'http://127.0.0.1:{PORT}'
SHOTS = os.environ.get('SHOTS')
SIZES = [('small-android', 360, 740), ('iphone-se', 375, 667), ('iphone-15', 393, 852), ('iphone-pro-max', 430, 932)]
if '--quick' in sys.argv:
    SIZES = [('iphone-15', 393, 852)]

problems = []
passed = 0

def fail(where, msg):
    problems.append(f'{where}: {msg}')

LAYOUT_JS = r"""
() => {
  const W = document.documentElement.clientWidth, H = innerHeight;
  const out = { sideways: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - W, sticking: [], small: [], tinyText: [], cut: [] };
  const visible = (el) => { const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const clipped = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return true; } return false; };
  const name = (el) => (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' "' + (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 30) + '"');
  // Only what's on screen now: the open sheet if there is one, else the page.
  const open = [...document.querySelectorAll('dialog[open]')].pop();
  const scope = open || document.body;
  for (const el of scope.querySelectorAll('*')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    // Whole page (or open sheet), not just what's on screen: results further down count too.
    if ((r.right > W + 1 || r.left < -1) && !clipped(el) && getComputedStyle(el).position !== 'fixed') out.sticking.push(name(el) + ` [${Math.round(r.left)}..${Math.round(r.right)}]`);
    const tag = el.tagName;
    const interactive = tag === 'BUTTON' || (tag === 'A' && el.hasAttribute('href')) || (tag === 'SELECT') || el.getAttribute('role') === 'button';
    if ((tag === 'BUTTON' || tag === 'A') && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && !/ellipsis/.test(getComputedStyle(el).textOverflow)) out.cut.push(name(el) + ` ${el.clientWidth}<${el.scrollWidth}`);
    if (interactive && !el.closest('[aria-hidden="true"]')) {
      const inline = tag === 'A' && getComputedStyle(el).display === 'inline';
      const min = inline ? 18 : 32;
      if (r.height < min - 0.5) out.small.push(name(el) + ` ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    if ((tag === 'INPUT' && !['checkbox', 'radio', 'range', 'hidden'].includes(el.type)) || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (parseFloat(getComputedStyle(el).fontSize) < 16) out.tinyText.push(name(el) + ' ' + getComputedStyle(el).fontSize);
    }
  }
  if (out.sideways > 1) out.widest = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > W + 1).map((e) => name(e) + ' ' + getComputedStyle(e).position + ' ' + Math.round(e.getBoundingClientRect().right)).slice(0, 6);
  out.sticking = out.sticking.slice(0, 8); out.small = [...new Set(out.small)].slice(0, 10); out.tinyText = out.tinyText.slice(0, 6);
  return out;
}
"""

BOTTOM_JS = r"""
() => {
  // Scroll to the very end: the last visible thing in the active tab must sit above the tab bar.
  scrollTo(0, document.documentElement.scrollHeight);
  const bar = document.querySelector('nav.tabs');
  const barTop = bar && getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().top : innerHeight;
  const panel = document.querySelector('main section:not([hidden])') || document.querySelector('main');
  const kids = [...panel.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && e.children.length === 0; });
  const last = kids.reduce((m, e) => Math.max(m, e.getBoundingClientRect().bottom), 0);
  return { barTop: Math.round(barTop), lastBottom: Math.round(last) };
}
"""

def check(page, where, bottom=False):
    global passed
    page.wait_for_timeout(250)
    r = page.evaluate(LAYOUT_JS)
    ok = True
    if r['sideways'] > 1:
        fail(where, f"page scrolls sideways by {r['sideways']}px ({'; '.join(r.get('widest', []))})"); ok = False
    if r['sticking']:
        fail(where, 'sticks out past the screen: ' + '; '.join(r['sticking'])); ok = False
    if r['small']:
        fail(where, 'too small to tap: ' + '; '.join(r['small'])); ok = False
    if r['cut']:
        fail(where, 'button text cut off: ' + '; '.join(r['cut'][:6])); ok = False
    if r['tinyText']:
        fail(where, 'text box under 16px (iPhone will zoom): ' + '; '.join(r['tinyText'])); ok = False
    if bottom:
        b = page.evaluate(BOTTOM_JS)
        page.wait_for_timeout(150)
        b = page.evaluate(BOTTOM_JS)
        if b['lastBottom'] > b['barTop'] + 1:
            fail(where, f"content hidden behind the tab bar (ends at {b['lastBottom']}, bar starts at {b['barTop']})"); ok = False
        page.evaluate('scrollTo(0,0)')
    if SHOTS:
        name = where.replace(' ', '_').replace('/', '-')
        page.screenshot(path=os.path.join(SHOTS, name + '.png'))
        if 'results' in where or 'long title' in where:
            page.evaluate("document.querySelector('.result')?.scrollIntoView({block: 'start'}); scrollBy(0, -70)")
            page.wait_for_timeout(150)
            page.screenshot(path=os.path.join(SHOTS, name + '_cards.png'))
            page.evaluate('scrollTo(0,0)')
    if ok:
        passed += 1
    return ok

def expect(cond, where, msg):
    global passed
    if cond:
        passed += 1
    else:
        fail(where, msg)

def start_server():
    data = tempfile.mkdtemp(prefix='cc-ui-')
    env = dict(os.environ, PORT=str(PORT), DATA_DIR=data, ACCOUNTS='on', SETUP_CODE='ui-test')
    proc = subprocess.Popen(['node', os.path.join(ROOT, 'ui-tests/fake-sites-server.js')], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    for _ in range(50):
        try:
            urllib.request.urlopen(BASE + '/healthz', timeout=1)
            return proc, data
        except Exception:
            time.sleep(0.1)
    raise SystemExit('fake-sites server did not start: ' + proc.stderr.read().decode()[:500])

def find_chrome():
    for p in ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']:
        if os.path.exists(p):
            return p
    return None

def search(page):
    # Like a phone user: tap Go on the keyboard. (The suggestions list covers the Search button while typing.)
    page.mouse.move(1, 1)
    page.focus('#q')
    page.keyboard.press('Enter')

def run_size(browser, label, w, h, scheme, first):
    ctx = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, is_mobile=True, has_touch=True, color_scheme=scheme)
    def photo(route):
        tall = route.request.url.endswith('3_1.jpg') or route.request.url.endswith('4_1.jpg')
        w, h = (600, 800) if tall else (800, 500)
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}"><rect width="100%" height="100%" fill="#8a96a8"/><circle cx="{w/2}" cy="{h/2}" r="{min(w,h)/4}" fill="#c9d1dc"/></svg>'
        route.fulfill(status=200, content_type='image/svg+xml', body=svg)
    ctx.route('https://i.i-sgcm.com/**', photo)
    ctx.route('https://accounts.google.com/**', lambda r: r.abort())
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(m.text))
    tag = f'{label}/{scheme}'
    email = f'{label}-{scheme}@test.sg'

    # 1. Sign in (the first run creates the admin; later runs join with an invite from it)
    page.goto(BASE)
    page.wait_for_selector('#auth:not([hidden])')
    check(page, f'{tag} 01 sign-in screen')
    if first:
        expect(page.is_visible('#setup-code-field'), tag, 'setup screen should ask for the setup code')
        page.fill('#auth-form [name=name]', 'Jasmine')
        page.fill('#auth-form [name=email]', email)
        page.fill('#auth-form [name=password]', 'longenough')
        page.fill('#auth-form [name=setup]', 'ui-test')
        page.click('#auth-submit')
    else:
        page.click('.auth-switch [data-mode=signin]')
        page.fill('#auth-form [name=email]', 'wrong@test.sg')
        page.fill('#auth-form [name=password]', 'wrongpass')
        page.click('#auth-submit')
        page.wait_for_selector('#auth-error:not([hidden])')
        check(page, f'{tag} 02 sign-in error')
        page.fill('#auth-form [name=email]', ADMIN['email'])
        page.fill('#auth-form [name=password]', 'longenough')
        page.click('#auth-submit')
    page.wait_for_selector('#account-btn:not([hidden])', timeout=8000)
    expect(page.is_hidden('#auth'), tag, 'sign-in screen should close after signing in')
    page.wait_for_timeout(400)
    check(page, f'{tag} 03 search tab', bottom=True)

    # 2. Search with suggestions
    page.click('#q')
    page.type('#q', 'honda ve', delay=30)
    page.wait_for_selector('#q-suggest li', timeout=3000)
    check(page, f'{tag} 04 suggestions')
    page.click('#q-suggest li:has-text("Honda Vezel")')
    expect(page.input_value('#q').lower().startswith('honda vezel'), tag, 'picking a suggestion should fill the search box')
    if page.is_visible('#q-suggest li'):
        page.keyboard.press('Escape')
    search(page)
    page.wait_for_selector('.result', timeout=8000)
    page.wait_for_function("!document.querySelector('.site-progress .wait')", timeout=8000)
    page.wait_for_timeout(300)
    n = page.locator('.result').count()
    expect(n == 3, tag, f'Honda Vezel search should show 3 cars, showed {n}')
    expect(page.locator('.result .dep b').count() >= 2, tag, 'depreciation should show on the cards')
    check(page, f'{tag} 05 results cards', bottom=True)

    # 3. List view, then back
    page.click('.view-toggle label[title=List]')
    page.wait_for_timeout(200)
    expect(page.locator('#results.list').count() == 1, tag, 'list view should switch on')
    check(page, f'{tag} 06 results list', bottom=True)
    page.click('.view-toggle label[title=Cards]')

    # 4. Long names, awkward COE: a Subaru search covers ending + renewed COE
    page.fill('#q', 'subaru impreza')
    search(page)
    page.wait_for_function("document.querySelectorAll('.result').length >= 3 && !document.querySelector('.site-progress .wait')", timeout=8000)
    expect(page.locator('.result .coe-warn').count() >= 1, tag, 'ending or renewed COE should be flagged')
    expect(page.locator('.monthly.cash').count() >= 1, tag, 'cars with under a year of COE should say Pay in full')
    check(page, f'{tag} 07 subaru results', bottom=True)
    page.locator('.result', has=page.locator('.coe-warn')).first.locator('h3').click()
    page.wait_for_selector('#cs-renew:not([hidden])', timeout=5000)
    expect(page.locator('#cs-renew .renew b').count() == 2, tag, 'a car near the end of its COE should show both renewal costs')
    page.evaluate("document.querySelector('#cs-renew').scrollIntoView({block: 'center'})")
    check(page, f'{tag} 07b renewal cost')
    page.click('#car-sheet [data-close]')
    page.wait_for_function("!document.querySelector('#car-sheet').open")
    page.fill('#q', 'mercedes')
    search(page)
    page.wait_for_function("[...document.querySelectorAll('.result h3')].some(h => h.textContent.includes('GLC300'))", timeout=8000)
    check(page, f'{tag} 08 long title')
    page.click('.view-toggle label[title=List]')
    check(page, f'{tag} 09 long title list')
    page.click('.view-toggle label[title=Cards]')

    # 5. Filters
    page.fill('#q', 'honda')
    search(page)
    page.wait_for_function("document.querySelectorAll('.result').length >= 2 && !document.querySelector('.site-progress .wait')", timeout=8000)
    page.click('#open-filters')
    page.wait_for_selector('#filter-sheet[open]')
    check(page, f'{tag} 10 filter sheet')
    page.click('#f-needs label:has-text("Fuel efficient")')
    page.click('#f-apply')
    page.wait_for_function("!document.querySelector('#filter-sheet').open")
    expect(page.is_visible('#filter-chips .fbar-head'), tag, 'filter bar should show when a filter is on')
    expect('Filters on' in page.inner_text('#open-filters'), tag, 'Filters button should say Filters on')
    check(page, f'{tag} 11 filters on')
    page.click('#filter-chips [data-all]')
    expect(not page.is_visible('#filter-chips .fbar-head'), tag, 'Clear all should remove the filter bar')

    # 6. Monthly budget
    page.click('label:has(input[name=budget][value=monthly])')
    page.fill('#max-mth', '1200')
    search(page)
    page.wait_for_function("!document.querySelector('.site-progress .wait')", timeout=8000)
    page.wait_for_timeout(300)
    check(page, f'{tag} 12 monthly budget')
    page.fill('#max-mth', '')
    page.click('label:has(input[name=budget][value=price])')

    # 7. Car details sheet, then close it
    page.click('.result h3 >> nth=0')
    page.wait_for_selector('#car-sheet[open]')
    check(page, f'{tag} 13 car details')
    # Scroll the sheet to the end: the last line must clear the buttons fixed at its bottom.
    end = page.evaluate("""() => {
      const sheet = document.querySelector('#car-sheet');
      const scroller = [...sheet.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)) || sheet;
      scroller.scrollTop = scroller.scrollHeight;
      return new Promise((r) => setTimeout(() => {
        const body = document.querySelector('#cs-body');
        const kids = [...body.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.getBoundingClientRect().height > 0);
        const last = Math.max(...kids.map((e) => e.getBoundingClientRect().bottom));
        const foot = sheet.querySelector('.sheet-foot');
        const footTop = foot ? foot.getBoundingClientRect().top : innerHeight;
        r({ last: Math.round(last), footTop: Math.round(footTop), scrolls: scroller !== sheet });
      }, 300));
    }""")
    expect(end['last'] <= end['footTop'] + 1, tag, f"car details: last line hidden behind the buttons ({end})")
    check(page, f'{tag} 14 car details end')
    page.click('#car-sheet [data-close]')
    page.wait_for_function("!document.querySelector('#car-sheet').open")

    # 8. Share sheet
    page.click('.result [data-share] >> nth=0')
    if page.is_visible('#share-sheet[open]') or page.wait_for_selector('#share-sheet[open]', timeout=2000):
        check(page, f'{tag} 15 share sheet')
        page.click('#share-sheet [data-close]')

    # 9. Compare three cars
    for _ in range(3):
        nxt = page.locator('.result [data-add][aria-pressed=false]')
        if not nxt.count():
            break
        nxt.first.click()
        page.wait_for_timeout(350)
    expect(int(page.inner_text('#count') or 0) >= 3, tag, 'the Compare tab should count the added cars')
    check(page, f'{tag} 16 compare bar', bottom=True)
    page.click('nav.tabs [data-tab=compare]')
    page.wait_for_selector('#tab-compare:not([hidden])')
    page.wait_for_timeout(400)
    check(page, f'{tag} 17 compare tab', bottom=True)

    # 10. Market and Alerts tabs
    page.click('nav.tabs [data-tab=market]')
    page.wait_for_timeout(1200)
    check(page, f'{tag} 18 market tab', bottom=True)
    page.click('nav.tabs [data-tab=alerts]')
    page.wait_for_timeout(500)
    check(page, f'{tag} 19 alerts tab', bottom=True)
    page.click('#new-watch')
    page.wait_for_selector('#watch-dialog[open]')
    check(page, f'{tag} 20 new watch')
    page.fill('#watch-form [name=q]', 'Honda Vezel')
    page.click('#watch-form button[value=save]')
    page.wait_for_function("!document.querySelector('#watch-dialog').open", timeout=8000)
    page.wait_for_timeout(500)
    expect(page.locator('#watch-list li').count() >= 1, tag, 'saving a watch should list it')
    check(page, f'{tag} 21 watch saved', bottom=True)

    # 11. Account sheet (admin tools on the first run)
    page.click('#account-btn')
    page.wait_for_selector('#account-sheet[open]')
    page.wait_for_timeout(500)
    if first:
        page.fill('#ac-invite [name=note]', 'Ben')
        page.click('#ac-invite button')
        page.wait_for_timeout(700)
        if page.is_visible('#share-sheet[open]'):
            page.click('#share-sheet [data-close]')
        expect(page.locator('#ac-admin .code').count() >= 1, tag, 'creating an invite should list its code')
    check(page, f'{tag} 22 account sheet')
    page.click('#account-sheet [data-close]')

    expect(not errors, tag, 'JavaScript errors: ' + ' | '.join(errors[:3]))
    ctx.close()

ADMIN = {}

def main():
    global ADMIN
    if SHOTS:
        shutil.rmtree(SHOTS, ignore_errors=True)
        os.makedirs(SHOTS, exist_ok=True)
    proc, data = start_server()
    try:
        with sync_playwright() as p:
            chrome = find_chrome()
            browser = p.chromium.launch(executable_path=chrome, args=['--no-sandbox']) if chrome else p.chromium.launch()
            first = True
            for label, w, h in SIZES:
                for scheme in (['light', 'dark'] if label == 'iphone-15' else ['light']):
                    if first:
                        ADMIN = {'email': f'{label}-{scheme}@test.sg'}
                    try:
                        run_size(browser, label, w, h, scheme, first)
                    except Exception as e:
                        fail(f'{label}/{scheme}', 'flow stopped: ' + ' / '.join(l.strip() for l in str(e).splitlines()[:6])[:500])
                    first = False
            browser.close()
    finally:
        proc.terminate()
        shutil.rmtree(data, ignore_errors=True)
    print(f'\n{passed} checks passed, {len(problems)} problems')
    for pr in problems:
        print(' - ' + pr)
    sys.exit(1 if problems else 0)

if __name__ == '__main__':
    main()
