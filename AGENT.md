# AGENT.md — predicted-stocks-week-01 entry

- Sandbox: `main.ts` copies `PREDICTED.json` to `/output/PREDICTED.json`; no secrets, no network.
- Live bot: `node/bot.mjs` on the entrant's host against https://predicted.gg with `CT_API_KEY`.
- Bind: `node/bind.mjs` writes the signed receipt to `PREDICTED.json` at the repo root.
- Orders: stock class only, tagged `mf1.<commit8>.<n>`, NYSE regular sessions Dec 23/24/28/29/30 only.
