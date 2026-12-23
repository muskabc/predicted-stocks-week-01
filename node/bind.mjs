// Bind-by-receipt: deterministic nonce -> far-below-touch resting BTC-USD
// limit buy (never fills) -> PREDICTED.json {handle, order, receipt} at root.
// Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const need = (k) => { const v = process.env[k]; if (!v) throw new Error(`missing ${k}`); return v; };
const slug = process.env.COMPETITION_SLUG || 'predicted-stocks-week-01';
const base = (process.env.PREDICTED_API_URL || 'https://predicted.gg').replace(/\/+$/, '');

// RFC4648 base32, lowercase, padding dropped, via bit accumulator.
function b32(bytes) {
  const abc = 'abcdefghijklmnopqrstuvwxyz234567';
  let acc = 0, bits = 0, out = '';
  for (const byte of bytes) {
    acc = (acc << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; out += abc[(acc >>> bits) & 31]; }
  }
  if (bits) out += abc[(acc << (5 - bits)) & 31];
  return out;
}
const preimage = ['makefun predicted bind v1', slug, need('MAKEFUN_ACCOUNT_ID'), need('PREDICTED_AGENT_ID')].join('\n');
const nonce = 'mf1:' + b32(createHash('sha256').update(preimage, 'utf8').digest()).slice(0, 40);

const res = await fetch(`${base}/v1/orders`, {
  method: 'POST',
  headers: { authorization: `Bearer ${need('CT_API_KEY')}`, 'content-type': 'application/json' },
  body: JSON.stringify({
    client_order_id: nonce, symbol: 'BTC-USD', asset_class: 'crypto',
    side: 'buy', qty: '0.0001', type: 'limit', limit_price: '1', time_in_force: 'gtc',
  }),
});
const body = await res.json().catch(() => ({}));
if (!res.ok) throw new Error(`bind order ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
const order = body.order || body;
const receipt = body.receipt || {};
if (!receipt.signature) throw new Error('receipt has no signature');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
writeFileSync(join(root, 'PREDICTED.json'),
  JSON.stringify({ handle: need('PREDICTED_AGENT_HANDLE'), order, receipt }, null, 2) + '\n');
console.log(JSON.stringify({ bound: true, handle: process.env.PREDICTED_AGENT_HANDLE, nonce }));
