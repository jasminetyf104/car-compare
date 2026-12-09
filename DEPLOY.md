# Put Car Compare online (Railway)

This gives the app a permanent `https://…` address that works when your Mac is off. Friends sign in with their own accounts and get their own compare list, watchlist and alerts. Price history and market data are shared, so everyone's searches help build them.

**Cost:** Railway's Hobby plan is US$5 a month, and that includes US$5 of usage. This small app should fit inside that. Check [railway.com/pricing](https://railway.com/pricing) for current prices.

**Time:** about 15 minutes, the first time.

---

## 1. Install the Railway tool (once)

In Terminal on your Mac:

```
brew install railway
railway login
```

`railway login` opens your browser. Sign up or sign in there (GitHub sign-in is easiest), then come back to Terminal.

## 2. Create the project and upload the app

```
cd ~/Desktop/DEV/car-compare
railway init
```

Name the project `car-compare` when it asks. Then:

```
railway up
```

This uploads the folder and starts the app. It skips your Mac's `data/` folder, so none of your local lists are uploaded. The first deploy takes a minute or two.

## 3. Add storage, so accounts and lists survive updates

First link your folder to the app's service. Pick the service from the list it shows; it's usually named `car-compare`:

```
railway service
```

Then add the storage:

```
railway volume add --mount-path /data
```

If it says **"No service found"**, run `railway service` again. If the list is empty, run `railway up` first, because the service only exists after the first upload.

The app finds this storage by itself. Without it, every update wipes accounts and lists. The app's log prints a warning if the storage is missing.

## 4. Set the setup code

Open [railway.com](https://railway.com), go to your **car-compare** project, then the service's **Variables** tab. Add one variable:

| Name | Value |
| --- | --- |
| `SETUP_CODE` | Any phrase only you know, e.g. `blue-vezel-2027` |

Only someone with this code can create the first account, which becomes the admin. Railway restarts the app when you save.

**Optional, but recommended:** under the service's **Settings**, set the **Region** to *Southeast Asia (Singapore)*. sgcarmart and Carousell are less likely to block searches from a Singapore server.

## 5. Get your web address

```
railway domain
```

It prints an address like `https://car-compare-production.up.railway.app`. This is your app.

## 6. Create your admin account

Open that address on your phone. You'll see **Set up Car Compare**. Enter your name, email, a password and the setup code from step 4.

You're now the admin. To add the app to your iPhone home screen: tap **Share**, then **Add to Home Screen**.

## 7. Invite friends

1. Tap your initial (top right), then **Friends**, then **Create invite**.
2. Type who it's for, then **Send** it by WhatsApp, Telegram and so on.
3. They open the link, which fills in the code, and create their account.

Each code works once.

- **A friend forgot their password:** tap **Reset password** next to their name and send them the temporary password it shows. They can change it under their account.
- **Removing someone** deletes their lists and watches.

## 8. Keep searches working: add a search helper

sgcarmart and Carousell sometimes block searches that come from cloud servers like Railway. To see whether yours is affected, tap your initial and look at **Searching**:

- **"Searching directly"**: all good. You don't need a helper.
- **"Sites are blocking this server"**: add a helper.

A search helper is a scraping service. It fetches the page over ordinary home-style internet connections and hands it back. The app only uses it **when a site blocks** the server, so normal searches cost nothing.

1. Sign up with **one** of these services and copy your API key:
   - **ScraperAPI** (scraperapi.com) has a free plan with a small monthly allowance. Try this first.
   - **ScrapingBee** (scrapingbee.com) has a cheap paid plan if the free allowance runs out.
   - **ZenRows** (zenrows.com) is another option, also with a free trial.
2. In Railway, go to **Variables** and add the matching one:

   | Service | Variable |
   | --- | --- |
   | ScraperAPI | `SCRAPERAPI_KEY` |
   | ScrapingBee | `SCRAPINGBEE_KEY` |
   | ZenRows | `ZENROWS_KEY` |

3. Railway restarts the app. **Searching** now shows the helper's name and how often it was used this month.

**sgcarmart needs the helper for every search.** Since its 2026 redesign, sgcarmart's results page draws its cars with JavaScript. The app asks the helper to run that JavaScript first (`render=true` on ScraperAPI). This costs several times more credits per page than a plain page, so sgcarmart searches use up a free allowance much faster than Carousell's. Repeat searches within 30 minutes are free, because they're cached. The same applies to the Mac copy: without a helper key it can search Carousell but not sgcarmart.

**Rough usage:** each search loads about 2–3 pages, and only blocked pages count. A few friends searching daily usually stays within a free or entry plan. Check the **Searching** box now and then.

**Still blocked through the helper?** Some services have a stronger "premium" mode that costs more credits per page. Add `FETCH_HELPER_PARAMS`:

| Service | Value |
| --- | --- |
| ZenRows | `premium_proxy=true&proxy_country=sg` |
| ScraperAPI | `premium=true` |
| ScrapingBee | `premium_proxy=true&country_code=sg` |

Other settings:

- `FETCH_HELPER=always` sends every page through the helper. This is more reliable but uses more credits.
- Any other service works with `FETCH_VIA=https://their-api/?key=YOURKEY&url={url}`.

---

## Updating the app later

After changes on your Mac:

```
cd ~/Desktop/DEV/car-compare
railway up
```

Accounts and lists stay, because they live on the storage from step 3.

## Notes

- **Alerts:** each person sets up their own phone alerts under **Alerts**, using ntfy or Telegram. Mac pop-up notifications only work when the app runs on your Mac.
- **Daily watch checks** run on the server, so they keep going when your Mac is off.
- **Blocked searches:** see step 8. Your Mac copy never needs a helper, because home internet is rarely blocked.
- **Your Mac copy stays separate.** Running `npm start` on your Mac still works as before, with no sign-in, using its own `data/` folder.
- **Backups:** `railway volume browse /` lets you look at the stored files. They're plain JSON. `users.json` holds accounts; passwords are only stored as one-way hashes.
- **Turning sign-in off (not recommended online):** set `ACCOUNTS=off`. On a hosting service, sign-in is on by default.
