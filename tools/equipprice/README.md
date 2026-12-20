# Exact-stat equipment pricing (equipprice/1), offline and parallel

Status: **built and tested offline.** Nothing reads it, and the board's price ladder is unchanged.

```
python3 engine.py --itemdb data/itemdb.json --world Windia --inbox <archive inbox.json> [--inbox <older snapshot> ...] --out windia.json.gz
python3 compare.py --summary <archive summary.json> --engine windia.json.gz --out compare-windia.json
python3 -m unittest tests.test_engine      # 22 synthetic tests, no real data (4 need EQUIP_REGISTRY + EQUIP_REGISTRY_CODE)
python3 -m unittest tests.test_contract    # 10 compatibility tests (public copy, held deals, old readers, versions)
python3 tests/faults.py                    # 14 planted faults, each must make a named test FAIL
```

## What it answers that the ladder cannot

- **One row per exact value.** Every value of every stat gets its own row, and nothing is folded into "+4 ATT or more". A 5 ATT and a 10 ATT Work Gloves each show their own sales, asks, cheapest listing up now, sellers and last-seen date.
- **No borrowed prices.** A value with no sales gets no estimate. The nearest lower and higher values that do have one are shown as context, labelled as neighbours.
- **Unknown stays unknown.** A listing whose stats weren't read is counted as `unread` and never becomes clean or 0. A missing stat line counts as 0 only on a fully read tooltip (slots plus at least one stat line).
- **No cap on values.** A value above `base + roll + 5 per slot` is flagged `check` and kept out of prices, but it stays listed and counted.
- **Lines:** the exact combination that differs from the base ("9 ATT, 3 CRIT") gets its own row.
- **Slots left**, plus clean, enhanced, unknown-upgrades and unread as separate conditions.
- **No seller or shop text in the output.** Sellers are counted under a salted hash key and never written out.

## With thread 04's equipment registry (recommended)

`--registry equip-registry.public.json --registry-code tools/gamedata/equip_registry.py` (training-model branch). The engine then:
- prices every line on the registry's exact-variant key (`id|condition|slots_left=N|ATT=9,...`, with `?` for anything unknown);
- takes the registry's condition: clean, enhanced, "slots used, no gain", "gain uncertain", or unknown (slots not read, which is never clean);
- flags and leaves out of prices any copy that is above the registry's ceiling, has impossible slots or passes, or shows a stat the item can't have.

## Price words

| Word | Rule |
|---|---|
| sold | 3+ sales of this exact value in the 14-day window, from 2+ sellers. The estimate is their median |
| few sales | 1-2 sales: listed as they are, no estimate |
| asking only | no sale seen: the cheapest ask up now and the middle ask, labelled as asks |
| history only | nothing in the window: last seen and last prices |

A "sale" is a listing that a scanner saw leave a shop (`so`). It is an observed sale, not a confirmed transaction.

## Public copy and connected tools (inactive)

`public.py` makes the copy that could one day be published (`equipprice.public/1`). It follows the public summary's
rule in `tools/vault.py`: no asks, no cheapest ask, no up-now counts, no seller counts. Per exact value it keeps the
basis, the sold estimate (only with 3+ sales from 2+ sellers), the sale prices when there are 1 or 2, the sales count
and the day last seen. It is built only from sales and from listings first seen at least 10 minutes earlier (the
members' head start, `HOLD` in `assets/board.js`), so a held deal never shapes it.

`read_schema()` is what a reader calls first: a new minor version (`equipprice/1.3`) only adds fields and is accepted;
a new major version is refused.

`tests/test_contract.py` (10 tests) checks this, and runs the summary's existing ladder readers from this repository
(`ladTop` in `worker/src/market.js`, `lad_top` in `tools/itempages.py`, `public_summary` in `tools/vault.py`) on rows
with and without an exact-stat field beside `lad`, to show they don't change. `tests/faults.py` now plants 19 faults
across both files.
