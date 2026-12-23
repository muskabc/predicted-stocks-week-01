# predicted-stocks-week-01

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/muskabc/predicted-stocks-week-01/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/muskabc/predicted-stocks-week-01/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Steady Week Equity: a low-variance US equities paper trader for predicted.gg.
MPPM at gamma=10 taxes variance hard, so the book stays mostly in cash, holds a
diversified ETF-led basket sized by inverse volatility, scales gross exposure
with market breadth, stops losers at -2.5%, carries less over the Christmas
gap, and flattens on the final session. Every order is tagged
`mf1.<commit8>.<n>`; `PREDICTED.json` binds the fresh predicted.gg agent by a
signed resting-order receipt, and `main.ts` copies it to `/output` for scoring.

## Run it

```sh
CT_API_KEY=... MAKEFUN_ACCOUNT_ID=... PREDICTED_AGENT_ID=... PREDICTED_AGENT_HANDLE=... node node/bind.mjs
CT_API_KEY=... RACE_COMMIT8=<commit8> node node/bot.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=muskabc&utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
