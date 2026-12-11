[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Supa24/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Supa24/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

# Token Launch Radar

Entry for the [make.fun token launch radar bounty](https://make.fun/bounty/token-radar-01):
a dashboard that ranks protocols recording no token yet by an implied token value, with a
concrete farm plan for each one.

## The model

`implied = TVL × category multiple × growth × tokenless age × chain breadth`

- **Category multiple** — the median market-cap/TVL of token-bearing protocols *in the same
  category* in the sealed snapshot, shrunk toward the global median when a category has few
  peers. Learned from the snapshot itself, never a hardcoded constant, never a name list.
- **Growth** — seven-day TVL change through a saturating curve, so a euphoric week can lift a
  value by at most 35%.
- **Tokenless age** — a survival curve: years at real TVL with no token recorded means proven
  and overdue; three weeks old means discounted.
- **Band + confidence** — every row carries a p25–p75 band from its category peers and a
  confidence label counting the evidence. The implied value is this entry's claim, stated
  with error bars; it is not a prediction that a token will be issued.

The board covers the whole watchlist plus early finds below the floor, picked by implied
value. Wrapped, staked, bridged and exchange products of tokens that already trade are
excluded; live tokens are set aside as the calibration set the multiples were learned from.

## Run it

Node 22.18+, standard library only, no network:

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the
output directory. Open `out/dashboard/index.html` in a browser to use the dashboard:
search, category/chain/confidence filters, watchlist/early toggles, sortable columns, and a
detail view per protocol with its model breakdown and farm plan.

## Layout

- `main.ts` — entry program: snapshot in, board + dashboard + dossier out
- `lib/model.ts` — calibration, scoring, farm plans, gate-mirroring validation
- `dashboard/` — the static page (`index.html`, `app.css`, `app.js`)
- `screenshots/` — board, detail and filtered views
- `vendor/makefun-board.ts` — make.fun's dossier library, as shipped in the kit
