// Sends watchlist alerts to your phone and/or Mac.
//  - ntfy: free push notifications, no account. Install the ntfy app
//    (iOS/Android), subscribe to your topic, done.
//  - Telegram: messages from your own bot (needs a bot token + chat id).
//  - Mac: a macOS notification on the computer running the server.

const { execFile } = require('child_process');

async function post(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} responded ${res.status}`);
  return res;
}

async function sendNtfy(cfg, alert, appUrl) {
  const car = alert.cars?.[0];
  return post(cfg.ntfyServer || 'https://ntfy.sh', {
    topic: cfg.ntfyTopic,
    title: alert.title,
    message: alert.body,
    tags: [alert.kind === 'drop' ? 'chart_with_downwards_trend' : alert.kind === 'new' ? 'red_car' : 'eyes'],
    // Tapping opens the listing (or the app when there are several cars).
    click: alert.cars?.length === 1 && car?.url ? car.url : appUrl || undefined,
    ...(car?.image && /^https:/.test(car.image) ? { attach: car.image } : {}),
  });
}

async function sendTelegram(cfg, alert, appUrl) {
  const links = (alert.cars || [])
    .filter((c) => c.url)
    .slice(0, 5)
    .map((c) => `• ${c.title}: ${c.url}`)
    .join('\n');
  const text = `🚗 ${alert.title}\n${alert.body}${links ? '\n\n' + links : ''}${appUrl ? '\n\nOpen Car Compare: ' + appUrl : ''}`;
  return post(`https://api.telegram.org/bot${cfg.telegramToken}/sendMessage`, { chat_id: cfg.telegramChatId, text, disable_web_page_preview: true });
}

function sendMac(alert) {
  if (process.platform !== 'darwin') return Promise.reject(new Error('Mac notifications only work when the app runs on a Mac'));
  const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const script = `display notification ${q(alert.body.replace(/\n/g, ' · '))} with title ${q('Car Compare')} subtitle ${q(alert.title)}`;
  return new Promise((resolve, reject) => execFile('osascript', ['-e', script], (err) => (err ? reject(err) : resolve())));
}

/** Send one alert on every enabled channel. Returns { channel: 'ok' | error }. */
async function sendAlert(cfg, alert, appUrl) {
  const jobs = [];
  if (cfg.ntfyEnabled && cfg.ntfyTopic) jobs.push(['ntfy', sendNtfy(cfg, alert, appUrl)]);
  if (cfg.telegramEnabled && cfg.telegramToken && cfg.telegramChatId) jobs.push(['telegram', sendTelegram(cfg, alert, appUrl)]);
  if (cfg.macEnabled) jobs.push(['mac', sendMac(alert)]);
  const out = {};
  const settled = await Promise.allSettled(jobs.map(([, p]) => p));
  settled.forEach((r, i) => (out[jobs[i][0]] = r.status === 'fulfilled' ? 'ok' : String(r.reason?.message || r.reason)));
  return out;
}

module.exports = { sendAlert };
