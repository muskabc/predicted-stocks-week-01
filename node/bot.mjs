// Steady Week Equity — live paper trader for predicted-stocks-week-01.
//
// Scoring is MPPM at gamma=10 over five NYSE sessions, so variance is taxed
// hard: the book stays mostly in cash, holds a diversified low-beta basket,
// and only leans in when market breadth confirms. Design choices:
//   * gross exposure 12%-48% of equity, scaled by breadth (share of the
//     universe trading above its 10-day mean) and halved into the long
//     Christmas weekend gap;
//   * names qualify on positive 10-day momentum, weighted by inverse
//     20-day volatility, capped per name, ETFs preferred over single names;
//   * a minimum probe basket keeps the book participating (and fills
//     flowing) even when nothing qualifies;
//   * per-name stop at -2.5% from average cost, portfolio de-risk if equity
//     falls 1.2% below its high-water mark;
//   * trades only inside NYSE regular hours on the five race sessions
//     (Dec 24 closes 13:00 ET), full flatten on Dec 30 well before the bell;
//   * every order tagged mf1.<commit8>.<n>, stock class only, market orders
//     in fractional shares, rebalances only past a dollar threshold so the
//     book does not churn itself into variance.
//
// Env: CT_API_KEY, RACE_COMMIT8, PREDICTED_API_URL, STATE_FILE, LOG_FILE,
//      POLL_SECONDS, DRY_RUN=1 to plan without sending orders.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const cfg = {
  base: (process.env.PREDICTED_API_URL || 'https://predicted.gg').replace(/\/+$/, ''),
  key: process.env.CT_API_KEY || '',
  commit8: process.env.RACE_COMMIT8 || 'devlocal',
  stateFile: process.env.STATE_FILE || 'bot-state.json',
  logFile: process.env.LOG_FILE || 'bot.log',
  pollMs: Math.max(30, Number(process.env.POLL_SECONDS || 120)) * 1000,
  dry: process.env.DRY_RUN === '1',
};
if (!cfg.key && !cfg.dry) { console.error('CT_API_KEY required'); process.exit(1); }

// Race calendar: ET date -> closing minute of day (16:00 = 960, 13:00 = 780).
const SESSIONS = { '2026-12-23': 960, '2026-12-24': 780, '2026-12-28': 960, '2026-12-29': 960, '2026-12-30': 960 };
const OPEN_MIN = 570; // 09:30 ET
const FLATTEN_UTC = Date.parse('2026-12-30T20:40:00Z');
const UNIVERSE = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF', 'XLE', 'XLV', 'AAPL', 'MSFT', 'JPM', 'UNH'];
const PROBES = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLV'];
const NAME_CAP = 0.09, PROBE_W = 0.016, MIN_TRADE_USD = 450;

const state = existsSync(cfg.stateFile)
  ? JSON.parse(readFileSync(cfg.stateFile, 'utf8'))
  : { counter: 0, orders: 0, highWater: 0, lastRebalanceSlot: '', entries: {}, sim: {} };
const save = () => writeFileSync(cfg.stateFile, JSON.stringify(state, null, 1));
function log(event, fields = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), event, ...fields });
  appendFileSync(cfg.logFile, line + '\n'); console.log(line);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- New York clock -------------------------------------------------------
function nyNow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  return { date, minute, close: SESSIONS[date] ?? null };
}

// --- predicted.gg API -----------------------------------------------------
async function api(path, options = {}) {
  const res = await fetch(cfg.base + path, {
    ...options,
    headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json', ...(options.headers || {}) },
    signal: AbortSignal.timeout(20000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}
const num = (obj, keys) => {
  for (const k of keys) { const v = Number(obj?.[k]); if (Number.isFinite(v) && v !== 0) return v; }
  return null;
};
async function equityUsd() {
  const a = await api('/v1/account');
  return num(a, ['equity', 'portfolio_value', 'net_liquidation', 'balance'])
      || num(a?.account, ['equity', 'portfolio_value']) || 100000;
}
async function holdings() {
  if (cfg.dry) return Object.fromEntries(Object.entries(state.sim).filter(([, p]) => p.qty > 0));
  const body = await api('/v1/positions');
  const rows = [body?.items, body?.positions, body?.data, body].find(Array.isArray) || [];
  const out = {};
  for (const row of rows) {
    const sym = row?.symbol || row?.instrument || row?.ticker;
    const qty = Number(row?.qty ?? row?.quantity ?? row?.shares ?? 0);
    if (!sym || !(qty > 0)) continue;
    out[sym] = { qty, avg: num(row, ['avg_cost', 'avgCost', 'average_entry_price', 'avg_price', 'entry_price']) };
  }
  return out;
}

// --- Market data (Yahoo daily bars; predicted serves no quotes) -----------
async function bars(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=3mo&interval=1d`;
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`yahoo ${symbol} ${res.status}`);
  const result = (await res.json())?.chart?.result?.[0];
  const closes = (result?.indicators?.quote?.[0]?.close || []).filter((v) => Number.isFinite(v));
  const price = result?.meta?.regularMarketPrice || closes.at(-1);
  if (!price || closes.length < 25) throw new Error(`thin bars ${symbol}`);
  const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
  const rets = closes.slice(1).map((v, i) => Math.log(v / closes[i]));
  const vol = Math.sqrt(mean(rets.slice(-20).map((r) => r * r))) || 0.01;
  return {
    symbol, price,
    mom10: price / closes.at(-11) - 1,
    aboveMean: price > mean(closes.slice(-10)),
    vol,
  };
}

// --- Target weights -------------------------------------------------------
function targets(signals, ny) {
  const breadth = signals.filter((s) => s.aboveMean).length / Math.max(1, signals.length);
  let gross = 0.12 + 0.36 * breadth * breadth; // 12% in a weak tape, 48% broad & strong
  if (ny.date === '2026-12-24') gross *= 0.55; // carry less over the 4-day gap
  if (ny.date === '2026-12-30') gross *= 0.7;  // last day: protect the score
  const qualified = signals.filter((s) => s.mom10 > 0 && s.aboveMean)
    .sort((a, b) => (b.mom10 / b.vol) - (a.mom10 / a.vol)).slice(0, 8);
  const weights = {};
  if (qualified.length) {
    const invSum = qualified.reduce((s, q) => s + 1 / q.vol, 0);
    for (const q of qualified) weights[q.symbol] = Math.min(NAME_CAP, gross * (1 / q.vol) / invSum);
  }
  for (const p of PROBES) if (!weights[p]) weights[p] = PROBE_W; // participation floor
  return { weights, breadth: Number(breadth.toFixed(3)), gross: Number(gross.toFixed(3)) };
}

// --- Orders ---------------------------------------------------------------
async function send(symbol, side, qty, price, reason) {
  const rounded = Math.floor(qty * 10000) / 10000;
  if (!(rounded > 0)) return false;
  state.counter += 1;
  const payload = {
    client_order_id: `mf1.${cfg.commit8}.${state.counter}`, symbol,
    asset_class: 'stock', side, qty: rounded.toFixed(4),
    type: 'market', time_in_force: 'gtc',
  };
  if (cfg.dry) {
    const sim = state.sim[symbol] || { qty: 0, avg: price };
    sim.qty = side === 'buy' ? sim.qty + rounded : Math.max(0, sim.qty - rounded);
    if (side === 'buy') sim.avg = price;
    state.sim[symbol] = sim; save();
    log('dry_order', { ...payload, usd: Math.round(rounded * price), reason });
    return true;
  }
  const receipt = await api('/v1/orders', { method: 'POST', body: JSON.stringify(payload) });
  state.orders += 1; save();
  log('order', { ...payload, usd: Math.round(rounded * price), reason, id: receipt?.order?.id || receipt?.id || null });
  await sleep(350);
  return true;
}

async function sellAll(held, prices, reason) {
  let n = 0;
  for (const [sym, pos] of Object.entries(held)) {
    if (await send(sym, 'sell', pos.qty, prices[sym] || pos.avg || 1, reason)) n += 1;
  }
  return n;
}

// --- One cycle ------------------------------------------------------------
async function cycle() {
  const ny = nyNow();
  const inSession = ny.close !== null && ny.minute >= OPEN_MIN + 5 && ny.minute < ny.close - 8;
  if (!inSession) { log('idle', { ny: `${ny.date} ${ny.minute}`, reason: ny.close === null ? 'no_session' : 'outside_hours' }); return; }

  const [equity, held] = await Promise.all([equityUsd(), holdings()]);
  state.highWater = Math.max(state.highWater || 0, equity); save();

  if (Date.now() >= FLATTEN_UTC) {
    const prices = {}; for (const s of Object.keys(held)) prices[s] = (await bars(s).catch(() => ({}))).price;
    log('flatten', { equity: Math.round(equity), names: Object.keys(held) });
    await sellAll(held, prices, 'final_flatten');
    return;
  }

  const signals = (await Promise.all(UNIVERSE.map((s) => bars(s).catch((e) => { log('data_skip', { s, err: String(e.message) }); return null; })))).filter(Boolean);
  if (signals.length < 6) { log('cycle_skip', { reason: 'thin_data', got: signals.length }); return; }
  const priceOf = Object.fromEntries(signals.map((s) => [s.symbol, s.price]));

  // Stops first: a name 2.5% under water leaves, whatever the model says.
  for (const [sym, pos] of Object.entries(held)) {
    if (pos.avg && priceOf[sym] && priceOf[sym] < pos.avg * 0.975) {
      log('stop', { sym, avg: pos.avg, price: priceOf[sym] });
      await send(sym, 'sell', pos.qty, priceOf[sym], 'stop_loss');
      delete held[sym];
    }
  }

  // Rebalance at most three slots per session (late morning / midday / late).
  const slot = `${ny.date}:${ny.minute < 720 ? 'am' : ny.minute < 900 ? 'mid' : 'pm'}`;
  const firstBuild = Object.keys(held).length === 0;
  if (!firstBuild && state.lastRebalanceSlot === slot) {
    log('hold', { equity: Math.round(equity), held: Object.keys(held), slot });
    return;
  }

  const { weights, breadth, gross } = targets(signals, ny);
  const drawdown = state.highWater ? 1 - equity / state.highWater : 0;
  const scale = drawdown > 0.012 ? 0.4 : 1; // de-risk after a real dip
  log('targets', { equity: Math.round(equity), breadth, gross, scale, weights });

  // Sells before buys so cash recycles; skip dust adjustments.
  for (const [sym, pos] of Object.entries(held)) {
    const want = (weights[sym] || 0) * scale * equity;
    const have = pos.qty * (priceOf[sym] || pos.avg || 0);
    if (have - want > MIN_TRADE_USD && priceOf[sym]) {
      await send(sym, 'sell', Math.min(pos.qty, (have - want) / priceOf[sym]), priceOf[sym], 'rebalance_trim');
    }
  }
  const after = await holdings();
  for (const [sym, w] of Object.entries(weights)) {
    if (!priceOf[sym]) continue;
    const want = w * scale * equity;
    const have = (after[sym]?.qty || 0) * priceOf[sym];
    if (want - have > MIN_TRADE_USD) {
      // Cap any single order at 12% of equity: a stale quote or a bad print
      // can then only mis-size one slice, and the next slot tops it up.
      const orderUsd = Math.min(want - have, equity * 0.12);
      await send(sym, 'buy', orderUsd / priceOf[sym], priceOf[sym], firstBuild ? 'initial_build' : 'rebalance_add');
    }
  }
  state.lastRebalanceSlot = slot; save();
}

log('boot', { commit8: cfg.commit8, dry: cfg.dry, pollSeconds: cfg.pollMs / 1000 });
for (;;) {
  try { await cycle(); } catch (err) { log('cycle_error', { err: String(err.message || err).slice(0, 300) }); }
  await sleep(cfg.pollMs);
}
