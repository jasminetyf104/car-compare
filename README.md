# Car Compare SG

Search used cars on **sgcarmart** and **Carousell** at the same time, shortlist the ones you like, and compare them side by side: price, annual depreciation, COE left, mileage, km per year, owners, engine, PARF. The best value in each row is highlighted.

No dependencies: it only needs Node 20 or newer.

## Run it on your Mac

```bash
cd car-compare
npm start          # or: node server.js
```

It prints two addresses:

- `http://localhost:3000` for the Mac itself
- `http://<your-mac-ip>:3000` to open on your **phone** (same Wi-Fi)

Tip: on iPhone, open the phone link in Safari, then Share → Add to Home Screen, so it opens like an app.

Settings: `PORT=4000 npm start` changes the port, and `HOST=127.0.0.1 npm start` keeps it private to the Mac.

## Accounts and putting it online

To let friends use it properly, put it online. **[DEPLOY.md](DEPLOY.md)** walks through it step by step on Railway, about US$5 a month. You get a permanent `https://` address that works when your Mac is off.

Online, everyone signs in:

- **Invite-only.** The first account (protected by a `SETUP_CODE` you choose) is the admin. The admin creates one-time invite codes and sends them by WhatsApp, Telegram and so on.
- **Your own lists.** Each person has their own compare list, saved searches, watchlist, alerts and notification settings. Price history, COE and auction data are shared.
- **Passwords** are stored as salted scrypt hashes. A session cookie keeps you signed in for 30 days. Too many wrong passwords from one place are slowed down.
- **Forgot password:** the admin taps *Reset password* and sends the temporary password it shows.

On your Mac nothing changes: `npm start` runs without sign-in. Sign-in turns on when:

- `ACCOUNTS=on` is set;
- the app runs on Railway, Fly or Render;
- or an account already exists.

When the first account is created, it takes over the Mac's existing compare list and watches.

| Setting | What it does |
| --- | --- |
| `SETUP_CODE` | Needed to create the first (admin) account. Required online. |
| `DATA_DIR` | Where data is saved. On Railway, an attached volume is used automatically. |
| `PUBLIC_URL` | The app's address, used in alert links. Railway's is detected. |
| `ACCOUNTS` | `on` / `off` to force sign-in on or off. |
| `SCRAPERAPI_KEY` / `SCRAPINGBEE_KEY` / `ZENROWS_KEY` | Search helper. When a site blocks the server, the page is fetched through this scraping service instead. |
| `FETCH_HELPER` | `always` sends every page through the helper (default: only blocked ones). |
| `FETCH_HELPER_PARAMS` | Extra helper options, e.g. `premium_proxy=true`. |
| `FETCH_VIA` | Any other scraping service: its URL with `{url}` where the page address goes. |

**Quick test without hosting:** run `cloudflared tunnel --url http://localhost:3000` on your Mac for a temporary public link. Your Mac must stay awake; start the app with `caffeinate -i`.

## Finding your way around

On a phone, the four sections sit in a tab bar at the bottom: **Search**, **Compare** (shows how many cars you've picked), **Market** and **Alerts** (shows unread alerts). On a computer they're along the top.

- **Tap any car** to open its details: key facts, what it costs per month (loan, insurance, road tax), and its price history, with buttons to add it to Compare, share it, open the original listing, or watch for similar cars.
- **Add to compare** works as an on/off button. Every change shows a short message, and removing a car can be undone.
- Your last search stays put when you switch tabs or reload the page.

## Search suggestions

As you type in the search bar, the app suggests makes and models sold in Singapore (`public/models.js`, about 250 models), with your recent searches first. Nicknames and model codes work too: "merc", "altis", "c200", "cx5". Use the arrow keys and Enter, or tap a suggestion, to search straight away. The phone companion's Car field suggests from the same list.

To add a model, add it to its make in `public/models.js` (then `npm run build:companion` to update the companion).

## Maintenance costs

Each car gets a yearly maintenance estimate, shown in Compare (and the monthly cost bars) and broken down in its details:

| Part | How it's estimated |
| --- | --- |
| Servicing | Twice a year. About S$320/yr for mainstream brands (Toyota, Honda, Hyundai, BYD…), S$450 European mainstream (VW, Volvo, Lexus…), S$560 Continental (Mercedes, BMW, Audi), S$900 luxury (Porsche, Land Rover, Jaguar). +35% at an authorised dealer. EVs about half. |
| Tyres and brakes | Per km you drive, by brand tier. EVs wear tyres faster, brake less; hybrids brake less. |
| Battery | S$70–140 a year (replaced every few years). |
| Repairs allowance | Nothing while likely under warranty (under 3 years), rising with age, highest after 10 years (renewed COE). +25% for hard-driven cars (over 25,000 km/yr). A rough reserve, not a quote. |

Based on 2026 Singapore workshop prices: a routine service is about S$120–200 for Japanese/Korean cars and S$200–350 for Continental ones; tyres S$100–400 each; brake pads S$150–600 an axle; batteries S$150–350.

To use real numbers: set **Your maintenance budget** and **Workshop** under Compare → Your assumptions (applies to every car), or **Edit** a car and enter its own maintenance figure.

## Filters

Results can be shown as **cards** or a compact **list** (the switch beside Sort); the app remembers your choice.

Tap **Filters** on the search card. Results update as you choose, with a live count. Your filters are remembered and apply to every new search until you clear them, so the app makes them hard to miss:

- the button turns dark and reads **Filters on** with a count;
- a yellow **Filters on** bar above the results says "Showing 3 of 12 cars", lists each filter (tap ✕ to remove it), with **Edit** and **Clear all**;
- after each search, the status line reminds you which filters are still on;
- if the filters hide every car, the results say so with a **Clear filters** button.

| Filter | How it's decided |
| --- | --- |
| Fuel efficient | Electric or hybrid (including Nissan e-Power), 17+ km/L listed, or a 1.3-litre engine or smaller |
| Large boot | MPVs, estates, vans, mid-size and large SUVs, large sedans (by model) |
| 7 seats or more | Seats listed, or the model's usual seating |
| Wheelchair friendly | MPVs and vans with sliding doors, or listings that mention a wheelchair, ramp, Welcab or lift seat |
| Easy to park | Small hatchbacks, sedans and SUVs (by model) |
| Fuel | Petrol, Hybrid, Electric, Diesel: from the listing, its title, or the model |
| Body type | Hatchback, Sedan, SUV, MPV, Estate, Coupe, Van |
| Number of owners | 1 owner only, up to 2, up to 3 |
| Condition | Max mileage, minimum COE left, registered from, automatic only |

**Missing details never hide a car.** If a listing doesn't state something a filter needs (owners, mileage, fuel, COE…), the car stays in your results with a "Not stated: …" note, so you don't miss it. Only cars known not to match are hidden. Watches work the same way.

Listings rarely state boot size, seats or wheelchair access, so those come from the model in general (`public/models.js`, traits for about 250 models). The app shows which facts are "typical for the model" in each car's details. Always check the actual car.

Watches can use filters too: **🔔 Watch** after a search offers to include the filters in use.

## Sharing

Every car has a share button (on its card, in its details, and in the Compare table), and **Share comparison** on the Compare tab sends all your picked cars at once. Shared messages include the price, depreciation, registration, mileage, COE left and the **original listing link**, so they open for anyone, anywhere.

- Opened on the Mac itself (`localhost`), the browser's own share menu appears, with every app on the device.
- Opened on your phone over Wi-Fi, browsers block that menu on plain `http://` addresses, so the app shows its own: WhatsApp, Telegram, Messages, Email, LINE, Facebook, X, plus Copy link and Copy text.

## How to use it

1. **Search**: type a model (e.g. `Honda Vezel`), set an optional price range, and tick the sites to search.
   - **Budget by car price or by monthly payment.** Switch to *Monthly* to set a range in S$/mth. Turn on *Include insurance & road tax* to count those too. Each result shows its estimated monthly figure, and cars outside your range are hidden (the count tells you how many). The loan terms used come from *Your assumptions* on the Compare tab.
2. Tap **+ Add to compare** on the cars you like.
3. **Add by link**: paste any sgcarmart or Carousell listing URL to pull that car in directly.
4. **Enter manually**: for a car you saw elsewhere, or when a site blocks the app.
5. Open **Compare** to see the table. Use **Edit** to fix or fill in details (PARF, COE left, notes). Depreciation is recalculated for you.

Your shortlist is saved in `data/shortlist.json`.

## What the comparison shows

- **Summary cards**: which car is cheapest to own each month, has the lowest depreciation, the most COE left and the lowest mileage.
- **Cost to own, per month**: a bar for each car, split into depreciation, loan interest, road tax, insurance, fuel, servicing and parking.
- **Full table**, with the best value in each row highlighted:
  - *Price & value*: price, depreciation, COE left, PARF you'd get back, OMV, ARF, COE paid
  - *Monthly costs*: total cost to own, cash out per month, road tax, insurance, fuel, servicing
  - *Loan*: downpayment, monthly instalment, total interest, maximum loan allowed
  - *Specs*: fuel type, body type, engine, power, torque, 0–100 km/h, fuel economy, gearbox, seats, weight
  - *History*: mileage, km per year, age, number of owners, seller, your notes
- **Your assumptions** (top of Compare): yearly driving, petrol price, how much you borrow, interest rate, parking, servicing and your own insurance quote. Every figure updates as you change them, and they're saved in your browser.

Figures tagged **est.** were worked out by the app because the listing didn't state them. Tap **Edit** on a car to fill in OMV, ARF, power and so on, and the estimates are recalculated.

### The rules it uses (checked December 2026)

| Item | Rule |
| --- | --- |
| Road tax | LTA formula by engine cc (petrol); by kW plus a $700/yr EV levy (electric); hybrids pay the higher of the two. All × 0.782. +10% a year for cars over 10 years old, up to +50%. |
| PARF rebate | % of ARF by the car's age when it's scrapped. COEs from Feb 2026's second bidding exercise onwards: 30% down to 5%, capped at $30k. Registered 15 Feb 2023 to Feb 2026: 75% down to 50%, capped at $60k. Earlier cars: 75% down to 50%, no cap. Nothing after 10 years. |
| Depreciation | (price − PARF at COE end) ÷ years of COE left, unless the listing states it. |
| COE renewal | Prevailing Quota Premium: the average premium over the last 3 full months, for the car's category. 10 more years costs all of it, 5 more years half (and can only be done once). Renewing gives up the PARF rebate. |
| Loan | MAS limits: up to 70% of the price if the age-adjusted OMV is $20k or less, otherwise 60%. Up to 7 years, and no longer than the COE left. Flat interest rate. |
| Insurance | A rough guide based on the car's value. Put in a real quote for accurate figures. |
| Fuel | Your yearly km ÷ the car's km/L (or a typical figure for its engine size) × petrol price. |

**COE left counts down.** The figure is stored with the day it was noted, so cars you saved months ago show today's COE left, depreciation and loan, not the old ones.

**Renewing the COE.** Open a car with under 3 years of COE left to see roughly what 5 or 10 more years would cost, and what that makes the car cost per year.

## Market tab and price history

The app remembers every car it sees, so the longer you use it the more it knows.

- **Saved searches.** After a search, tap **☆ Save search**. Saved searches rerun once a day *while the app is running on your Mac* (`npm start`). Leave it running, or start it each day, to keep the history growing. Use **Run now** in the Market tab to rerun one straight away.
- **On each car**: how many days it's been listed, and any price drop or rise (on result cards and in the Compare table).
- **Per saved search**: cars listed now, median asking price, median asking price by registration year, cars that **left the market** (probably sold) with their last asking price and how long they were listed, and the biggest price drops.
- **Dealer auction prices** from Quotz (sgcarmart's auction site): real final bids paid by dealers. These are trade prices, lower than retail. Each result is stored, so they build up over time too.
- **COE premiums** for Cat A and Cat B, from LTA's official data on data.gov.sg, with 1, 3 and 5-year and full-history views.

How "left the market" is decided: a car must be missing from **2 reruns in a row** of the same search, and **3+ days** after it was last seen. Absences aren't counted when a site failed or returned fewer than 5 cars. A car that reappears is put back. The price shown is the last asking price, not what it actually sold for. Nobody publishes individual used-car sale prices in Singapore.

History is stored in `data/history.json` (COE data is cached in `data/coe.json`). Delete it to start over.

## Watchlist and notifications (Alerts tab)

A **watch** is a set of rules: a car model plus any of max/min price, max monthly payment (optionally with insurance and road tax), max mileage, minimum COE left, earliest registration year, and max depreciation. The app checks each watch on its own schedule (every 1, 3, 6, 12 or 24 hours) and alerts you about:

- **new cars** that match, and
- **price drops** on cars that match.

The first check sends one summary ("5 cars match right now") instead of an alert per car. If you change a watch's rules, it starts fresh the same way. If no site can be reached, the check is marked as failed instead of saying nothing matches. Ordinary searches also count: if one turns up a car a watch is waiting for, you're told.

Quick ways to start: **🔔 Watch** after a search (it copies the search and budget), or **+ New watch** in the Alerts tab.

**Where alerts go** (set up under *Where to send alerts*):

| Channel | Setup |
| --- | --- |
| **Phone, via ntfy** (recommended) | Install the free ntfy app (iOS/Android, no account), subscribe to the topic shown in the app, switch it on, tap *Send test*. Tapping a notification opens the listing. |
| **Telegram** (optional) | Create a bot with @BotFather, message it once, get your chat ID from @userinfobot, enter both. |
| **Mac pop-ups** (optional) | Switch on. Only on the Mac running the app. |
| **In the app** | Always: the Alerts tab, with an unread count on the tab. |

The ntfy topic is a random name created for you. Anyone who knows it could read your alerts, so don't share it. The Telegram token is stored only on your Mac (`data/watchlist.json`) and never sent back to the page in full.

Alerts are sent by the app on your Mac, so it has to be running and awake. To keep it awake while plugged in: System Settings → Battery → Options → "Prevent automatic sleeping when the display is off". Or run `caffeinate -s npm start`.

## Phone companion (works anywhere, no Mac needed)

**https://claude.ai/artifact/TBoKCuy6PB9YreqPn93GBz** (private to you; open it in the Claude app or Safari on your iPhone)

A lightweight version hosted by Claude, for when you're out, e.g. at a showroom:

- **Add a car** by pasting a listing's text: select all on the sgcarmart or Carousell page, copy, paste. Price, registration, COE, mileage, engine, OMV and ARF fill in by themselves. **Fill in with Claude** handles messy listings.
- **Move cars over from the Mac app:** tap Share on a car in the Mac app, choose **Copy text**, and paste it into the companion.
- **Compare** with the same maths as the Mac app (depreciation, PARF, loan, road tax, insurance, fuel), the summary cards and the monthly cost bars.
- **Costs**: your loan, petrol, parking and insurance settings.
- **Share** to WhatsApp, Telegram, LINE, Facebook or X, or copy the text and link for any other app.
- Your cars and settings are saved to your Claude account, private to you, and synced between your phone and computer.

It can't search the listing sites, show listing photos, or send alerts: artifact pages can't read other websites or run in the background. Those stay in the Mac app.

**Updating it:** the page is built from `companion/template.html` plus `public/costs.js`, so both apps always use the same cost rules. After changing either, run `npm run build:companion` and ask Claude to publish `companion/index.html` to the "Car Compare companion" artifact.

## Project layout

```
server.js                 HTTP server + JSON API (no framework)
lib/fetcher.js            polite fetch: browser headers, 10-min cache, 1.5s gap per site
lib/extract.js            finds embedded JSON / meta tags in a page and walks it for listings
lib/normalize.js          common Listing shape, date / COE / depreciation maths
lib/accounts.js           sign-in, invites, sessions (built-in crypto only)
public/account.js         sign-in screen, account sheet, admin tools
lib/sources/sgcarmart.js  sgcarmart search + listing URLs (edit these if the site changes)
lib/sources/carousell.js  Carousell search + listing URLs
lib/history.js            price history, days listed, left-market detection, saved searches
lib/market.js             COE results (data.gov.sg) and Quotz auction prices
lib/watchlist.js          watch rules, new-car / price-drop detection, alert feed
lib/notify.js             sends alerts: ntfy, Telegram, Mac notifications
public/                   mobile-first web UI (vanilla JS, no build step)
public/costs.js           road tax, PARF, loan, insurance, fuel and total cost maths
public/models.js          car makes and models, search suggestions, model traits (body, size, seats, sliding doors, EV)
public/filters.js         search filters (fuel efficient, large boot, wheelchair friendly…), shared with watches
public/fonts/             Fira Sans + Roboto (condensed), bundled so the app works offline (open font licences included)
companion/template.html   the phone companion page (Claude artifact); build with npm run build:companion
companion/index.html      the built companion, with costs.js inlined (this is what gets published)
scripts/build-companion.js  builds companion/index.html
test/                     parser tests: npm test
```

### API

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/search?q=vezel&sources=sgcarmart,carousell&minPrice=&maxPrice=` | Search one or both sites |
| POST | `/api/import` `{ "url": "…" }` | Read a single listing page |
| GET / POST | `/api/shortlist` | List / add shortlisted cars |
| GET / POST | `/api/searches` | List / save searches |
| PATCH / DELETE | `/api/searches/:key` | Turn daily reruns on/off / stop tracking |
| POST | `/api/searches/:key/run` | Rerun a saved search now |
| GET | `/api/market?key=…&refresh=1` | Market picture for a saved search (refresh=1 also fetches Quotz) |
| GET | `/api/coe` | COE bidding results |
| GET / POST | `/api/watches` | List / add watches |
| PATCH / DELETE | `/api/watches/:id` | Edit / delete a watch |
| POST | `/api/watches/:id/check` | Check a watch now |
| GET | `/api/alerts` · POST `/api/alerts/read` | Alert feed / mark read |
| GET / PATCH | `/api/notify` · POST `/api/notify/test` | Notification settings / send a test |
| PATCH / DELETE | `/api/shortlist/:id` | Edit / remove a car |

## Known limits

- **Two sites only.** Motorist and Carro were removed in Dec 2026: their search pages kept answering "not found" (404).
- **sgcarmart moved its pages** in 2026. Searches now go to `/used-cars/listing?q=…` and car pages are `/used-cars/info/<name>-<id>`; the old `listing.php` address is tried only as a fallback. If a site's search page is missing, the app says so in plain words and still shows the other site's cars.
- **Sites may block it.** The sites use bot protection (Carousell especially). The app makes slow, cached requests the way a browser would, but if a site answers 403 you'll see a message in the app; use *Add by link* or *Enter manually* instead. If blocking is constant, the next step is to switch `lib/fetcher.js` to a real headless browser (Playwright).
- **Site layouts change.** Parsing reads the JSON data embedded in each page rather than its visual layout, which survives most redesigns, but URL formats are set at the top of each file in `lib/sources/`.
- **Terms of use.** Automated access may be against sgcarmart's or Carousell's terms. Keep this for personal use, and don't raise the request rate.
