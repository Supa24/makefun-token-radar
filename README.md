# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Supa24/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Supa24/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Signal Radar: a token launch radar that ranks pre-token protocols by an implied value calibrated on the snapshot's own live markets. Instead of one flat TVL multiple, the model takes, for each category, the median market-cap-to-TVL ratio of the protocols in that category whose token already trades, then adjusts for seven-day TVL growth, for how long the protocol has run with no token, and for multi-chain reach. The board covers the whole house watchlist plus every own-product pre-token protocol below the floor, each with a concrete farm plan (action, cost, time) derived from its category, chain, TVL and age. The dashboard is sortable and filterable, with a per-protocol detail view showing the model's arithmetic, a separate view of the protocols that already trade, and a model panel that states the calibration. It runs offline on a sealed DefiLlama snapshot and writes byte-identical output on every run.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22.18 or later, standard library only. The program writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output directory.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
