#!/bin/sh
# Planted faults for the Option B round 3 prototype: each copy of eqb.js breaks one promise; test-r3.cjs must FAIL
# (exit 1). A crash (exit 2) does not count as caught. FIXTURE=market-a NODE_PATH=$(npm root -g) sh faults-r3.sh
D=$(cd "$(dirname "$0")" && pwd); T=$(mktemp -d); caught=0; n=0
plant() { n=$((n+1)); if [ "$n" -lt "${FROM:-1}" ] || [ "$n" -gt "${TO:-999}" ]; then return; fi; sed "$2" "$D/eqb.js" > "$T/f$n.js"; if cmp -s "$D/eqb.js" "$T/f$n.js"; then echo "NOT PLANTED $1"; return; fi
  PROTO_JS="$T/f$n.js" node "$D/test-r3.cjs" > "$T/out$n.txt" 2>&1; r=$?
  if [ $r -eq 1 ]; then caught=$((caught+1)); echo "caught  $1 ($(grep -c '^FAIL' "$T/out$n.txt") FAIL)"; else echo "MISSED  $1 (exit $r)"; fi; }
plant "O: copies merged by seller, price and ATT" 's/if (!l || l.chat || l.b || seen.has(l)) return; seen.add(l);/var kk = l.s + "|" + l.u + "|" + (l.x || {}).ATT; if (!l || l.chat || l.b || seen.has(kk)) return; seen.add(kk);/'
plant "colour alone, no signed difference" 's/var tag = !o.base_known || d.vs_base == null ? "" : d.vs_base === "0" ? "Base" : d.vs_base;/var tag = "";/' 
plant "a stat Game Data hides is shown (ATT in the Wizard Wand header)" 's/if (m.hide.indexOf(k) >= 0) return false; //'
plant "P: confirmed odd scan coloured as a normal roll" 's/var tone = !o.base_known ? "plain" : TONE\[d.tone\] || "plain";/var tone = !o.base_known ? "plain" : (d.tone === "grey" ? "hi" : TONE[d.tone]) || "plain";/' 
plant "suspicious reading hidden" 's/var k = rowKey(m, s, c), o = g\[k\]/if (c.read.cls === "suspicious") return; var k = rowKey(m, s, c), o = g[k]/'
plant "values capped at 15 over base (the old board window)" 's/}).filter(function (o) { return !s.f.listed || o.asks.length; })/}).filter(function (o) { return (o.c0.read.vs_base == null || o.c0.read.vs_base <= 15) \&\& (!s.f.listed || o.asks.length); })/'
plant "roll range printed in the header" 's/return "<b>" + b\[k\] + " " + SN\[k\] + "<\/b>";/return "<b>" + b[k] + " " + SN[k] + "<\/b> (" + (b[k] - EquipRoll.band(b[k])) + "-" + (b[k] + EquipRoll.band(b[k])) + ")";/'
plant "a natural/scroll breakdown printed on scrolled copies" 's/var lab = small || named ? SN\[o.stat\] + " " : "";/if (o.condition === "scrolled") tag += " +10 scr"; var lab = small || named ? SN[o.stat] + " " : "";/' 
plant "Q: unknown base coloured like a known one" 's/var tone = !o.base_known ? "plain" :/var tone = !o.base_known ? "hi" :/' 
plant "Most recent sorts by price" 's/s.sort === "recent" ? function (a, b) { return b.t - a.t || a.u - b.u || tie(a, b); }/s.sort === "recent" ? function (a, b) { return a.u - b.u || tie(a, b); }/'
plant "ties broken at random" 's/var tie = function (a, b) {/var tie = function (a, b) { return Math.random() - 0.5;/'
plant "sort not remembered" 's/try { localStorage.setItem(LS_SORT, v); } catch (e) {}//'
plant "switching the order forgets the chosen value" 's/var setSort = function (v) { s.sort = v;/var setSort = function (v) { s.sort = v; s.sel = null;/'
plant "max price ignored" 's/if (f.max != null \&\& c.u > f.max) return false;//'
plant "Clear all keeps filters" 's/if (a === "clear") { s.f = defaults({}).f; return redraw(); }/if (a === "clear") { return redraw(); }/'
plant "different crit pooled in one row" 's/m.sec.forEach(function (q) { k += "|" + (c.sec\[q\] ? c.sec\[q\].value : "?"); });//'
plant "filter removes the chosen value but its shops stay" 's/if (s.sel != null \&\& !R.some(function (o) { return o.k === s.sel; })) s.sel = null;//'
plant "scrolled copy above base coloured green" 's/var tone = !o.base_known ? "plain" : TONE\[d.tone\] || "plain";/var tone = !o.base_known ? "plain" : o.condition === "scrolled" \&\& o.vs_base > 0 ? "hi" : TONE[d.tone] || "plain";/' 
plant "slots written as 5/7" 's/left + (left === 1 ? " slot left" : " slots left")/left + "\/7 left"/' 
plant "shop title shown instead of the seller's in-game name" 's/esc(c.ign) + "<\/small>"/esc(c.shop || c.ign) + "<\/small>"/' 
echo "$caught of $n planted faults caught"; rm -rf "$T"; [ $caught -eq $n ]
