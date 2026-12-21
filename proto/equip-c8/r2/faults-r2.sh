#!/bin/sh
# Planted faults for the Option B round 2 prototype: each copy of eqb.js breaks one promise; test-r2.cjs must FAIL
# (exit 1). A crash (exit 2) does not count as caught. FIXTURE=market-a NODE_PATH=$(npm root -g) sh faults-r2.sh
D=$(cd "$(dirname "$0")" && pwd); T=$(mktemp -d); caught=0; n=0
plant() { n=$((n+1)); sed "$2" "$D/eqb.js" > "$T/f$n.js"; if cmp -s "$D/eqb.js" "$T/f$n.js"; then echo "NOT PLANTED $1"; return; fi
  PROTO_JS="$T/f$n.js" node "$D/test-r2.cjs" > "$T/out$n.txt" 2>&1; r=$?
  if [ $r -eq 1 ]; then caught=$((caught+1)); echo "caught  $1 ($(grep -c '^FAIL' "$T/out$n.txt") FAIL)"; else echo "MISSED  $1 (exit $r)"; fi; }
plant "O: copies merged by seller, price and ATT" 's/if (!l || l.chat || l.b || seen.has(l)) return; seen.add(l);/var kk = l.s + "|" + l.u + "|" + (l.x || {}).ATT; if (!l || l.chat || l.b || seen.has(kk)) return; seen.add(kk);/'
plant "P: own gold rule (top of band or past it)" 's/var d = EquipRoll.display(o), tone = TONE\[d.tone\] || "unk", tag = "";/var d = EquipRoll.display(o), tone = TONE[d.tone] || "unk", tag = ""; if (o.vs_base >= EquipRoll.band(o.base) \&\& o.base > 0) { d.tone = "gold"; tone = "gold"; d.symbol = "\\u2605"; }/'
plant "P: suspicious reading shown as a normal roll" 's/if (o.cls === "suspicious") tag = "check";/if (false) tag = "check";/'
plant "Q: unknown base coloured like a known one" 's/else if (!o.base_known) tone = "plain";/else if (!o.base_known) tone = "hi";/'
plant "Most recent sorts by price" 's/s.sort === "recent" ? function (a, b) { return b.t - a.t || a.u - b.u || tie(a, b); }/s.sort === "recent" ? function (a, b) { return a.u - b.u || tie(a, b); }/'
plant "ties broken at random" 's/var tie = function (a, b) {/var tie = function (a, b) { return Math.random() - 0.5;/'
plant "sort not remembered" 's/try { localStorage.setItem(LS_SORT, v); } catch (e) {}//'
plant "switching the order forgets the chosen value" 's/var setSort = function (v) { s.sort = v;/var setSort = function (v) { s.sort = v; s.sel = null;/'
plant "max price ignored" 's/if (f.max != null \&\& c.u > f.max) return false;//'
plant "Clear all keeps filters" 's/if (a === "clear") { s.f = defaults({}).f; return redraw(); }/if (a === "clear") { return redraw(); }/'
plant "different crit pooled in one row" 's/m.sec.forEach(function (q) { k += "|" + (c.sec\[q\] ? c.sec\[q\].value : "?"); });//'
plant "filter removes the chosen value but its shops stay" 's/if (s.sel != null \&\& !R.some(function (o) { return o.k === s.sel; })) s.sel = null;//'
echo "$caught of $n planted faults caught"; rm -rf "$T"; [ $caught -eq $n ]
