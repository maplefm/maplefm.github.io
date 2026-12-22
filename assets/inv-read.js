// Reads the Item Inventory window from a picture, in the browser. No upload, no download but our own icon sheet.
//   lib = await InvRead.load(iconsJsonUrl, iconsPngUrl, digitsJsonUrl)
//   InvRead.read(imageData, lib) -> { windows: [{ tab, box, slots: [{ slot, state, q, qSure, cands:[{names,id,score}] }] }] }
// state: "sure" one picture fits clearly · "pick" the picture is shared by several items (scrolls) · "unsure" best guess
// · "unread" nothing fits. An empty slot is left out.
(function (root) {
  var S = 32, PX = 36, PY = 34, OX = 8, OY = 50, WW = 209, WH = 289, P = 4;
  var BG = [225, 223, 213];
  function build(meta, px, W, digits) {
    var n = meta.sz.length, C = meta.cols, T = new Array(n), names = {}, ids = {};
    meta.items.forEach(function (r) { (names[r[2]] = names[r[2]] || []).push(r[0]); (ids[r[2]] = ids[r[2]] || []).push(r[1]); });
    for (var g = 0; g < n; g++) {
      var w = meta.sz[g][0], h = meta.sz[g][1], ax = (g % C) * 40, ay = ((g / C) | 0) * 40, x0 = Math.round((S - w) / 2 + 0.01), y0 = S - h;
      // the icon as it sits on an empty slot, with a margin so it can be moved about; m = 1 where the icon is solid, 2 on its shadow
      var N = S + 2 * P, rgb = new Uint8Array(N * N * 3), m = new Uint8Array(N * N), co = new Float32Array(192), cn = new Float32Array(64);
      for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
        var ix = x - P - x0, iy = y - P - y0, k = (y * N + x), a = 0, p = 0;
        if (ix >= 0 && iy >= 0 && ix < w && iy < h) { p = ((ay + iy) * W + ax + ix) * 4; a = px[p + 3]; }
        for (var c = 0; c < 3; c++) rgb[k * 3 + c] = a ? (px[p + c] * a + BG[c] * (255 - a)) / 255 : BG[c];
        m[k] = a >= 200 ? 1 : a ? 2 : 0;
        if (x >= P && y >= P && x < N - P && y < N - P) { var ce = ((y - P) >> 2) * 8 + ((x - P) >> 2); for (c = 0; c < 3; c++) co[ce * 3 + c] += rgb[k * 3 + c] / 16; }
      }
      T[g] = { rgb: rgb, m: m, co: co, names: names[g], ids: ids[g], g: g };
    }
    return { T: T, N: S + 2 * P, digits: digits };
  }
  function tabOf(id) { return id < 2e6 ? 0 : id < 3e6 ? 1 : id < 4e6 ? 2 : id < 5e6 ? 3 : 4; }
  // the red line under the tabs: one long flat red shape. Its width gives the scale, so any zoom works
  function lines(d, W, H) {
    var out = [], open = [], y, i;
    for (y = 0; y < H; y++) {
      var runs = [], x0 = -1, last = -9;
      for (var x = 0; x <= W; x++) {
        var p = (y * W + x) * 4, r = d[p], hit = x < W && r > 110 && d[p + 1] < r * 0.55 && d[p + 2] < r * 0.65;
        if (hit) { if (x0 < 0) x0 = x; last = x; } else if (x0 >= 0 && (x - last > 3 || x === W)) { if (last - x0 > 50) runs.push([x0, last + 1]); x0 = -1; }
      }
      var next = [];
      runs.forEach(function (u) { var o = null; for (var k = 0; k < open.length; k++) if (Math.abs(open[k].x0 - u[0]) < 5 && Math.abs(open[k].x1 - u[1]) < 5) { o = open[k]; break; } if (o) { o.bot = y + 1; o.n++; o.x0 = Math.min(o.x0, u[0]); o.x1 = Math.max(o.x1, u[1]); } else { o = { x0: u[0], x1: u[1], bot: y + 1, n: 1 }; out.push(o); } next.push(o); });
      open = next;
    }
    return out.filter(function (o) { return o.n <= (o.x1 - o.x0) * 0.05 + 4; }).slice(0, 40);
  }
  // the window, redrawn at its natural size (box filter when shrinking, smooth when growing)
  function resample(d, W, H, bx, by, s) {
    var o = new Float32Array(WW * WH * 3), k = Math.abs(s - 1) < 0.01 ? 1 : Math.max(1, Math.round(s * 2));
    for (var y = 0; y < WH; y++) for (var x = 0; x < WW; x++) {
      var r = 0, g = 0, b = 0, n = 0;
      for (var a = 0; a < k; a++) for (var c = 0; c < k; c++) {
        var fx = bx + (x + (c + 0.5) / k) * s - 0.5, fy = by + (y + (a + 0.5) / k) * s - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
        if (ix < 0 || iy < 0 || ix >= W - 1 || iy >= H - 1) { ix = Math.min(Math.max(ix, 0), W - 2); iy = Math.min(Math.max(iy, 0), H - 2); tx = ty = 0; }
        var p = (iy * W + ix) * 4, q = p + W * 4, w0 = (1 - tx) * (1 - ty), w1 = tx * (1 - ty), w2 = (1 - tx) * ty, w3 = tx * ty;
        r += d[p] * w0 + d[p + 4] * w1 + d[q] * w2 + d[q + 4] * w3; g += d[p + 1] * w0 + d[p + 5] * w1 + d[q + 1] * w2 + d[q + 5] * w3; b += d[p + 2] * w0 + d[p + 6] * w1 + d[q + 2] * w2 + d[q + 6] * w3; n++;
      }
      var i = (y * WW + x) * 3; o[i] = r / n; o[i + 1] = g / n; o[i + 2] = b / n;
    }
    return o;
  }
  function med(a) { a.sort(function (x, y) { return x - y; }); return a.length ? a[a.length >> 1] : 0; }
  function white(o, seen) {      // the strip between slots is one near-white colour: how true it is, and the picture's colour cast
    var v = [[], [], []]; for (var r = 0; r < 6; r++) for (var c = 0; c < 4; c++) for (var y = 4; y < 28; y += 3) { if (!seen(OX + c * PX + 34, OY + r * PY + y)) continue; var i = ((OY + r * PY + y) * WW + OX + c * PX + 34) * 3; for (var k = 0; k < 3; k++) v[k].push(o[i + k]); }
    var m = v.map(function (a) { return med(a.slice()); }), dev = med(v[1].map(function (z) { return Math.abs(z - m[1]); })); return { m: m, dev: dev };
  }
  // how sharply the slots' dark top and left edges fall where they should, averaged over the grid (0 = no grid here)
  function gridFit(d, W, H, bx, by, s, part) {
    function at(x, y) { var fx = bx + (x + 0.5) * s - 0.5, fy = by + (y + 0.5) * s - 0.5, ix = fx | 0, iy = fy | 0; if (fx < 0 || fy < 0 || ix >= W - 1 || iy >= H - 1) return -1; var tx = fx - ix, ty = fy - iy, p = (iy * W + ix) * 4 + 1, q = p + W * 4; return (d[p] * (1 - tx) + d[p + 4] * tx) * (1 - ty) + (d[q] * (1 - tx) + d[q + 4] * tx) * ty; }
    var e = 0, n = 0;
    for (var r = 0; r < 6; r++) for (var c = 0; c < 5; c++) { var X = OX + c * PX, Y = OY + r * PY; for (var t = 3; t < 30; t += 3) {
      var a = at(X - 1, Y + t), b = at(X, Y + t), f = at(X + t, Y - 1), g = at(X + t, Y); if (a < 0 || b < 0 || f < 0 || g < 0) { if (!part) n += 2; continue; }
      e += Math.max(-15, Math.min(45, a - b)) + Math.max(-15, Math.min(45, f - g)); n += 2; } }
    return n < 60 ? 0 : e / n;
  }
  // how clearly the slots' left edges stand out: pale rows have none
  function sideFit(d, W, H, B) {
    function at(x, y) { x = Math.round(B.x + (x + 0.5) * B.s - 0.5); y = Math.round(B.y + (y + 0.5) * B.s - 0.5); return x < 0 || y < 0 || x >= W || y >= H ? -1 : d[(y * W + x) * 4 + 1]; }
    var e = 0, n = 0; for (var r = 0; r < 6; r++) for (var c = 0; c < 5; c++) for (var t = 3; t < 30; t += 3) { var a = at(OX + c * PX - 1, OY + r * PY + t), b = at(OX + c * PX, OY + r * PY + t); if (a < 0 || b < 0) continue; e += Math.max(-15, Math.min(45, a - b)); n++; }
    return n ? e / n : 0;
  }
  // draw a digit on the working picture (rgb, N x N), and read a whole number off a slot when we know what is under it
  function stamp(o, N, D, x, oy) { for (var y = 0; y < D.h; y++) for (var i = 0; i < D.w; i++) { var q = D.p[y * D.w + i], al = q[3] / 255; if (!al || x + i >= N || oy + y >= N) continue; var z = ((oy + y) * N + x + i) * 3; for (var c = 0; c < 3; c++) o[z + c] = q[c] * al + o[z + c] * (1 - al); } }
  // error of the drawn picture against the slot inside a box, after the same softening the screenshot went through
  function boxErr(sl, o, N, a, x0, y0, x1, y1) {
    var e = 0, n = 0, w0 = (1 - 2 * a) * (1 - 2 * a), w1 = a * (1 - 2 * a), w2 = a * a;
    for (var y = y0; y < y1; y++) for (var x = x0; x < x1; x++) { var z = (y * N + x) * 3, up = N * 3, t = 0;
      for (var c = 0; c < 3; c++) { var k = z + c, v = a ? w0 * o[k] + w1 * (o[k - 3] + o[k + 3] + o[k - up] + o[k + up]) + w2 * (o[k - up - 3] + o[k - up + 3] + o[k + up - 3] + o[k + up + 3]) : o[k]; t += Math.abs(v - sl[k]); }
      e += Math.min(120, t / 3); n++; }
    return n ? e / n : 0;
  }
  function readNumber(sl, under, N, dig, a, wide) {
    // every place the number may start; at each, the few best beginnings are carried on, because a wide digit laid over a thin
    // one and its neighbour can look better at first ("10" as "3...")
    var done = {}, oyR = [P + 21, P + 20, P + 22], oxR = [P, P - 1, P + 1];
    function end(h) { if (h.txt && (!done[h.txt] || h.gain < done[h.txt].gain)) done[h.txt] = h; }
    for (var yi = 0; yi < 3; yi++) for (var xi = 0; xi < 3; xi++) {
      var oy = oyR[yi], open = [{ o: under, txt: "", x: oxR[xi], gain: 0, worst: -99 }];
      for (var len = 0; len < 5 && open.length; len++) {
        var next = []; open.forEach(function (h) {
          if (h.txt === "0") return end(h); var more = false;
          for (var k = 0; k < 10; k++) { var D = dig[k]; if (h.x + D.w > N - 1) continue;
            var y1 = Math.min(N - 1, oy + D.h), t = h.o.slice(); stamp(t, N, D, h.x, oy);
            var e = (boxErr(sl, t, N, a, h.x, oy, h.x + D.w, y1) - boxErr(sl, h.o, N, a, h.x, oy, h.x + D.w, y1)) * D.w / 8;
            if (e > -4) continue; next.push({ o: t, txt: h.txt + k, x: h.x + D.w, gain: h.gain + e, worst: Math.max(h.worst, e) }); more = true; }
          end(h);
        });
        next.sort(function (p, q) { return p.gain / (p.x - P + 2) - q.gain / (q.x - P + 2); }); open = next.slice(0, wide ? 5 : 2);
      }
      open.forEach(end);
    }
    var L = Object.keys(done).map(function (t) { return done[t]; }).sort(function (p, q) { return p.gain - q.gain; }); if (!L.length || L[0].gain > -7) return null;
    return { q: +L[0].txt, gain: L[0].gain, gap: L[1] ? L[1].gain - L[0].gain : 30, worst: L[0].worst, o: L[0].o };
  }
  function readWindow(d, W, H, L, lib) {
    var s0 = (L.x1 - L.x0) / 203, cx = (L.x0 + L.x1) / 2, B = null, a, b, c;
    if (L.at) B = L.at;   // found by its slots, not by the line
    else if (s0 >= 0.45 && s0 <= 6)
    for (c = -6; c <= 6; c++) for (b = -5; b <= 5; b++) for (a = -5; a <= 5; a++) { var s1 = s0 * (1 + c * 0.004), x1 = cx - 104.5 * s1 + a * 0.5 * s1, y1 = L.bot - 45 * s1 + b * 0.5 * s1, f = gridFit(d, W, H, x1, y1, s1); f -= (Math.abs(a) + Math.abs(b) + Math.abs(c)) * 0.04; if (!B || f > B.f) B = { f: f, s: s1, x: x1, y: y1 }; }
    if (!B || B.f < 5) {   // part of the line is hidden behind something, so its length says nothing: try every zoom from its left end, then its right
      B = null; [0, 1].forEach(function (end) { if (B && B.f > 9) return; for (var s1 = Math.max(0.5, s0); s1 < 4; s1 *= 1.004) for (b = -1; b <= 1; b++) for (a = -1; a <= 1; a++) { var x1 = (end ? L.x1 - 206 * s1 : L.x0 - 3 * s1) + a * 0.6 * s1, y1 = L.bot - 45 * s1 + b * 0.6 * s1, f = gridFit(d, W, H, x1, y1, s1) - (Math.abs(a) + Math.abs(b)) * 0.04; if (Math.abs(s1 - 1) < 0.002) f += 0.3; if (!B || f > B.f) B = { f: f, s: s1, x: x1, y: y1 }; } });
      if (!B || B.f < 9) return null; if (Math.abs(B.s - 1) < 0.006) { var Z = null; for (a = -9; a <= 9; a++) for (b = -3; b <= 3; b++) { var xx = Math.round(B.x) + a, yy = Math.round(B.y) + b, ff = gridFit(d, W, H, xx, yy, 1); if (!Z || ff > Z.f) Z = { f: ff, s: 1, x: xx, y: yy }; } if (Z.f >= B.f - 1) B = Z; }
    }
    if (Math.abs(B.s - 1) < 0.003 && Math.abs(B.x - Math.round(B.x)) < 0.3) { B.s = 1; B.x = Math.round(B.x); B.y = Math.round(B.y); }
    else [[0.25, 0.002], [0.12, 0.001], [0.06, 0.0005]].forEach(function (st) { var q = B; for (var a = -1; a <= 1; a++) for (var b = -1; b <= 1; b++) for (var c = -1; c <= 1; c++) { var s2 = B.s * (1 + c * st[1]), x2 = B.x + a * st[0] * B.s - 104 * (s2 - B.s), y2 = B.y + b * st[0] * B.s - 145 * (s2 - B.s), f = gridFit(d, W, H, x2, y2, s2); if (f > q.f) q = { f: f, s: s2, x: x2, y: y2 }; } B = q; });
    var s = B.s, bx = B.x, by = B.y, o = resample(d, W, H, bx, by, s), w = white(o, function (x, y) { x = bx + x * s; y = by + y * s; return x >= 0 && y >= 0 && x < W - 1 && y < H - 1; });
    if (w.m[1] < 120 || w.dev > 14) return null;
    for (var i = 0; i < o.length; i++) o[i] = Math.min(255, o[i] * [245, 246, 247][i % 3] / w.m[i % 3]);
    lib.guess = false; var tab = -1, guessed = false, lit = []; for (var j = 0; j < 6; j++) { if (by + 27 * s < 0 || bx + (5 + j * 34) * s < 0 || bx + (35 + j * 34) * s > W) continue; var a = 0, n = 0; for (var y = 27; y < 40; y++) for (var x = 0; x < 30; x++) { var p = (y * WW + 5 + j * 34 + x) * 3; a += o[p] - o[p + 1]; n++; } a /= n; if (a > 25) lit.push([a, j]); }
    var away = 0, N = lib.N, slots = [], sl = new Float32Array(N * N * 3), todo = [];
    for (var k = 0; k < 30; k++) {
      var X = OX + (k % 5) * PX, Y = OY + ((k / 5) | 0) * PY, fg = 0; if (bx + (X + 5) * s < 0 || by + (Y + 5) * s < 0 || bx + (X + 30) * s > W || by + (Y + 31) * s > H) { if (bx + (X + 34) * s > 4 && by + (Y + 33) * s > 4 && bx + X * s < W - 4 && by + Y * s < H - 4) away++; continue; }
      for (y = 0; y < N; y++) for (x = 0; x < N; x++) { p = ((Y + y - P) * WW + X + x - P) * 3; var z = (y * N + x) * 3; sl[z] = o[p]; sl[z + 1] = o[p + 1]; sl[z + 2] = o[p + 2]; }
      for (y = P + 3; y < P + 30; y++) for (x = P + 3; x < P + 30; x++) { z = (y * N + x) * 3; if ((Math.abs(sl[z] - BG[0]) + Math.abs(sl[z + 1] - BG[1]) + Math.abs(sl[z + 2] - BG[2])) / 3 > 26) fg++; }
      if (fg < 24) continue;
      todo.push([sl.slice(), k, sides(o, X, Y)]);
    }
    // which tab is lit. Something red lying on the window can look lit too: then the tab whose items fit best is the one
    lit.sort(function (p, q) { return q[0] - p[0]; }); if (lit.length) tab = lit[0][1];
    if (lit.length > 1 && todo.length) { var tb = 1e9, few = todo.filter(function (t) { return t[2] > 2; }).slice(0, 3); lit.slice(0, 3).forEach(function (l) { var e = 0; few.forEach(function (t) { e += Math.min(40, matchSlot(t[0], N, lib, l[1], t[1], 0.07).cands[0].score); }); if (e < tb - 1) { tb = e; tab = l[1]; } }); }
    // the items themselves say which tab this is when the tabs are cut off, or when what looked like the lit tab was something else
    if (todo.length > 1) { var tv = [0, 0, 0, 0], tn = 0; todo.slice(0, tab < 0 ? 8 : 4).forEach(function (t) { if (t[2] < 3) return; var z = matchSlot(t[0], N, lib, -1, t[1], 0.07), has = {}; if (z.state !== "sure" && z.state !== "pick") return; tn++; z.cands[0].ids.forEach(function (id) { has[tabOf(id)] = 1; }); for (var q in has) if (q < 4) tv[q]++; }); var ti = tv.indexOf(Math.max.apply(null, tv)); if ((tab < 0 ? tn > 1 : tn > 2 && tab < 4 && tv[tab] < tn * 0.5) && tv[ti] >= tn * 0.8 && tv.filter(function (v) { return v === tv[ti]; }).length === 1) { tab = ti; guessed = true; } }
    lib.guess = guessed;
    // how soft is this picture? try a few levels on the first slots and keep the one that fits
    var soft = 0, sb = 1e9; if (todo.length) [0, 0.07, 0.13, 0.2].forEach(function (a) { var e = 0; todo.slice(0, 3).forEach(function (t) { e += Math.min(30, matchSlot(t[0], N, lib, tab, t[1], a).cands[0].score); }); if (e < sb - 0.01) { sb = e; soft = a; } });
    var hidden = 0; slots = todo.map(function (t) { var z = matchSlot(t[0], N, lib, tab, t[1], soft); z.sides = t[2]; return z; }).filter(function (z) {
      // something else is on top of this slot: say so, don't call it an item we can't read
      if (z.sides < 3 && (z.state === "unread" || z.state === "unsure") && z.cands[0].score > 24) { hidden++; return false; } return true; });
    // compression spoils every slot alike, so what counts as a wrong patch follows the picture's own usual level
    var sp = slots.filter(function (z) { return z.state === "sure" || z.state === "pick"; }).map(function (z) { return z.spot; }), usual = sp.length > 2 ? med(sp) : 12, limit = 44 + Math.max(0, Math.min(40, usual) - 12);
    slots.forEach(function (z) { if (z.spot > limit && (z.state === "sure" || z.state === "pick")) z.state = "unsure"; });
    // a red ribbon in the scenery can look like the window's line: no lit tab, a weak grid and nothing recognised means it isn't a bag
    if ((tab < 0 || guessed) && B.f < 12 && slots.filter(function (z) { return z.state === "unread" || z.state === "unsure"; }).length >= slots.length * 0.7) return null;
    return { tab: tab, box: { x: bx, y: by, w: WW * s, h: WH * s, s: s }, fit: B.f, side: sideFit(d, W, H, B), soft: soft, slots: slots, hidden: hidden, cut: away };
  }
  // how many of a slot's four sides look like a slot: light strip outside, darker inside
  function sides(o, X, Y) { function g(x, y) { return o[(y * WW + x) * 3 + 1]; } var n = [0, 0, 0, 0], t; for (t = 4; t < 30; t += 2) { n[0] += g(X - 1, Y + t) > 228 ? 1 : 0; n[1] += g(X + t, Y - 1) > 228 ? 1 : 0; n[2] += g(X + 34, Y + t) > 228 ? 1 : 0; n[3] += g(X + t, Y + 33) > 228 ? 1 : 0; } return n.filter(function (z) { return z >= 10; }).length; }
  // the small clock the game draws on the corner of a time-limited item
  function clockOn(sl, N, C) { var best = 99; if (!C) return false; for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) { var e = 0, n = 0; for (var y = 0; y < C.h; y++) for (var x = 0; x < C.w; x++) { if ((x - 5) * (x - 5) + (y - 5) * (y - 5) > 27) continue; var q = C.p[y * C.w + x], p = ((P + y + dy) * N + P + x + dx) * 3; e += (Math.abs(sl[p] - q[0]) + Math.abs(sl[p + 1] - q[1]) + Math.abs(sl[p + 2] - q[2])) / 3; n++; } best = Math.min(best, e / n); } return best < 60; }
  function closer(sl, A, B, N, a, clk) {
    var da = 0, db = 0, n = 0; if (!A.b) A.b = blur(A.o, N, a); if (!B.b) B.b = blur(B.o, N, a);
    for (var y = P + 1; y < N - P - 1; y++) for (var x = P + 1; x < N - P - 1; x++) { if (clk && x < P + 13 && y < P + 13) continue; var p = (y * N + x) * 3, t = 0, u = 0, v = 0; for (var c = 0; c < 3; c++) { t += Math.abs(A.b[p + c] - B.b[p + c]); u += Math.abs(sl[p + c] - A.b[p + c]); v += Math.abs(sl[p + c] - B.b[p + c]); } if (t < 90) continue; n++; da += Math.min(u, 400); db += Math.min(v, 400); }
    return n < 14 ? 0.5 : da / (da + db + 1);
  }
  // the worst small patch of the icon. An item we have no picture of is often another's shape in other colours: near enough on
  // the whole, plainly wrong in one place
  function worstPatch(sl, A, N, a, clk) {
    if (!A.b) A.b = blur(A.o, N, a); var w = 0, K = 5, y, x, i, c;
    for (y = P + 1; y < N - P - K; y += 2) for (x = P + 1; x < N - P - K; x += 2) { if (clk && x < P + 15 && y < P + 15 || y + K > P + 19 && x < P + 3 + 8 * (A.num ? String(A.num.q).length : 1)) continue; var e = [0, 0, 0], n = 0, g1 = 0, g2 = 0; for (i = 0; i < K; i++) for (c = 0; c < K; c++) { var yy = y + i - A.dy, xx = x + c - A.dx; if (yy < 0 || xx < 0 || yy >= N || xx >= N || A.t.m[yy * N + xx] !== 1) continue; var p = ((y + i) * N + x + c) * 3; n++; var g = A.o[p] + A.o[p + 1] + A.o[p + 2]; g1 += g; g2 += g * g; e[0] += sl[p] - A.b[p]; e[1] += sl[p + 1] - A.b[p + 1]; e[2] += sl[p + 2] - A.b[p + 2]; } if (n < 16) continue; w = Math.max(w, (Math.abs(e[0]) + Math.abs(e[1]) + Math.abs(e[2])) / n - 0.12 * Math.sqrt(Math.max(0, g2 / n - g1 * g1 / n / n))); }
    return w;
  }
  function blur(o, N, a) { if (!a) return o; var t = new Float32Array(o.length), v = new Float32Array(o.length), c = 1 - 2 * a, i, up = N * 3; for (i = 3; i < o.length - 3; i++) t[i] = c * o[i] + a * (o[i - 3] + o[i + 3]); for (i = up; i < o.length - up; i++) v[i] = c * t[i] + a * (t[i - up] + t[i + up]); return v; }
  function matchSlot(sl, N, lib, tab, k, a) {
    var T = lib.T, g, c, i, x, y, num = tab !== 0, clk = clockOn(sl, N, lib.clock), X9 = P + 13, Y9 = P + 13;
    // coarse look, 4 px cells; the two bottom rows of cells may sit under a number, so they count for less
    var co = new Float32Array(192);
    for (y = 0; y < 8; y++) for (x = 0; x < 8; x++) { c = y * 8 + x; for (var b = 0; b < 4; b++) for (var f = 0; f < 4; f++) { i = (P + y * 4 + b) * N + P + x * 4 + f; for (var h = 0; h < 3; h++) co[c * 3 + h] += sl[i * 3 + h] / 16; } }
    var L = [];
    for (g = 0; g < T.length; g++) { if (tab >= 0 && tab < 4 && !T[g].ids.some(function (id) { return tabOf(id) === tab; })) continue; var e = 0, t = T[g].co; for (c = 0; c < 64; c++) { var v = Math.min(240, Math.abs(co[c * 3] - t[c * 3]) + Math.abs(co[c * 3 + 1] - t[c * 3 + 1]) + Math.abs(co[c * 3 + 2] - t[c * 3 + 2])); if (clk && (c & 7) < 3 && c < 24) continue; e += num && c > 39 ? v * 0.4 : v; } L.push([e, g]); }
    L.sort(function (p, q) { return p[0] - q[0]; }); L = L.slice(0, 60);
    var yN = num ? P + 20 : N - P;   // rows above any number
    // each candidate is tried in 49 places; a place is given up as soon as it is worse than this icon's best, or than eight better icons
    var top8 = [1e9, 1e9, 1e9, 1e9, 1e9, 1e9, 1e9, 1e9], sweep = [0, 1, -1, 2, -2, 3, -3];
    var R = L.map(function (l) {
      var t = T[l[1]], best = 1e9, bx = 0, by = 0, tr = t.rgb, tm = t.m, full = 0, x, y, i;
      for (y = P + 1; y < N - P; y++) for (x = P + 1 + (y & 1); x < N - P; x += 2) { if (tm[y * N + x] !== 2 && !(clk && x < X9 && y < Y9)) full += (tm[y * N + x] ? 1 : 0.6) * (y >= yN ? 0.25 : 1); }
      for (var iy = 0; iy < 7; iy++) for (var ix = 0; ix < 7; ix++) {
        var dy = sweep[iy], dx = sweep[ix], e = 0, n = 0, lim = Math.min(best, top8[7] * 1.05) * full * 1.12, out = false;
        for (y = P + 1; y < N - P; y++) { var rw = y >= yN ? 0.25 : 1, off = -(dy * N + dx); for (x = P + 1 + (y & 1); x < N - P; x += 2) {
          i = y * N + x; var m = tm[i + off]; if (m === 2 || (clk && x < X9 && y < Y9)) continue;
          var p = i * 3, q = (i + off) * 3, a0 = sl[p] - tr[q], a1 = sl[p + 1] - tr[q + 1], a2 = sl[p + 2] - tr[q + 2], v = ((a0 < 0 ? -a0 : a0) + (a1 < 0 ? -a1 : a1) + (a2 < 0 ? -a2 : a2)) / 3, w = (m ? 1 : 0.6) * rw; e += (v > 110 ? 110 : v) * w; n += w; }
          if (e > lim) { out = true; break; } }
        if (out) continue; e /= n; if (e < best) { best = e; bx = dx; by = dy; }
      }
      if (best < top8[7]) { top8[7] = best; top8.sort(function (p, q) { return p - q; }); }
      return { t: t, g: l[1], pre: best, dx: bx, dy: by };
    }).sort(function (p, q) { return p.pre - q.pre; }).slice(0, 8);
    // the close look: draw icon + number as the game would, soften it the same way, compare everything
    R.forEach(function (r, ri) {
      var o = new Float32Array(N * N * 3), t = r.t, y, x, c;
      for (y = 0; y < N; y++) for (x = 0; x < N; x++) { var yy = y - r.dy, xx = x - r.dx, inn = yy >= 0 && xx >= 0 && yy < N && xx < N, j = (yy * N + xx) * 3, z = (y * N + x) * 3; for (c = 0; c < 3; c++) o[z + c] = inn ? t.rgb[j + c] : BG[c]; }
      r.num = num ? readNumber(sl, o, N, lib.digits, a, ri < 3) : null; if (r.num) o = r.num.o;
      var e = 0, n = 0;
      for (y = P + 1; y < N - P - 1; y++) for (x = P + 1; x < N - P - 1; x++) { var m = t.m[Math.max(0, (y - r.dy)) * N + x - r.dx]; if (m === 2 || (clk && x < X9 && y < Y9)) continue; var w = m ? 1 : 0.5; e += boxErr(sl, o, N, a, x, y, x + 1, y + 1) * w; n += w; }
      r.score = e / n; r.names = t.names; r.ids = t.ids; r.o = o;
    });
    R.sort(function (p, q) { return p.score - q.score; });
    var A = R[0], B = R[1] || { score: 99 }, ratio = B.score / Math.max(1.5, A.score);
    var uniq = {}; A.names.forEach(function (nm, z) { if (!(tab >= 0 && tab < 4) || tabOf(A.ids[z]) === tab) uniq[nm] = 1; });
    // a compressed picture is a little wrong everywhere, so also ask only where two icons differ: which one is the picture closer to?
    var clear = A.score < 26 && R.slice(1).every(function (r) { return closer(sl, A, r, N, a, clk) < 0.34; });
    var fit = clear || A.score < 20 && ratio > (A.score > 12 ? 1.45 : 1.25) && B.score - A.score > 1.6;
    // the tab was worked out, not seen: a picture that items on another tab also use stays a question
    if (lib.guess) A.names.forEach(function (nm) { uniq[nm] = 1; });
    var state = A.score > 30 ? "unread" : fit ? (Object.keys(uniq).length > 1 ? "pick" : "sure") : "unsure", q = A.num;
    return { slot: k, spot: worstPatch(sl, A, N, a, clk), timed: clk, state: state, q: q ? q.q : null, qSure: !!q && state !== "unread" && q.gap > 6 && q.worst < -12, qd: q && { gap: q.gap, worst: q.worst }, ratio: ratio, cands: R.slice(0, 6).map(function (r) { var nn = [], ii = []; [0, 1].forEach(function (other) { if (other && !lib.guess) return; r.names.forEach(function (nm, z) { if ((tab >= 0 && tab < 4 && tabOf(r.ids[z]) !== tab ? 1 : 0) !== other) return; nn.push(nm); ii.push(r.ids[z]); }); }); return { g: r.g, score: r.score, names: nn, ids: ii }; }) };
  }
  // the slots' own pattern: light strip then dark edge, every 36 across and 34 down. Finds the window when its red line is
  // covered or cut away, at any zoom, and also when only part of the window is in the picture
  function lattice(d0, W0, H0, f) {
    var W = Math.floor(W0 / f), H = Math.floor(H0 / f), G = new Uint8Array(W * H), Q = new Uint8Array(W * H), x, y, p, i, k; if (W < 60 || H < 60) return null;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) { var r = 0, g = 0, b = 0; for (i = 0; i < f; i++) for (k = 0; k < f; k++) { p = ((y * f + i) * W0 + x * f + k) * 4; r += d0[p]; g += d0[p + 1]; b += d0[p + 2]; } var ff = f * f; r /= ff; g /= ff; b /= ff; G[y * W + x] = g; Q[y * W + x] = g > 165 && Math.abs(r - g) < 26 && Math.abs(g - b) < 34 ? 1 : 0; }
    function edges(step, other, n, m) {   // points where a light strip drops into a slot's dark edge, two in a row along the edge
      var out = [], a, b; for (b = 0; b < n; b++) { var line = []; for (a = 2; a < m - 1; a++) { p = b * other + a * step; var v = Math.max(G[p - step], G[p - 2 * step]) - G[p]; if (v < 11 || !(Q[p - step] || Q[p - 2 * step]) || !Q[p]) continue; if (line.length && a - line[line.length - 1] < 3) { continue; } line.push(a); } out.push(line); }
      return out.map(function (l, b) { var u = out[b - 1] || [], w = out[b + 1] || []; return l.filter(function (a) { return u.some(function (z) { return Math.abs(z - a) < 2; }) || w.some(function (z) { return Math.abs(z - a) < 2; }); }); });
    }
    var V = edges(1, W, H, W), U = edges(W, 1, W, H), hv = new Float32Array(90), hu = new Float32Array(90);
    function pairs(L, h) { L.forEach(function (l) { for (var i = 0; i < l.length; i++) for (var k = i + 1; k < l.length && l[k] - l[i] < 88; k++) h[l[k] - l[i]]++; }); } pairs(V, hv); pairs(U, hu);
    function peak(h, t) { var c = Math.round(t), n = h[c] + Math.max(h[c - 1] * (t < c ? 1 : 0.5), 0) + (h[c + 1] || 0) * (t > c ? 1 : 0.5), m = 0, q = 0; for (var i = c - 7; i <= c + 7; i++) if (Math.abs(i - c) > 2 && i > 3 && i < 90) { m += h[i]; q++; } return n - 2.5 * m / Math.max(1, q); }
    var S = []; for (var s = 0.62; s < 2.3; s *= 1.01) S.push([Math.min(peak(hv, 36 * s), peak(hu, 34 * s)), s]); S.sort(function (a, b) { return b[0] - a[0]; });
    var tried = [], best = null; S.forEach(function (c) { if (tried.length >= 4 || c[0] < 12 || tried.some(function (t) { return Math.abs(t / c[1] - 1) < 0.03; })) return; tried.push(c[1]); var z = place(c[1]); if (z) z.w = z.f * Math.min(1, z.e / 11); if (z && (!best || z.w > best.w)) best = z; });
    function place(s0) {
      function ends(L, d) { var o = []; L.forEach(function (l, b) { l.forEach(function (a) { if (l.some(function (z) { return Math.abs(Math.abs(z - a) - d) < 1.6; })) o.push([a, b]); }); }); return o; }
      var pv = ends(V, 36 * s0), pu = ends(U, 34 * s0).map(function (q) { return [q[1], q[0]]; }); if (pv.length < 20 || pu.length < 20) return null;
      // the part of the picture where both kinds of edge are thickest
      var cw = Math.max(1, Math.ceil(W / 24)), ch = Math.max(1, Math.ceil(H / 24)), A = new Float32Array(cw * ch), B2 = new Float32Array(cw * ch); pv.forEach(function (q) { A[(q[1] / 24 | 0) * cw + (q[0] / 24 | 0)]++; }); pu.forEach(function (q) { B2[(q[1] / 24 | 0) * cw + (q[0] / 24 | 0)]++; });
      var nx = Math.max(1, Math.round(180 * s0 / 24)), ny = Math.max(1, Math.round(204 * s0 / 24)), top = -1, X0 = 0, Y0 = 0; for (y = Math.min(0, ch - ny); y <= Math.max(0, ch - ny); y++) for (x = Math.min(0, cw - nx); x <= Math.max(0, cw - nx); x++) { var a = 0, b = 0; for (i = Math.max(0, y); i < Math.min(ch, y + ny); i++) for (k = Math.max(0, x); k < Math.min(cw, x + nx); k++) { a += Math.min(20, A[i * cw + k]); b += Math.min(20, B2[i * cw + k]); } if (Math.min(a, b) > top) { top = Math.min(a, b); X0 = x * 24; Y0 = y * 24; } }
      function near(q) { return q[0] > X0 - 30 * s0 && q[0] < X0 + 210 * s0 && q[1] > Y0 - 30 * s0 && q[1] < Y0 + 234 * s0; } pv = pv.filter(near); pu = pu.filter(near);
      function phase(L, k, per) { var c = 0, z = 0; L.forEach(function (q) { var t = q[k] / per * 6.28319; c += Math.cos(t); z += Math.sin(t); }); var n = Math.sqrt(c * c + z * z); return { n: n, o: Math.atan2(z, c) / 6.28319 * per }; }
      var w = null; for (var s = s0 * 0.97; s < s0 * 1.03; s *= 1.0015) { var a = phase(pv, 0, 36 * s), b = phase(pu, 1, 34 * s), v = a.n / pv.length + b.n / pu.length; if (!w || v > w.v) w = { v: v, s: s, x: a.o, y: b.o }; }
      // which five columns and six rows: the block whose slots show most edges
      var cells = {}, px = 36 * w.s, py = 34 * w.s, c0 = Math.floor(X0 / px) - 3, r0 = Math.floor(Y0 / py) - 3, m = null;
      function g(x, y) { x = Math.round(x); y = Math.round(y); return x < 0 || y < 0 || x >= W || y >= H ? -1 : G[y * W + x]; }
      function cell(c, r) { var id = c + "," + r; if (id in cells) return cells[id]; var X = w.x + c * px, Y = w.y + r * py, e = 0, n = 0; for (var t = 4; t < 30; t += 2) { var h1 = 0, h2 = 0, ok = 0; for (var u = -1; u <= 1; u++) { var a = Math.max(g(X + u - 1, Y + t * w.s), g(X + u - 2, Y + t * w.s)), b = g(X + u, Y + t * w.s), a2 = Math.max(g(X + t * w.s, Y + u - 1), g(X + t * w.s, Y + u - 2)), b2 = g(X + t * w.s, Y + u); if (a >= 0 && b >= 0) { ok++; if (a > 165) h1 = Math.max(h1, a - b); } if (a2 >= 0 && b2 >= 0) { ok++; if (a2 > 165) h2 = Math.max(h2, a2 - b2); } } if (ok) { n += 2; e += (h1 > 11 ? 1 : 0) + (h2 > 11 ? 1 : 0); } } return cells[id] = n > 10 ? Math.max(0, e / n - 0.4) : 0; }
      // the red line under the tabs, where it can be seen, and how much of the block lies inside the picture
      function red(X, Y) { var h = 0; for (var t = 6; t < 206; t += 10) for (var u = -1; u <= 1; u++) { var x = Math.round((X + (t - 8) * w.s) * f), y = Math.round((Y + (u - 5) * w.s) * f); if (x < 0 || y < 0 || x >= W0 || y >= H0) continue; var p = (y * W0 + x) * 4; if (d0[p] > 110 && d0[p + 1] < d0[p] * 0.55 && d0[p + 2] < d0[p] * 0.65) { h++; break; } } return h / 20; }
      for (var r = r0; r < r0 + 14; r++) for (var c = c0; c < c0 + 14; c++) { var e = 0; for (i = 0; i < 6; i++) for (k = 0; k < 5; k++) e += cell(c + k, r + i); if (e > 0.5) { var X = w.x + c * px, Y = w.y + r * py; e += 5 * red(X, Y) + 3 * Math.max(0, Math.min(W, X + 5 * px) - Math.max(0, X)) / px / 5 + 3 * Math.max(0, Math.min(H, Y + 6 * py) - Math.max(0, Y)) / py / 6; } if (!m || e > m.e + 0.01) m = { e: e, c: c, r: r }; } if (!m || m.e < 5) return null;
      var o = { s: w.s * f, x: (w.x + m.c * px - 8 * w.s) * f, y: (w.y + m.r * py - 50 * w.s) * f, e: m.e }; o.f = gridFit(d0, W0, H0, o.x, o.y, o.s, true);
      [[1, 0.006], [1, 0.006], [0.5, 0.004], [0.5, 0.004], [0.25, 0.002], [0.12, 0.001]].forEach(function (st) { var q = o; for (var a = -2; a <= 2; a++) for (var b = -2; b <= 2; b++) for (var c = -1; c <= 1; c++) { var s2 = o.s * (1 + c * st[1]), x2 = o.x + a * st[0] * o.s - 98 * (s2 - o.s), y2 = o.y + b * st[0] * o.s - 152 * (s2 - o.s), v = gridFit(d0, W0, H0, x2, y2, s2, true); if (v > q.f) q = { f: v, s: s2, x: x2, y: y2, e: o.e }; } o = q; });
      [1, 2].forEach(function (z) { if (Math.abs(o.s / z - 1) > 0.006) return; var q = null; for (var a = -3; a <= 3; a++) for (var b = -3; b <= 3; b++) { var x2 = Math.round(o.x) + a, y2 = Math.round(o.y) + b, v = gridFit(d0, W0, H0, x2, y2, z, true); if (!q || v > q.f) q = { f: v, s: z, x: x2, y: y2, e: o.e }; } if (q.f > o.f - 1) o = q; }); return o;
    }
    return best && best.w > 5 ? best : null;
  }
  function read(im, lib) {
    var out = [], d = im.data, W = im.width, H = im.height, G = null;
    // other game windows have pale rows too (Character Stat). Where nothing is recognised, only slots with clear left edges are an
    // inventory: 21 and up on real screenshots, 9 at most on the others. Its unknown items are then still listed
    function real(w) { return w.side > 15 || w.slots.some(function (z) { return z.state === "sure" || z.state === "pick"; }); }
    function add(L) { var w = readWindow(d, W, H, L, lib); if (w && real(w) && !out.some(function (v) { return Math.abs(v.box.x - w.box.x) < w.box.w / 2 && Math.abs(v.box.y - w.box.y) < w.box.h / 2; })) out.push(w); }
    [1, 2, 3, 4].forEach(function (f) { if (f > 1 && (Math.min(W, H) < 170 * f || G && G.w > 13)) return; if (W * H / f / f > 9e6) return; var g = lattice(d, W, H, f); if (g && (!G || g.w > G.w)) G = g; });
    if (G) add({ x0: 0, x1: 203, bot: 0, at: G });

    lines(d, W, H).forEach(function (L) { var x = (L.x0 + L.x1) / 2; if (!out.some(function (w) { return x > w.box.x - 20 && x < w.box.x + w.box.w + 20 && L.bot > w.box.y - 20 && L.bot < w.box.y + w.box.h + 20; })) add(L); });
    return { windows: out };
  }
  function px(src) {
    if (typeof document === "undefined") return fetch(src).then(function (r) { if (!r.ok) throw new Error("picture " + r.status); return r.blob(); }).then(function (f) { return createImageBitmap(f, { premultiplyAlpha: "none", colorSpaceConversion: "none" }); }).then(function (i) { var x = new OffscreenCanvas(i.width, i.height).getContext("2d", { willReadFrequently: true }); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.width, i.height); });
    return new Promise(function (ok, bad) { var i = new Image(); i.onload = function () { var c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; var x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(i, 0, 0); ok(x.getImageData(0, 0, c.width, c.height)); }; i.onerror = function () { bad(new Error("That file isn't a picture we can open.")); }; i.src = src; });
  }
  function load(j, p, d, k) { return Promise.all([fetch(j).then(function (r) { return r.json(); }), px(p), fetch(d).then(function (r) { return r.json(); }), k ? fetch(k).then(function (r) { return r.json(); }) : null]).then(function (a) { var L = build(a[0], a[1].data, a[1].width, a[2]); L.clock = a[3]; return L; }); }
  // one slot at a known place, for a shop's rows. A sold row is faded towards white: undo that first
  function slotAt(im, lib, x0, y0, s, sold) {
    lib.guess = false;
    var N = lib.N, d = im.data, W = im.width, H = im.height, sl = new Float32Array(N * N * 3), k = Math.abs(s - 1) < 0.01 ? 1 : 2;
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) for (var c = 0; c < 3; c++) { var t = 0; for (var a = 0; a < k; a++) for (var b = 0; b < k; b++) { var fx = Math.max(0, Math.min(W - 1.01, x0 + (x - P + (b + 0.5) / k) * s - 0.5)), fy = Math.max(0, Math.min(H - 1.01, y0 + (y - P + (a + 0.5) / k) * s - 0.5)), ix = fx | 0, iy = fy | 0, u = fx - ix, v = fy - iy, p = (iy * W + ix) * 4 + c, q = p + W * 4; t += (d[p] * (1 - u) + d[p + 4] * u) * (1 - v) + (d[q] * (1 - u) + d[q + 4] * u) * v; } t /= k * k; sl[(y * N + x) * 3 + c] = sold ? Math.max(0, Math.min(255, (t - 187) * 3.75)) : t; }
    var best = null; (s === 1 ? [0, 0.07] : [0.07, 0.15]).forEach(function (a) { var z = matchSlot(sl, N, lib, -1, 0, a); if (!best || z.cands[0].score < best.cands[0].score) best = z; }); return best;
  }
  root.InvRead = { load: load, build: build, read: read, pixels: px, slotAt: slotAt };
})(typeof window !== "undefined" ? window : globalThis);
// Reads the game's item popup (the dark panel that shows when the mouse rests on an item) from a picture, in the browser.
//   P = PopRead.prep(tiptext, itemNames, bases);  PopRead.read(imageData, P) -> [{ box, name, nameSure, names, up, stats, base, lines, unread, slots, equip, statsSure }]
// It works from the game's own lettering: every item name is drawn the way the game would draw it and laid over the
// picture, and the closest one wins only when it is clearly closer than every other name. Numbers are read digit by
// digit, and a value with brackets must add up. Whatever isn't certain is reported as unread, never guessed.
(function (root) {
  var WL = 0.6, HN = 18, HL = 16, TW = 330;
  function med(a) { a = a.slice().sort(function (x, y) { return x - y; }); return a[a.length >> 1]; }
  // ---- the letters
  function glyph(o) { var h = o.p.length, w = o.p[0].length, d = new Float32Array(w * h), ink = 0; for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) { var v = +o.p[y][x] / 9; d[y * w + x] = v < 0.06 ? 0 : v; ink += d[y * w + x]; } return { a: o.a, w: w, h: h, d: d, ink: ink, x: !!o.x }; }
  function draw(chars, G, H, gap) {     // chars: array of glyph keys (" " is a gap); returns the picture with the pen starting at column 1
    var x = 1, W = 4, i; chars.forEach(function (c) { W += c === " " ? gap : (G[c] || { a: 9 }).a; });
    var d = new Float32Array(W * H), wild = 0, words = [], st = x;
    chars.forEach(function (c) { if (c === " ") { words.push([st, x]); x += gap; st = x; return; } var g = G[c]; if (!g) { x += 9; wild++; return; } if (g.x) wild++; for (var y = 0; y < H; y++) for (var k = 0; k < g.w; k++) { var v = g.d[y * g.w + k], p = y * W + x - 1 + k; if (x - 1 + k < W && v > d[p]) d[p] = v; } x += g.a; });
    words.push([st, x]); return { d: d, W: W, H: H, end: x, words: words, wild: wild };
  }
  function soften(p, a) { if (!a) return p.d; if (p["s" + a]) return p["s" + a]; var W = p.W, H = p.H, o = new Float32Array(W * H), c = 1 - 2 * a, t = new Float32Array(W * H), x, y; for (y = 0; y < H; y++) for (x = 0; x < W; x++) t[y * W + x] = c * p.d[y * W + x] + a * ((x ? p.d[y * W + x - 1] : 0) + (x + 1 < W ? p.d[y * W + x + 1] : 0)); for (y = 0; y < H; y++) for (x = 0; x < W; x++) o[y * W + x] = c * t[y * W + x] + a * ((y ? t[(y - 1) * W + x] : 0) + (y + 1 < H ? t[(y + 1) * W + x] : 0)); return p["s" + a] = o; }
  function prep(T, items, bases) {
    var G = {}, g = {}, k; for (k in T.name) G[k] = glyph(T.name[k]); for (k in T.line) g[k] = glyph(T.line[k]);
    var seen = {}, names = []; items.forEach(function (r) { var n = r[0]; if (seen[n]) { seen[n].ids.push(r[1]); return; } var o = seen[n] = { n: n, ids: [r[1]], pic: draw(n.replace(/\u00a0/g, " ").split(""), G, HN, 4) }; names.push(o); });
    var labels = T.labels.map(function (l) { if (l[3]) { var o = glyph({ a: l[2], p: l[3] }); return { t: l[0], k: l[1], a: l[2] + 1, pic: { d: o.d, W: o.w, H: HL } }; } var p = draw(l[0].split("").map(function (c) { return c === " " ? " " : "r" + c; }), g, HL, 3); return { t: l[0], k: l[1], a: p.end - 1, pic: p }; });
    return { G: G, g: g, names: names, labels: labels, bases: bases || {} };
  }
  // ---- finding the panel: the icon sits on a flat pale square, 68 x 68 at the game's own size, inside the dark blue panel
  function find(d, W, H) {
    var M = new Uint8Array(W * H), i, p, x, y;
    for (i = 0, p = 0; i < W * H; i++, p += 4) { var r = d[p], g = d[p + 1], b = d[p + 2]; if (r > 172 && r < 226 && g > 172 && g < 226 && b > 184 && b < 243 && b - r > -3 && b - r < 40 && r - g < 14 && g - r < 14) M[i] = 1; }
    function panel(x, y) { if (x < 0 || y < 0 || x >= W || y >= H) return 0; var p = (y * W + x) * 4, r = d[p], b = d[p + 2]; return r < 122 && d[p + 1] < 122 && b > 36 && b < 172 && b - r > 9 ? 1 : 0; }
    // red or orange things behind the panel shine through it: dark, but no longer blue
    function dark(x, y) { if (x < 0 || y < 0 || x >= W || y >= H) return 0; var p = (y * W + x) * 4, r = d[p], b = d[p + 2]; return r < 122 && d[p + 1] < 122 && b > 36 && b < 172 && b - r > -26 ? 1 : 0; }
    var out = [];
    // from each pale corner, walk right and down to where the panel starts again: a square there is the icon's
    function run(x, y, dx, dy) { for (var n = 1; n < 290; n++) if (dark(x + dx * n, y + dy * n) && dark(x + dx * (n + 1), y + dy * (n + 1)) && dark(x + dx * (n + 2), y + dy * (n + 2))) return n; return 0; }
    // where an edge really lies, to a fraction of a pixel: half way between panel and square, the middle value of many cuts across it
    function edge(x, y, L, dx, dy) { var v = []; for (var t = 0.05; t < 0.96; t += 0.05) { var cx = dx ? x : Math.round(x + t * L), cy = dx ? Math.round(y + t * L) : y, f = dx || dy; function at(k) { var X = Math.min(W - 1, Math.max(0, cx + (dx ? k : 0))), Y = Math.min(H - 1, Math.max(0, cy + (dx ? 0 : k))); return d[(Y * W + X) * 4]; }
        var out0 = at(-4 * f), in0 = at(4 * f); if (out0 > 122 || in0 < 172 || in0 > 226) continue; var mid = (out0 + in0) / 2; for (var k = -4; k < 4; k++) { var a = at(k * f), b = at((k + 1) * f); if (a < mid && b >= mid) { v.push((k + (mid - a) / (b - a)) * f); break; } } } return v.length > 2 ? med(v) : null; }
    for (y = 3; y < H - 40; y++) for (x = 3; x < W - 40; x++) {
      if (!M[(y + 1) * W + x + 1] || M[y * W + x - 1] || M[(y - 1) * W + x] || !M[(y + 2) * W + x + 1] || !M[(y + 1) * W + x + 2] || !(M[y * W + x] || M[(y + 1) * W + x] || M[y * W + x + 1]) || !dark(x - 2, y + 2) || !dark(x - 3, y + 4) || !dark(x + 2, y - 2) || !dark(x + 4, y - 3)) continue;
      var L = Math.max(run(x, y + 2, 1, 0), run(x, y + 4, 1, 0)), h = Math.max(run(x + 2, y, 0, 1), run(x + 4, y, 0, 1));
      (Math.abs(L - h) <= 2 + L * 0.04 ? [(L + h) / 2] : [L, h]).forEach(function (L) { if (L < 40) return;
      var s = L / 68, ok = 0, dk = 0, n = 0, pale = 0, t, g = Math.max(2, Math.round(2 * s));
      for (t = 0.04; t < 1; t += 0.06) { var X = Math.round(x + t * L), Y = Math.round(y + t * L); n += 4; [[x - g, Y], [Math.round(x + L) + g, Y], [X, y - g], [X, Math.round(y + L) + g]].forEach(function (q) { ok += panel(q[0], q[1]); dk += dark(q[0], q[1]); }); var e = Math.max(1, Math.round(s)), R = Math.min(W - 1, Math.round(x + L) - 2 - e), Q = Math.min(H - 1, Math.round(y + L) - 2 - e); pale += M[Y * W + x + e] + M[Y * W + R] + M[(y + e) * W + X] + M[Q * W + X]; }
      if (ok / n < 0.4 || dk / n < 0.72 || pale < n * 0.3) return;
      var o = { x: x, y: y, s: s, q: dk / n + pale / n / 5 }, dup = null; out.forEach(function (z) { if (Math.abs(z.x - o.x) < 20 * s && Math.abs(z.y - o.y) < 20 * s) dup = z; });
      if (dup && o.q <= dup.q + 0.02) return;
      // edges measured at pixel centres; a square drawn at its natural size comes out whole
      var l = edge(x, y, L, 1, 0), r = edge(Math.round(x + L) - 1, y, L, -1, 0), u = edge(x, y, L, 0, 1), b = edge(x, Math.round(y + L) - 1, L, 0, -1), S = [];
      if (l != null && r != null) S.push((Math.round(x + L) - 1 + r + 0.5) - (x + l - 0.5) - 1 + 0); if (u != null && b != null) S.push((Math.round(y + L) - 1 + b + 0.5) - (y + u - 0.5) - 1 + 0);
      if (S.length) { o.s = (S.reduce(function (a, b) { return a + b; }) / S.length) / 68; o.sub = 1; } if (l != null) o.x = x + l + 0.5; if (u != null) o.y = y + u + 0.5;
      if (dup) { dup.x = o.x; dup.y = o.y; dup.s = o.s; dup.q = o.q; } else out.push(o); }); }
    return out;
  }
  // brightness of the letters at the game's own size: red channel, since letters are bright in red and the panel isn't
  function patch(d, W, H, x0, y0, s, w, h, ch) {
    var o = new Float32Array(w * h), k = s < 1.05 ? 1 : 2;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) { var t = 0; for (var a = 0; a < k; a++) for (var b = 0; b < k; b++) { var fx = x0 + (x + (b + 0.5) / k) * s - 0.5, fy = y0 + (y + (a + 0.5) / k) * s - 0.5; if (fx < 0 || fy < 0 || fx > W - 1 || fy > H - 1) { t += NaN; continue; } var ix = Math.min(W - 2, fx | 0), iy = Math.min(H - 2, fy | 0), u = fx - ix, v = fy - iy, p = (iy * W + ix) * 4 + ch, q = p + W * 4; t += (d[p] * (1 - u) + d[p + 4] * u) * (1 - v) + (d[q] * (1 - u) + d[q + 4] * u) * v; } o[y * w + x] = t / (k * k); }
    return o;
  }
  // take the panel's own shade away column by column (what's behind the popup shows through it)
  function ink(o, w, h, rows, top) { var out = new Float32Array(w * h), y, x; for (x = 0; x < w; x++) { var v = rows.map(function (r) { return o[r * w + x]; }).filter(function (z) { return z === z; }), b = v.length ? Math.min(92, med(v)) : 92; for (y = 0; y < h; y++) { var z = (o[y * w + x] - b - 5) / (top - b - 5); out[y * w + x] = z === z ? Math.max(0, Math.min(1, z)) : 0; } } return out; }
  function topOf(o) { var v = Array.prototype.filter.call(o, function (z) { return z === z; }).sort(function (a, b) { return b - a; }); return Math.max(140, v[Math.floor(v.length * 0.012)] || 255); }
  // how far a drawn word is from the picture: 0 same, 1 as bad as nothing there
  function err(s, w, H, p, A, x0, x1, at, dy) { var e = 0; for (var y = 1; y < H - 1; y++) { var Y = y + dy; var lim = s.vw || w; for (var x = x0; x < x1; x++) { var X = at + x; if (X >= lim) break; var v = X >= 0 && X < w && Y >= 0 && Y < H ? s[Y * w + X] : 0, t = v - A[y * p.W + x]; e += t < 0 ? -t : t; } } return e; }
  function fitName(s, w, p, a, at, dy, lim) {   // word by word, each may sit a pixel off
    var A = soften(p, a), e = 0, sh = 0, i, W = [], tot; if (!p.ink) { p.ink = 0; for (i = 0; i < p.d.length; i++) p.ink += p.d[i]; }
    tot = p.ink; if (s.vw && at + p.W > s.vw) { tot = 0; for (var yy = 0; yy < HN; yy++) for (i = 0; i < p.W && at + i < s.vw; i++) tot += p.d[yy * p.W + i]; tot = Math.max(tot, 1); }   // the picture ends before the name does
    for (i = 0; i < p.words.length; i++) { var u = p.words[i], x0 = Math.max(0, u[0] - 1), x1 = Math.min(p.W, u[1] + (i + 1 < p.words.length ? 2 : 0)), b = 1e9, bs = sh; for (var k = -1; k <= 1; k++) { var v = err(s, w, HN, p, A, x0, x1, at + sh + k, dy) + (k ? 1.5 : 0); if (v < b) { b = v; bs = sh + k; } } e += b; sh = bs; W.push(bs); if (e > lim * tot) return { e: 9, sh: sh }; }
    return { e: e / tot, sh: sh, W: W };
  }
  // letter by letter, each allowed a pixel either way: for the rare letter pairs whose spacing we don't know
  function fitLetters(S, w, r, G) { var x = r.at + 1 + (r.W[0] || 0), e = 0, t = 0, worst = 0, W = r.n.n.replace(/\u00a0/g, " ").split(""); W.forEach(function (c) { if (c === " ") { x += 4; return; } var g = G[c]; if (!g) { x += 9; e += 20; t += 20; return; } var p = g.pic || (g.pic = { d: g.d, W: g.w, H: g.h }), A = soften(p, r.a), b = 1e9, bk = 0; for (var k = -2; k <= 1; k++) { var v = err(S, w, HN, p, A, 0, g.w, x - 1 + k, r.dy) + Math.abs(k) * 1.2; if (v < b) { b = v; bk = k; } } if (x + g.w - 1 > S.vw) { x += g.a; r.off = 1; return; } e += b; t += g.ink; x += bk + g.a; if (g.ink > 8) worst = Math.max(worst, b / g.ink); }); r.worst = worst; return t ? e / t : 9; }
  // two names that share most letters: look only where they differ. 0 = all the first, 1 = all the second
  function split(S, w, r, q) {
    function lay(z) { var o = new Float32Array(w * HN), p = z.n.pic, A = soften(p, z.a); p.words.forEach(function (u, i) { for (var y = 0; y < HN; y++) { var Y = y + z.dy; if (Y < 0 || Y >= HN) continue; for (var x = Math.max(0, u[0] - 1); x < Math.min(p.W, u[1] + 1); x++) { var X = z.at + z.W[i] + x; if (X >= 0 && X < w) o[Y * w + X] = Math.max(o[Y * w + X], A[y * p.W + x]); } } }); return o; }
    var a = lay(r), b = lay(q), da = 0, db = 0, n = 0; for (var i = 0; i < a.length; i++) { if (Math.abs(a[i] - b[i]) < 0.3) continue; n++; da += Math.abs(S[i] - a[i]); db += Math.abs(S[i] - b[i]); } return n < 6 ? 0.5 : da / (da + db);
  }
  function readName(d, W, H, B, P, quick) {
    var a = readNameAt(d, W, H, B, P, quick, B.up || 0); if (B.up != null || (a && a.R[0].e < 0.5)) return a;
    var b = readNameAt(d, W, H, B, P, quick, 18); if (b && (!a || b.R[0].e < a.R[0].e - 0.2) && b.R[0].e < 0.5) { b.up = 18; return b; } return a;
  }
  function readNameAt(d, W, H, B, P, quick, up) {
    // the name's letters start 7 px right of the square's edge, 19 px above it
    var s = B.s, w = TW, o = patch(d, W, H, B.x + 4 * s, B.y - (22 + up) * s, s, w, HN, 0), S = ink(o, w, HN, [0, 1, 16, 17], topOf(o)), col = new Float32Array(w), x, y, best = [];
    S.vw = Math.min(w, Math.floor((W - 2 - B.x - 4 * s) / s));
    for (x = 60; x < S.vw - 1; x++) { var pe = 0; for (y = 0; y < HN; y++) pe += o[y * w + x] > 104 && o[y * w + x + 1] > 104 ? 1 : 0; if (pe > 14) { S.cut = false; S.vw = x; break; } }   // the panel's own right edge
    for (x = 0; x < w; x++) for (y = 3; y < 14; y++) col[x] = Math.max(col[x], S[y * w + x]);
    var first = -1; for (x = 1; x < 60; x++) if (col[x] > 0.4) { first = x; break; } if (first < 0) return null;
    var ends = [], gap = 0; for (x = first; x < S.vw; x++) { if (col[x] > 0.35) gap = 0; else { gap++; if (gap === 3) ends.push(x - 2); if (gap > 18) break; } } if (gap < 3) ends.push(S.vw);
    var tol = s === 1 ? 2 : 4, last = ends[ends.length - 1], SO = B.a != null ? [B.a] : s === 1 ? [0, 0.08] : [0.07, 0.14, 0.2], a0 = SO[SO.length >> 1];
    var L = P.names.filter(function (n) { var e = first + n.pic.end - 2; return ends.some(function (z) { return Math.abs(z - e) <= tol + (n.pic.wild ? 3 : 0); }) || (last >= S.vw - 6 && e > S.vw - 6); });
    if (quick) L = quick;
    var R = []; L.forEach(function (n) { var b = { e: 9 }; for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) { var r = fitName(S, w, n.pic, a0, first - 1 + dx, dy, Math.min(1.1, b.e)); if (r.e < b.e) b = { e: r.e, dx: dx, dy: dy, sh: r.sh, W: r.W, at: first - 1 + dx, a: a0, n: n }; } if (b.n) R.push(b); });
    R.sort(function (p, q) { return p.e - q.e; }); R = R.slice(0, 8);
    R.forEach(function (r) { SO.forEach(function (a) { var z = fitName(S, w, r.n.pic, a, first - 1 + r.dx, r.dy, 2); if (z.e < r.e) { r.e = z.e; r.a = a; r.sh = z.sh; r.W = z.W; } });
      // anything written after the name: nothing, (+3) for an improved item, or (M) / (F). What starts more than a space away is the panel's frame
      var at = first - 1 + r.dx + r.sh + r.n.pic.end, rest = 0; for (var x = at + 1; x < Math.min(S.vw, last + 1); x++) if (col[x] > 0.35) { if (!rest && x - at > 9) break; rest++; } r.tail = null; r.rest = rest;
      if (rest > 2) { var T = [["(M)"], ["(F)"]]; for (var k = 1; k <= 15; k++) T.push(["(+" + k + ")"]); T.forEach(function (t) { var p = P["t" + t[0]] || (P["t" + t[0]] = draw(t[0].split(""), P.G, HN, 4)); for (var g = -1; g <= 6; g++) { var z = fitName(S, w, p, r.a, at - 1 + g, r.dy, 2); if (!r.tail || z.e < r.tail.e) r.tail = { t: t[0], e: z.e }; else if (r.tail.t !== t[0] && (r.tail.e2 == null || z.e < r.tail.e2)) r.tail.e2 = z.e; } }); if (r.tail.e > 0.6) { r.e += rest * 0.02; r.tail = null; r.loose = 1; } } });
    R.sort(function (p, q) { return p.e - q.e; }); if (!R.length) return null;
    if (R[0].e > 0.3 && !quick) { R.forEach(function (r) { r.e = Math.min(r.e, fitLetters(S, w, r, P.G) * 1.05 + 0.02 + (r.loose ? r.rest * 0.02 : 0)); }); R.sort(function (p, q) { return p.e - q.e; }); }
    fitLetters(S, w, R[0], P.G); R[0].vs = 0; for (var i = 1; i < Math.min(4, R.length); i++) if (R[i].e < 0.9) R[0].vs = Math.max(R[0].vs, split(S, w, R[0], R[i]));
    // a second line of the name right above this one (long names are set in two lines)
    var o2 = [0, 1, 2].map(function (c) { return patch(d, W, H, B.x + 4 * s, B.y - (36 + up) * s, s, 150, 13, c); }), inside = 0, n2 = 0; for (y = 0; y < 13; y++) { var br = 0; for (x = 0; x < 150; x++) { var p = y * 150 + x, r0 = o2[0][p]; if (r0 < 112 && o2[2][p] - r0 > 12) inside++; else if (r0 > 170 && o2[1][p] > 170) br++; } if (br < 80) n2 += br; }
    return { R: R, first: first, S: S, two: inside > 150 * 13 * 0.6 && n2 > 40 };
  }
  // ---- the stat lines: a small orange mark, a label, then the numbers
  function line(d, W, H, B, k, dy, P, a, x0) {
    var s = B.s, w = 215, o = patch(d, W, H, B.x + 5 * s, B.y + (103 + 16 * k + dy) * s, s, w, HL, 0), mk = [patch(d, W, H, B.x - 1 * s, B.y + (107 + 16 * k + dy) * s, s, 7, 9, 0), patch(d, W, H, B.x - 1 * s, B.y + (107 + 16 * k + dy) * s, s, 7, 9, 2)], n = 0, i;
    if (o[8 * w + 20] !== o[8 * w + 20]) return { off: true };
    var md = [], mr = med(Array.prototype.slice.call(mk[0])); for (i = 0; i < 63; i++) md.push(mk[0][i] - mk[1][i]); md = Math.max(-60, Math.min(-10, med(md)));   // the panel is this much bluer than red
    for (i = 0; i < 63; i++) if (mk[0][i] - mk[1][i] > md + 28 && mk[0][i] > mr + 22) n++; var faint = n < 2;   // compressed pictures lose the mark: then only a very clear label counts
    var blue = patch(d, W, H, B.x + 5 * s, B.y + (103 + 16 * k + dy) * s, s, w, HL, 2), nt = 0; for (i = 0; i < o.length; i++) if (o[i] > 180 && blue[i] < 90) nt++; if (nt > 60) return { note: true };   // the orange remarks under the stats
    var S = ink(o, w, HL, [0, 1, 14, 15], 250), best = [];
    P.labels.forEach(function (l) { var A = soften(l.pic, a), t = 0, b = 9, bx = 0; for (i = 0; i < l.pic.d.length; i++) t += l.pic.d[i]; for (var dx = -2; dx <= 3; dx++) for (var e = -1; e <= 1; e++) { var v = err(S, w, HL, l.pic, A, 0, l.pic.W - 1, x0 + dx, e) / t; if (v < b) { b = v; bx = dx; l.dy = e; } } best.push({ l: l, e: b, x: x0 + bx, dy: l.dy }); });
    best.sort(function (p, q) { return p.e - q.e; }); var A = best[0]; if (faint && (A.e > 0.45 || best[1].e - A.e < 0.2)) return null; var R = { k: A.l.k, label: A.l.t, e: A.e, e2: best[1].e, S: S };
    if (A.e > 0.85 || best[1].e - A.e < (A.e > 0.5 ? 0.2 : 0.12)) { R.bad = "label"; return R; } if (!A.l.k) { R.skip = true; return R; }
    // numbers: at each place the best and second best character, and how clear the choice was
    var pen = A.x + 1 + A.l.a, gapMin = 9, worst = 0;
    function near(set, from, to) { var c = []; set.forEach(function (ch) { var g = P.g[ch]; if (!g) return; var p = g.pic || (g.pic = { d: g.d, W: g.w, H: HL }), Q = soften(p, a), b = 9, bx = 0; for (var X = from; X <= to; X++) { var v = err(S, w, HL, p, Q, 0, g.w, X - 1, A.dy) / Math.max(12, g.ink); if (v < b) { b = v; bx = X; } } c.push({ ch: ch.charAt(1), e: b, x: bx, a: g.a }); }); c.sort(function (p, q) { return p.e - q.e; }); return c; }
    function blank(from, n) { var t = 0; for (var x = from; x < from + n; x++) for (var y = 3; y < 14; y++) t = Math.max(t, x < w ? S[y * w + x] : 0); return t < 0.38; }
    function firstInk(from, n) { for (var x = from; x < from + n && x < w; x++) { var t = 0; for (var y = 3; y < 14; y++) if (S[y * w + x] > 0.38) t++; if (t) return x; } return -1; }
    var D = "0123456789".split("");
    function digits(kind, x, max) { var t = "", st = x; while (t.length < max) { if (blank(x, 5)) break; var c = near(D.map(function (z) { return kind + z; }), x - 1, x + 1); if (c[0].e > 0.72) break; if (t.length && 0) break; gapMin = Math.min(gapMin, c[1].e - c[0].e); worst = Math.max(worst, c[0].e); t += c[0].ch; x = c[0].x + c[0].a; } return { t: t, x: x }; }
    var f = firstInk(pen, 14); if (f < 0) { R.bad = "value"; return R; }
    var x = f - 0, v;
    if (R.k === "SLOTS") { v = digits("b", x, 2); if (!v.t) { R.bad = "value"; return R; } R.v = +v.t; R.clean = blank(v.x + 1, 20); }
    else {
      var at = near(["b+"], pen - 2, pen + 14)[0].x, pl = near(["b+"].concat(D.map(function (z) { return "b" + z; })), at, at); if (pl[0].ch !== "+" || pl[0].e > 0.6) { R.bad = "value"; return R; }
      v = digits("b", pl[0].x + pl[0].a, 4); if (!v.t) { R.bad = "value"; return R; } R.v = +v.t; x = v.x;
      f = firstInk(x + 1, 12);
      if (f >= 0) { var q = near(["r(", "r1", "r7"], f - 1, f + 1); if (q[0].ch !== "(" || q[0].e > 0.8) { R.clean = false; }
        else { var b = digits("r", q[0].x + q[0].a, 4); f = firstInk(b.x, 9); var sg = f < 0 ? null : near(["g+", "g-"], f - 1, f + 1), g = sg && digits("g", sg[0].x + sg[0].a, 3);
          R.b = b.t ? +b.t : null; R.g = g && g.t ? (sg[0].ch === "-" ? -1 : 1) * +g.t : null; R.clean = true;
          // the small coloured number has to be the difference of the other two: is that what is written there?
          if (R.b != null && sg && R.v !== R.b) { var want = R.v - R.b, X = sg[0].x + sg[0].a, ok = (want < 0) === (sg[0].ch === "-"); String(Math.abs(want)).split("").forEach(function (z) { var c = near(D.map(function (y) { return (want < 0 ? "r" : "g") + y; }), X - 1, X + 1), m = c.filter(function (y) { return y.ch === z; })[0]; if (m.e > c[0].e + 0.1 || m.e > 0.75) ok = false; X = m.x + m.a; }); var e = near(["r)"], X - 1, X + 3)[0]; if (!e || e.e > 0.6) ok = false; R.sum = ok; if (ok) R.g = want; } R.sg = sg && sg[0].e; } }
      else R.clean = true;
    }
    R.gap = gapMin; R.worst = worst; return R;
  }
  function read(im, P) {
    var d = im.data, W = im.width, H = im.height;
    return find(d, W, H).map(function (B) {
      if (Math.abs(B.s - 1) < 0.02) { B.s = 1; B.x = Math.round(B.x); B.y = Math.round(B.y); }
      var N = readName(d, W, H, B, P), i;
      if (B.s !== 1 && N) {    // the square gives the zoom to about 1%; the lettering gives it exactly
        var top = N.R.slice(0, 5).map(function (r) { return r.n; }), b = { e: N.R[0].e, B: B, N: N }, s0 = B.s, fx = [1.25, 1.5, 1.75, 2, 2.25, 2.5, 3, 0.75, 1.1, 1.2, 4 / 3, 0.9, 0.8].filter(function (z) { return Math.abs(z / s0 - 1) < 0.03; });
        fx.concat([-0.015, -0.01, -0.005, 0, 0.005, 0.01, 0.015].map(function (z) { return s0 * (1 + z); })).forEach(function (s) { [-0.5, 0, 0.5].forEach(function (oy) { [-0.4, 0, 0.4].forEach(function (ox) { var C = { x: B.x + ox, y: B.y + oy, s: s, q: B.q }, n = readName(d, W, H, C, P, top); if (n && n.R[0].e < b.e - 0.002) b = { e: n.R[0].e, B: C, N: n }; }); }); });
        B = b.B; N = readName(d, W, H, B, P) || b.N;
      }
      var o = { box: { x: B.x, y: B.y, s: B.s }, name: null, names: [], stats: {}, base: {}, lines: [], unread: 0, slots: null, equip: false, up: 0, nameSure: false }, A = N && N.R[0], C = N && N.R[1];
      // bright things behind the panel can pass for a first line. A long name that ends no longer one is whole by itself
      if (A && N.two && A.e < 0.45 && A.n.pic.end > 120 && !P.names.some(function (z) { return z.n.length > A.n.n.length && z.n.slice(-A.n.n.length - 1) === " " + A.n.n; })) N.two = false;
      if (A) { o.names = N.R.slice(0, 5).map(function (r) { return { name: r.n.n, id: r.n.ids[0], e: r.e }; }); if (N.two) { o.names = A.e < 0.45 ? P.names.filter(function (z) { return z.n.length > A.n.n.length && z.n.slice(-A.n.n.length - 1) === " " + A.n.n; }).slice(0, 5).map(function (z) { return { name: z.n, id: z.ids[0], e: 1 }; }) : []; } o.e = A.e; o.e2 = C ? C.e : 9; o.tail = A.tail && A.tail.t; o.soft = A.a;
        if (A.tail && /\+/.test(A.tail.t)) o.up = +A.tail.t.slice(2, -1);
        o.vs = A.vs; o.two = N.two; o.wl = A.worst; o.nameSure = A.e < 0.45 && A.worst < WL && !A.loose && !N.two && (o.e2 - A.e > 0.12 && o.e2 / Math.max(0.05, A.e) > 1.35 || A.vs < 0.27); if (o.nameSure) o.name = A.n.n; }
      // the lettering's rows also say how far off the square's top edge was
      var a = A ? A.a : 0, dy0 = A ? A.dy : 0, bad = 0;
      for (i = 0; i < 16; i++) { var l = null; [0, 1, -1].concat(B.s === 1 ? [] : [2, -2]).some(function (t) { var z = line(d, W, H, B, i, dy0 + t, P, a, 1); if (z && (!l || (l.bad && !z.bad) || (!z.bad && z.e < l.e - 0.05))) l = z; return l && (l.off || l.note || (!l.bad && l.e < 0.3)); }); if (!l) break; if (l.off) { o.cut = true; break; } if (l.note) break; o.lines.push(l); if (l.k === "SLOTS" && !l.bad) break; }
      o.equip = o.lines.length > 0 && o.lines[0].label === "Type:";
      var bs = o.name && P.bases[o.name], seen = {};
      o.lines.forEach(function (l) { delete l.S; if (l.skip) return; if (l.bad) { o.unread++; return; }
        var clear = l.gap > 0.13 && l.worst < 0.6 && l.clean && l.e < 0.85 && !seen[l.k]; seen[l.k] = 1;
        l.sure = l.k === "SLOTS" ? clear : l.b != null || l.g != null || l.sum != null ? !!l.sum && l.gap > 0.05 && l.worst < 0.72 : clear;
        if (l.k === "SLOTS") o.slots = l.sure ? l.v : null; if (l.sure) { if (l.k !== "SLOTS") o.stats[l.k] = l.v; if (l.sum) o.base[l.k] = l.b; } else o.unread++; });
      o.statsSure = o.equip && !o.cut && o.unread === 0 && o.slots != null;
      return o;
    });
  }
  root.PopRead = { prep: prep, read: read, find: find };
})(typeof window !== "undefined" ? window : globalThis);
// Reads the Free Market shop window (the one a visitor sees) from a picture. Used by inv-read.js, which lends it its icon matcher.
//   F = ShopRead.prep(shopfont, items);  ShopRead.read(imageData, F, matchSlot) -> [{ box, rows: [{ row, name, sure, names, cut, sold, per, price, priceSure, slot }] }]
(function (root) {
  var H0 = 14, TW = 166;
  function prep(T, items) {
    var G = {}, k; for (k in T) { var o = T[k], w = o.p[0].length, d = new Float32Array(w * H0), ink = 0; for (var y = 0; y < H0; y++) for (var x = 0; x < w; x++) { d[y * w + x] = +o.p[y][x] / 9; ink += d[y * w + x]; } G[k] = { a: o.a, l: o.l, w: w, d: d, ink: ink }; }
    G.I = G.I || G.l;
    var by = {}, names = []; items.forEach(function (r) { var n = r[0].replace(/\u00a0/g, " "), o = by[n]; if (!o) { o = by[n] = { n: r[0], t: n, ids: [], pic: draw(n, G) }; names.push(o); } o.ids.push(r[1]); });
    return { G: G, names: names };
  }
  function draw(t, G) {
    var x = -(G[t[0]] || { l: 0 }).l, W = 4, wild = 0, i, words = [], st = 0; for (i = 0; i < t.length; i++) W += t[i] === " " ? 5 : (G[t[i]] || { a: 7 }).a + 3; var d = new Float32Array(W * H0), xs = [];
    for (i = 0; i < t.length; i++) { if (t[i] === " ") { words.push([st, x]); x += 4; st = x; xs.push(x); continue; } var g = G[t[i]]; if (!g) { wild++; xs.push(x); x += 7; continue; } var X = x + g.l; xs.push(X); for (var y = 0; y < H0; y++) for (var k = 0; k < g.w; k++) { var p = y * W + X - 1 + k; if (X - 1 + k >= 0 && X - 1 + k < W && g.d[y * g.w + k] > d[p]) d[p] = g.d[y * g.w + k]; } x += g.a + g.l; }
    words.push([st, x]); var ink = 0; for (i = 0; i < d.length; i++) ink += d[i]; return { d: d, W: W, end: x, words: words, wild: wild, ink: ink, xs: xs };
  }
  function soft(p, a) { if (!a) return p.d; if (p["s" + a]) return p["s" + a]; var W = p.W || p.w, o = new Float32Array(W * H0), t = new Float32Array(W * H0), c = 1 - 2 * a, x, y; for (y = 0; y < H0; y++) for (x = 0; x < W; x++) t[y * W + x] = c * p.d[y * W + x] + a * ((x ? p.d[y * W + x - 1] : 0) + (x + 1 < W ? p.d[y * W + x + 1] : 0)); for (y = 0; y < H0; y++) for (x = 0; x < W; x++) o[y * W + x] = c * t[y * W + x] + a * ((y ? t[(y - 1) * W + x] : 0) + (y + 1 < H0 ? t[(y + 1) * W + x] : 0)); return p["s" + a] = o; }
  // the two orange buttons: same width, one 20 px under the other. They give the place and the zoom
  function find(d, W, H) {
    var R = [], B = [], out = [], x, y;
    function org(p) { var r = d[p], g = d[p + 1], b = d[p + 2]; return r > 175 && g > 80 && g < 190 && b < 140 && r - b > 85 && r > g + 25; }
    for (y = 0; y < H; y++) { var s = -1, e = -1, n = 0; for (x = 0; x <= W + 8; x++) { if (x < W && org((y * W + x) * 4)) { if (s < 0) { s = x; n = 0; } e = x; n++; } else if (s >= 0 && x - e > 7) { if (e - s > 28 && e - s < 330 && n > (e - s) * 0.45) R.push([s, e + 1, y]); s = -1; } } }
    // two orange bars of 14 rows, 20 apart: checked down the plain left edge of the buttons, which lettering and a mouse on the right leave alone
    function score(x0, t, s) { var ok = 0, all = 0; for (var k = -4; k < 39; k += 1 / s) { var want = k >= 0.7 && k <= 12.6 || k >= 20.7 && k <= 32.6; if (!want && !(k > -4 && k < -1 || k > 14.6 && k < 18.6 || k > 35.2)) continue; for (var c = 2; c < 6; c += 1.5) { var X = Math.round(x0 + c * s), Y = Math.round(t + k * s); if (X < 0 || X >= W || Y < 0 || Y >= H) continue; all++; if (org((Y * W + X) * 4) === want) ok++; } } return all ? ok / all : 0; }
    var seen = {}; R.forEach(function (r) {
      var s = (r[1] - r[0]) / 76; if (s < 0.7) return; [0, -20].forEach(function (o) { for (var k = -14; k <= 0; k += 1 / s) {
        var t = Math.round(r[2] + (o + k) * s), key = r[0] + "." + r[1] + "." + t; if (seen[key]) continue; seen[key] = 1; var v = score(r[0], t, s); if (v > 0.9) B.push({ x0: r[0], x1: r[1], t: t, v: v });
      } }); });
    B.sort(function (a, b) { return b.v - a.v || (b.x1 - b.x0) - (a.x1 - a.x0); });
    B.forEach(function (a) { var s = (a.x1 - a.x0) / 76; if (Math.abs(s - 1) < 0.025) s = 1; if (!out.some(function (o) { return Math.abs(o.y - a.t + 10 * s) < 30 * s && Math.abs(o.x - a.x0 + 147 * s) < 40 * s; })) out.push({ x: a.x0 - 147 * s, y: a.t - 10 * s, s: s }); });
    return out;
  }
  function lum(d, W, H, x0, y0, s, w, h) { var o = new Float32Array(w * h), k = s < 1.05 ? 1 : 2; for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) { var t = 0; for (var a = 0; a < k; a++) for (var b = 0; b < k; b++) { var fx = Math.max(0, Math.min(W - 1.01, x0 + (x + (b + 0.5) / k) * s - 0.5)), fy = Math.max(0, Math.min(H - 1.01, y0 + (y + (a + 0.5) / k) * s - 0.5)), ix = fx | 0, iy = fy | 0, u = fx - ix, v = fy - iy, p = (iy * W + ix) * 4, q = p + W * 4; for (var c = 0; c < 3; c++) t += ((d[p + c] * (1 - u) + d[p + 4 + c] * u) * (1 - v) + (d[q + c] * (1 - u) + d[q + 4 + c] * u) * v) / 3; } o[y * w + x] = t / (k * k); } return o; }
  function err(S, A, W, x0, x1, at, dy) { var e = 0; for (var y = 0; y < H0; y++) { var Y = y + dy; for (var x = x0; x < x1; x++) { var X = at + x, v = X >= 0 && X < TW && Y >= 0 && Y < 18 ? S[Y * TW + X] : 0, t = v - A[y * W + x]; e += t < 0 ? -t : t; } } return e; }
  function fit(S, p, a, at, dy, lim, upto) { var A = soft(p, a), e = 0, sh = 0, ink = 0, W = []; for (var i = 0; i < p.words.length; i++) { var u = p.words[i], x0 = Math.max(0, u[0] - 1), x1 = Math.min(p.W, u[1] + 1), b = 1e9, bs = sh; if (upto != null) { if (u[0] >= upto) break; x1 = Math.min(x1, upto); } for (var k = -3; k <= 2; k++) { var v = err(S, A, p.W, x0, x1, at + sh + k, dy) + Math.abs(k) * 1.2; if (v < b) { b = v; bs = sh + k; } } e += b; sh = bs; W.push(bs); if (e > lim * p.ink) return { e: 9, sh: sh, W: W }; } if (upto == null) ink = p.ink; else for (var y = 0; y < H0; y++) for (var x = 0; x < Math.min(upto, p.W); x++) ink += p.d[y * p.W + x]; return { e: e / Math.max(1, ink), sh: sh, W: W }; }
  function split(S, r, q, upto) { function lay(z) { var o = new Float32Array(TW * 18), p = z.n.pic, A = soft(p, z.a); p.words.forEach(function (u, i) { if (z.W[i] == null) return; for (var y = 0; y < H0; y++) for (var x = Math.max(0, u[0] - 1); x < Math.min(p.W, u[1] + 1, upto == null ? 1e9 : upto); x++) { var X = z.at + z.W[i] + x, Y = y + z.dy; if (X >= 0 && X < TW && Y >= 0 && Y < 18) o[Y * TW + X] = Math.max(o[Y * TW + X], A[y * p.W + x]); } }); return o; } var a = lay(r), b = lay(q), da = 0, db = 0, n = 0; for (var i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 0.3) { n++; da += Math.abs(S[i] - a[i]); db += Math.abs(S[i] - b[i]); } return n < 4 ? 0.5 : da / (da + db); }
  function strip(d, W, H, B, y) {   // one line of text, 0 = paper, 1 = ink
    var s = B.s, o = lum(d, W, H, B.x + 47 * s, B.y + y * s, s, TW, 18), v = Array.prototype.slice.call(o).filter(function (z, i) { return i % TW < 48; }).sort(function (a, b) { return a - b; }), bg = v[Math.floor(v.length * 0.7)], fg = v[Math.floor(v.length * 0.012)]; if (bg - fg < 22) return null;
    var S = new Float32Array(TW * 18), y2, x; for (x = 0; x < o.length; x++) S[x] = Math.max(0, Math.min(1, (bg - o[x]) / (bg - fg) * 1.08 - 0.06)); S.fg = fg; S.bg = bg; for (y2 = 0; y2 < 18; y2++) for (x = 157; x < TW; x++) S[y2 * TW + x] = 0;
    for (y2 = 0; y2 < 18; y2++) { var n = 0; for (x = 0; x < TW; x++) if (S[y2 * TW + x] > 0.3) n++; if (n > TW * 0.7) for (x = 0; x < TW; x++) S[y2 * TW + x] = 0; } return S;
  }
  function cols(S) { var c = new Float32Array(TW); for (var x = 0; x < TW; x++) for (var y = 2; y < 16; y++) c[x] = Math.max(c[x], S[y * TW + x]); return c; }
  function name(S, F, sf, wide) {
    var c = cols(S), first = -1, last = 0, x, gap = 0, ends = []; for (x = 0; x < 20; x++) if (c[x] > 0.45) { first = x; break; } if (first < 0) return null;
    for (x = first; x < TW; x++) { if (c[x] > 0.4) { gap = 0; last = x; } else { gap++; if (gap === 3) ends.push(x - 2); if (gap > 12) break; } }
    // a name too long for its row ends in three dots, low on the line
    function low(x) { var up = 0, dn = 0; for (var y = 0; y < 18; y++) if (S[y * TW + x] > 0.4) { if (y < 11) up++; else dn++; } return dn && !up; }
    var dots = 0, dx = -1; for (x = last; x > last - 11 && x > 0; x--) { if (c[x] > 0.4) { if (!low(x)) break; dots++; dx = x; } } var runs = 0; for (x = dx; x <= last; x++) if (dx > 0 && c[x] > 0.4 && c[x - 1] <= 0.4) runs++; var cut = runs === 3 && last - dx < 10 && last > 125, upto = cut ? dx - first - 1 : null;
    var L = F.names.filter(function (n) { return cut ? n.pic.end > upto + 4 : ends.some(function (e) { return Math.abs(first + n.pic.end - e) <= 3 + 1.5 * n.pic.words.length + (n.pic.wild ? 3 : 0); }); }), a0 = sf[0], R = [];
    L.forEach(function (n) { var b = { e: 9 }; for (var dy = wide ? 0 : 1; dy <= (wide ? 4 : 3); dy++) for (var dxx = -1; dxx <= 1; dxx++) { var r = fit(S, n.pic, a0, first + dxx, dy, Math.min(1.2, b.e), upto); if (r.e < b.e) b = { n: n, e: r.e, at: first + dxx, dy: dy, W: r.W, sh: r.sh, a: a0 }; } if (b.n) R.push(b); });
    R.sort(function (p, q) { return p.e - q.e; }); R = R.slice(0, 60); R.slice(0, 8).forEach(function (r) { sf.forEach(function (a) { var z = fit(S, r.n.pic, a, r.at, r.dy, 3, upto); if (z.e < r.e) { r.e = z.e; r.a = a; r.W = z.W; r.sh = z.sh; } }); if (!cut) { var end = r.at + r.sh + r.n.pic.end, x = 0; for (var i = end + 1; i <= Math.min(TW - 1, end + 9); i++) if (c[i] > 0.4) x++; r.e += x * 0.03; r.trail = x; } });
    R.sort(function (p, q) { return p.e - q.e; }); if (!R.length) return null; var A = R[0], same = cut ? R.filter(function (r) { return r.n.t.slice(0, 60) !== "" && r.e < A.e + 0.02 && split(S, A, r, upto) > 0.42; }) : [A], next = R.filter(function (r) { return same.indexOf(r) < 0; })[0], vs = next && next.e < 1 ? split(S, A, next, upto) : 0;
    return { cut: cut, upto: upto, R: R, same: same, e: A.e, e2: next ? next.e : 9, vs: vs, a: A.a, dy: A.dy, at: A.at, worst: worst(S, A, F, upto), sure: A.e < 0.42 && vs < 0.3 && !(A.trail > 1) && worst(S, A, F, upto) < 0.62 };
  }
  // the worst single letter: one letter that doesn't fit means it is a name we don't know
  function worst(S, r, F, upto) { var t = r.n.t, w = 0, wi = 0; for (var i = 0; i < t.length; i++) { if (t[i] === " ") { wi++; continue; } var g = F.G[t[i]]; if (!g) return 1; if (g.ink < 8) continue; var X = r.n.pic.xs[i]; if (upto != null && X + g.w > upto) break; if (r.W[wi] == null) break; var A = soft(g, r.a), b = 1e9; for (var k = -1; k <= 1; k++) { var e = 0, m = 0; for (var y = 0; y < H0; y++) for (var x = 1; x < g.w; x++) { var v = S[(y + r.dy) * TW + r.at + r.W[wi] + X - 1 + x + k] || 0; e += Math.abs(v - A[y * g.w + x]); } b = Math.min(b, e / g.ink); } w = Math.max(w, b); } return w; }
  function commas(t) { return t.replace(/\B(?=(\d{3})+$)/g, ","); }
  // "1 for 15,000 mesos": the fixed words show where each digit must stand, then every digit is tried in its place
  function price(S, F, a) {
    var best = { e: 9 }, dy, nq, np, i, k, shapes = F.shapes || (F.shapes = {}), D = "0123456789";
    function pos(p, w, x0, x1, dy, near) { var b = { e: 1e9, k: 0 }; for (var k = near - 2; k <= near + 2; k++) { var e = err(S, soft(p, a), p.W, x0, x1, 3 + k, dy) + 0.8 * Math.abs(k - near); if (e < b.e) b = { e: e, k: k }; } return b; }
    for (dy = 1; dy <= 3; dy++) for (nq = 1; nq <= 5; nq++) {
      var head = null; for (np = 1; np <= 10; np++) {
        var key = nq + "." + np, p = shapes[key]; if (!p) { p = shapes[key] = draw("0".repeat(nq) + " for " + commas("0".repeat(np)) + " mesos", F.G); p.i1 = 0; p.i3 = 0; for (var y = 0; y < H0; y++) for (var x = 0; x < p.W; x++) { if (x >= p.words[1][0] && x < p.words[1][1]) p.i1 += p.d[y * p.W + x]; if (x >= p.words[3][0]) p.i3 += p.d[y * p.W + x]; } }
        if (!head) { head = pos(p, 1, p.words[1][0] - 1, p.words[1][1], dy, 0); if (head.e > p.i1 * 0.75) break; } if (3 + p.end > 160) break;
        var tail = pos(p, 3, p.words[3][0] - 1, p.words[3][1] + 1, dy, head.k), e = (head.e + tail.e) / (p.i1 + p.i3); if (e < best.e) best = { e: e, dy: dy, nq: nq, np: np, h: head.k, t: tail.k };
      }
    }
    if (best.e > 0.6) return null;
    var q = "0".repeat(best.nq).split(""), v = "0".repeat(best.np).split(""), worst = 0, tell = 1;
    function shape() { return draw(q.join("") + " for " + commas(v.join("")) + " mesos", F.G); }
    function part(arr, i, last) {
      var isq = arr === q, R = []; for (var c = 0; c < 10; c++) { arr[i] = D[c]; var p = shape(), at = isq ? i : best.nq + 5 + i + (commas(v.join("")).slice(0, 99).split("").filter(function (z, k, A) { return z === "," && A.slice(0, k).filter(function (u) { return u !== ","; }).length <= i; }).length), x0 = p.xs[at] - 1, x1 = x0 + 8, b = { e: 1e9 }; for (var k = isq ? -1 : Math.min(best.h, best.t) - 1; k <= (isq ? 1 : Math.max(best.h, best.t) + 1); k++) { var e = err(S, soft(p, a), p.W, Math.max(0, x0), x1, 3 + k, best.dy); if (e < b.e) b = { e: e, k: k, p: p, x0: Math.max(0, x0), x1: x1, c: D[c], ink: F.G[D[c]].ink }; } R.push(b); }
      R.sort(function (m, n) { return m.e - n.e; }); arr[i] = R[0].c; if (!last) return; worst = Math.max(worst, R[0].e / R[0].ink);
      // on the dots where the two best digits differ, how clearly does the picture side with the first?
      var A = R[0], B = R[1], sa = soft(A.p, a), sb = soft(B.p, a), da = 0, db = 0; for (var y = 0; y < H0; y++) for (var x = A.x0; x < A.x1; x++) { var ta = sa[y * A.p.W + x], tb = sb[y * B.p.W + x]; if (Math.abs(ta - tb) < 0.2) continue; var X = 3 + A.k + x, Y = y + best.dy, s = X < TW && Y < 18 ? S[Y * TW + X] : 0; da += Math.abs(s - ta); db += Math.abs(s - tb); } tell = Math.min(tell, db / (da + db + 1e-6));
    }
    for (var turn = 0; turn < 3; turn++) { for (i = 0; i < q.length; i++) part(q, i, turn === 2); for (i = 0; i < v.length; i++) part(v, i, turn === 2); }
    if (v[0] === "0" || q[0] === "0") return null;
    return { per: +q.join(""), price: +v.join(""), e: best.e, tell: tell, worst: worst, sure: best.e < 0.55 && tell > 0.7 && worst < 0.65 };
  }
  // the buttons give the zoom to about 1%: the letters themselves then pull the place and zoom exactly right
  function settle(d, W, H, B, k, n, sf, wide) {
    var y0 = 74 + 40 * k, best = { e: n.e, B: B }, whole = B.s === 1 || B.s === 2;
    n.R.slice(0, 3).forEach(function (r) {
      if (r.e > 1.1) return; var up = n.upto, cur = { e: 9 };
      function at(q) { var S = strip(d, W, H, q, y0), m = 9; if (S) for (var dx = -1; dx <= 1; dx++) m = Math.min(m, fit(S, r.n.pic, sf[0], 3 + dx, 2, 3, up).e + 0.004 * Math.abs(dx)); return { e: m, B: q }; }
      function move(q, x, y, z) { var s = q.s * (1 + z); return { x: q.x + x * s - 47 * (s - q.s), y: q.y + y * s - y0 * (s - q.s), s: s }; }
      var base = B; [-2, -1, 0, 1, 2].forEach(function (y) { (wide ? [-3, -1.5, 0, 1.5, 3] : [-1.5, 0, 1.5]).forEach(function (x) { (wide && !whole ? [-0.012, 0, 0.012] : [0]).forEach(function (z) { var t = at(move(base, x, y, z)); if (t.e < cur.e) cur = t; }); }); });
      (whole ? [1] : [1, 0.5, 0.25]).forEach(function (h) { for (var turn = 0; turn < 4; turn++) { var was = cur.e; [[h, 0, 0], [-h, 0, 0], [0, h, 0], [0, -h, 0]].concat(whole ? [] : [[0, 0, h * 0.012], [0, 0, -h * 0.012]]).forEach(function (m) { var t = at(move(cur.B, m[0] / (whole ? B.s : 1), m[1] / (whole ? B.s : 1), m[2])); if (t.e < cur.e - 0.002) cur = t; }); if (cur.e > was - 0.002) break; } });
      if (cur.e < best.e - 0.01) best = cur;
    }); return best;
  }
  function read(im, F, slotAt) {
    var d = im.data, W = im.width, H = im.height;
    return find(d, W, H).map(function (B) {
      if (Math.abs(B.s - 2) < 0.03) B = { x: Math.round(B.x + 147 * (B.s - 2)), y: Math.round(B.y + 10 * (B.s - 2)), s: 2 }; var sf = B.s === 1 ? [0, 0.08] : B.s === 2 ? [0.05, 0, 0.12] : [0.12, 0.07, 0.18, 0.03], rows = [], lock = null, near = null, k, y;
      function line(k, wide) { var N = strip(d, W, H, B, 74 + 40 * k); return N && { N: N, n: name(N, F, sf, wide) }; }
      for (k = 0; k < 6 && !lock; k++) { if (B.y + (110 + 40 * k) * B.s > H + 2) break; var t = line(k, true); if (!t || !t.n) continue; if (t.n.e < 0.12) { lock = 1; break; } var g = settle(d, W, H, B, k, t.n, sf, true); if (g.e < 0.36) { B = g.B; lock = 1; } else if (g.e < 0.55 && (!near || g.e < near.e)) near = g; }
      if (!lock && near) B = near.B;
      for (k = 0; k < 6; k++) {
        if (B.y + (110 + 40 * k) * B.s > H + 2) break; var L = line(k); if (!L) continue;
        if (B.s !== 1 && L.n && L.n.e > 0.12 && L.n.e < 0.8) { var g2 = settle(d, W, H, B, k, L.n, sf); if (g2.e < Math.min(0.36, L.n.e - 0.02)) { B = g2.B; L = line(k); if (!L) continue; } }
        var n = L.n, P2 = strip(d, W, H, B, 91 + 40 * k), p = P2 && price(P2, F, n ? n.a : sf[0]); if (!n && !p) continue; if (!p && n && n.e > 0.6) continue;
        y = 72 + 40 * k; rows.push({ row: k, x: B.x, h: 38 * B.s, w: 204 * B.s, y: B.y + y * B.s, sold: L.N.fg > 150, n: n, p: p, slot: slotAt ? slotAt(B.x + 8 * B.s, B.y + (75 + 40 * k) * B.s, B.s, L.N.fg > 150) : null });
      }
      // figures are only trusted where the lettering has proved that the place and zoom are right
      if (!rows.some(function (r) { return r.n && r.n.sure; })) rows.forEach(function (r) { if (r.p) r.p.sure = false; });
      return { box: { x: B.x, y: B.y, s: B.s }, rows: rows };
    }).filter(function (w) { return w.rows.length; });
  }
  root.ShopRead = { prep: prep, read: read, find: find };
})(typeof window !== "undefined" ? window : globalThis);
// Reads a game picture for My Items: the Item Inventory, a shop window or an item's popup. Everything runs in the visitor's
// browser from two files of our own (icons and lettering). No picture leaves the page, nothing is stored, no outside service.
//   ItemRead.load(folder, version) -> promise; call it when the visitor opens Scan inventory
//   ItemRead.read(imageData) -> { kind: "bag" | "shop" | "popup" | "none", rows, hidden, sig, why, world }
//   ItemRead.readAway(imageData, folder, version) -> promise of the same, read off the page's own thread; loads by itself
//   ItemRead.merge([result, ...]) -> all rows, with pic, and dup / maybeDup where two pictures show the same slots
//   ItemRead.compare(rows, held) -> which of them the player already has, so a second scan adds nothing twice
// A row: { slot, state, name, id, choices, q, qSure, left, timed, sold, per, price, stats, slots, statsSure, unread, crop, from }
//   state "sure": one item, name is set · "pick": the picture is shared by the choices · "unsure": best guesses · "unread"
//   name is only ever set when sure. Equipment read from its icon alone has stats null: that means not read, never clean.
(function (root) {
  var L = null, busy = null, names = {};
  function tidy(n) { return n.replace(/\u00a0/g, " "); }
  function isEquip(id) { return id < 2e6; }
  function isStar(id) { return id >= 2070000 && id < 2080000; }
  function load(at, v) {
    if (busy) return busy; at = at || "/assets/"; v = v ? "?v=" + v : "";
    function j(f) { return fetch(at + f + v).then(function (r) { if (!r.ok) throw new Error(f + " " + r.status); return r.json(); }); }
    busy = Promise.all([j("../data/inv-icons.json"), root.InvRead.pixels(at + "inv-icons.webp" + v), j("inv-read.json")]).then(function (a) {
      var lib = root.InvRead.build(a[0], a[1].data, a[1].width, a[2].digits); lib.clock = a[2].clock;
      a[0].items.forEach(function (r) { var n = tidy(r[0]); if (!(n in names)) names[n] = r[1]; });
      L = { lib: lib, pop: root.PopRead.prep(a[2].text, a[0].items, {}), shop: root.ShopRead.prep(a[2].font, a[0].items) }; return true;
    });
    busy.catch(function () { busy = null; }); return busy;
  }
  function sig(im) { var h = 2166136261, d = im.data, st = Math.max(1, Math.floor(d.length / 4 / 20000)) * 4; for (var i = 0; i < d.length; i += st) { h = Math.imul(h ^ d[i], 16777619); h = Math.imul(h ^ d[i + 1], 16777619); h = Math.imul(h ^ d[i + 2], 16777619); } return im.width + "x" + im.height + "." + (h >>> 0).toString(36); }
  // a photo of a screen: icons match, but nowhere cleanly, and the small count digits are washed out. Its counts are all to be checked
  function blurred(w) {
    function mid(a) { a.sort(function (x, y) { return x - y; }); return a.length > 2 ? a[a.length >> 1] : null; }
    var z = w.slots.filter(function (v) { return v.state !== "unread"; }), spot = mid(z.map(function (v) { return v.spot; })), ink = mid(z.filter(function (v) { return v.qd; }).map(function (v) { return -v.qd.worst; }));
    return spot != null && spot > 45 || ink != null && ink < 28;
  }
  function row(o) { var r = { slot: null, state: "unread", name: null, id: null, choices: [], q: null, qSure: false, left: null, timed: false, sold: false, per: null, price: null, stats: null, slots: null, statsSure: false, unread: 0, crop: null }; for (var k in o) r[k] = o[k]; return r; }
  function pickList(cands, most) { var out = [], seen = {}; cands.forEach(function (c) { c.names.forEach(function (n, i) { n = tidy(n); if (!seen[n] && out.length < most) { seen[n] = 1; out.push({ name: n, id: c.ids[i] }); } }); }); return out; }
  function settle(r) {   // a name only when sure; a set of stars counts as one item whatever its number says
    if (r.state === "sure" && r.choices.length) { r.name = r.choices[0].name; r.id = r.choices[0].id; } else { r.name = null; r.id = null; if (r.state === "sure") r.state = "unread"; }
    var id = r.choices.length ? r.choices[0].id : 0; if (id && r.per == null) { if (isEquip(id)) { r.q = 1; r.qSure = true; } else if (isStar(id)) { r.left = r.qSure ? r.q : null; r.q = 1; r.qSure = r.state === "sure"; } } return r;
  }
  function bagRows(w) {
    var s = w.box.s, soft = blurred(w); return w.slots.map(function (z) {
      var same = z.state === "sure" || z.state === "pick", r = row({ slot: z.slot, state: z.state, timed: !!z.timed, q: z.q, qSure: z.qSure && !soft, choices: z.state === "unread" ? [] : pickList(same ? z.cands.slice(0, 1) : z.cands, same ? 200 : 5), crop: { x: w.box.x + (8 + z.slot % 5 * 36) * s, y: w.box.y + (50 + Math.floor(z.slot / 5) * 34) * s, w: 34 * s, h: 32 * s } });
       r.look = z.cands[0] ? z.cands[0].g : null; r.tab = w.tab; return settle(r);
    });
  }
  function shopRows(w) {
    return w.rows.map(function (z) {
      var n = z.n, ic = z.slot, good = ic && (ic.state === "sure" || ic.state === "pick"), icon = good ? pickList(ic.cands.slice(0, 1), 200) : [], list = [], state = "unread";
      function has(l, x) { return l.some(function (o) { return o.name === x; }); }
      if (n && n.sure) {
        list = n.same.map(function (m) { return { name: tidy(m.n.n), id: m.n.ids[0] }; });
        var both = list.filter(function (o) { return has(icon, o.name); }); if (list.length > 1 && both.length) list = both;   // a cut-off scroll name: its icon tells which kind
        state = list.length > 1 ? "pick" : "sure";
      } else {
        var guess = n && n.e < 0.7 ? n.R.slice(0, 4).map(function (m) { return { name: tidy(m.n.n), id: m.n.ids[0] }; }) : [], agree = guess.slice(0, 1).filter(function (o) { return has(icon, o.name); });
        if (agree.length) { list = agree; state = "sure"; } else { list = icon.slice(0, 5).concat(guess.slice(0, 3)).filter(function (o, i, a) { return a.map(function (q) { return q.name; }).indexOf(o.name) === i; }); state = list.length ? "unsure" : "unread"; }
      }
      var p = z.p && z.p.sure ? z.p : null, r = row({ slot: z.row, state: state, choices: list, sold: z.sold, per: p ? p.per : null, price: p ? p.price : null, q: ic && !z.sold ? ic.q : null, qSure: !!(ic && !z.sold && ic.qSure), crop: { x: z.x, y: z.y, w: z.w, h: z.h } });
      r.look = ic && ic.cands[0] ? ic.cands[0].g : null; return settle(r);
    });
  }
  function popRow(p) {
    var any = Object.keys(p.stats).length > 0, r = row({ state: p.nameSure ? "sure" : p.names.length ? "unsure" : "unread", from: "popup", choices: p.names.slice(0, p.nameSure ? 1 : 5).map(function (n) { return { name: tidy(n.name), id: n.id }; }), stats: p.equip && any ? p.stats : null, slots: p.equip ? p.slots : null, statsSure: p.equip && p.statsSure, unread: p.unread + (p.cut ? 1 : 0), crop: { x: p.box.x - 20 * p.box.s, y: p.box.y - 40 * p.box.s, w: 260 * p.box.s, h: 340 * p.box.s } });
    if (p.equip && p.statsSure && !any) r.stats = {}; r.q = null; r.equip = p.equip; settle(r); if (!p.equip) { r.q = null; r.qSure = false; } return r;
  }
  function stick(r, p) { r.stats = p.stats; r.slots = p.slots; r.statsSure = p.statsSure; r.unread = p.unread; r.from = "popup"; if (p.state === "sure") { r.state = "sure"; r.choices = p.choices; settle(r); } }
  function fits(r, p) { return p.state === "sure" && !r.sold && (r.name === p.name || r.state !== "sure" && r.choices.some(function (c) { return c.name === p.name; })); }
  function read(im) {
    if (!L) throw new Error("ItemRead.load() first");
    var out = { kind: "none", rows: [], hidden: 0, sig: sig(im), why: null, world: null }; if (im.width < 60 || im.height < 60) { out.why = "too-small"; return out; }
    var pops = root.PopRead.read(im, L.pop).filter(function (p) { return p.nameSure || p.names.length && p.lines.length; }).map(popRow), rows = [], bags, shops = root.ShopRead.read(im, L.shop, function (x, y, s, sold) { return root.InvRead.slotAt(im, L.lib, x, y, s, sold); });
    // the shop's two buttons are unmistakable, while its striped rows can pass for an inventory's slots: the shop wins its place
    bags = root.InvRead.read(im, L.lib).windows.filter(function (w) { var b = w.box; return !shops.some(function (h) { var x = h.box.x, y = h.box.y, s = h.box.s; return b.x < x + 243 * s && b.x + b.w > x && b.y < y + 316 * s && b.y + b.h > y + 60 * s && !w.slots.some(function (z) { return z.state === "sure" && z.cands[0].score < 12; }); }); });
    if (bags.length) { out.kind = "bag"; bags.forEach(function (w) { if (blurred(w)) out.why = "photo"; rows = rows.concat(bagRows(w)); out.hidden += w.hidden || 0; }); }
    else if (shops.length) { out.kind = "shop"; shops.forEach(function (w) { rows = rows.concat(shopRows(w)); }); }
    // a popup lying over the window belongs to one of its items; when two could own it, it stays a row of its own
    pops.forEach(function (p) { var own = rows.filter(function (r) { return !r.from && fits(r, p); }); if (own.length === 1) stick(own[0], p); else rows.push(p); });
    if (out.kind === "none" && rows.length) out.kind = "popup";
    out.rows = rows; if (!rows.length) out.why = out.kind === "none" ? (im.width < 180 && im.height < 180 ? "too-small" : "no-window") : null;
    else if (out.kind === "bag" && rows.length > 3 && rows.filter(function (r) { return r.state === "unread" || r.state === "unsure"; }).length > rows.length / 2) out.why = "photo";
    return out;
  }
  function likeness(a, b) {   // 1 the same thing, -1 surely not, 0 can't tell
    var known = a.state === "sure" && b.state === "sure"; if (known && a.name !== b.name) return -1; if (!known && (a.look == null || a.look !== b.look)) return a.state === "unread" || b.state === "unread" || a.state === "unsure" || b.state === "unsure" ? 0 : -1;
    if (a.price !== b.price && a.price != null && b.price != null) return -1; var x = a.left != null || b.left != null ? a.left : a.q, y = a.left != null || b.left != null ? b.left : b.q; if (a.qSure && b.qSure && x !== y && x != null && y != null) return -1; return 1;
  }
  function overlap(A, B, kind) {   // the same window scrolled by some rows: every slot both show must agree
    var step = kind === "bag" ? 5 : 1, best = null, a = A.filter(function (r) { return r.slot != null; }), b = B.filter(function (r) { return r.slot != null; }); if (!a.length || !b.length) return null;
    for (var d = -120; d <= 120; d += step) {
      var hit = 0, miss = 0, kinds = {}, pairs = []; b.forEach(function (r) { var q = a.filter(function (o) { return o.slot === r.slot + d && o.tab === r.tab; })[0]; if (!q) { var s = r.slot + d; if (s >= 0 && s < (kind === "bag" ? 30 : 6)) miss += r.state === "unread" ? 0 : 1; return; } var v = likeness(q, r); if (v < 0) miss += 5; else if (v > 0) { hit++; kinds[(r.name || r.look) + "." + r.q + "." + r.left + "." + r.price] = 1; pairs.push([q, r]); } });
      a.forEach(function (r) { var s = r.slot - d; if (s >= 0 && s < (kind === "bag" ? 30 : 6) && !b.some(function (o) { return o.slot === s; })) miss += r.state === "unread" ? 0 : 1; });
      var n = Object.keys(kinds).length; if (hit && miss <= hit * 0.1 && (!best || n > best.n)) best = { n: n, d: d, pairs: pairs };
    } return best;
  }
  function merge(list) {
    var all = [], done = []; list.forEach(function (R, i) {
      var rows = R.rows.map(function (r) { var c = {}; for (var k in r) c[k] = r[k]; c.pic = i; c.dup = false; c.maybeDup = false; return c; }), twin = done.filter(function (o) { return o.sig === R.sig; })[0];
      if (twin) rows.forEach(function (r) { r.dup = true; });
      else done.forEach(function (o) { if (o.kind !== R.kind || R.kind !== "bag" && R.kind !== "shop") return; var m = overlap(o.rows, rows, R.kind); if (!m) return; m.pairs.forEach(function (p) { if (m.n >= 3) { p[1].dup = true; if (p[1].from && !p[0].from) stick(p[0], p[1]); } else p[1].maybeDup = true; }); });
      if (!twin) done.push({ sig: R.sig, kind: R.kind, rows: rows }); all = all.concat(rows);
    });
    // a popup photographed on its own usually belongs to an item already listed from the inventory
    all.forEach(function (p) { if (p.from !== "popup" || p.slot != null || p.dup) return; var own = all.filter(function (r) { return r.slot != null && !r.dup && !r.from && r.per == null && fits(r, p); }); if (own.length) { stick(own[0], p); p.dup = true; return; } if (all.some(function (r) { return r !== p && !r.dup && r.from === "popup" && r.pic < p.pic && r.name === p.name && p.name && JSON.stringify(r.stats) === JSON.stringify(p.stats) && r.slots === p.slots; })) p.maybeDup = true; });
    return all;
  }
  // what the player already has, so the same inventory scanned again isn't added twice. rows and held: { n, q, x, eq }, x being
  // the stats (null = not read) and eq equipment. -> { verdict, rows: [{ kind, have, add }] } in the order of rows
  //   kind "new" · "same" · "more" (add the difference) · "less" (nothing is taken away) · "maybe" (that equipment is held, but
  //   the stats are missing on one side: ask) · add: how many to save when only new things are wanted
  //   verdict "same": three or more different stacks have exactly the count already held · "some": a few names match · "none"
  function compare(rows, held) {
    function key(r) { return r.n + "|" + (r.eq ? r.x ? Object.keys(r.x).filter(function (k) { return r.x[k] != null; }).sort().map(function (k) { return k + ":" + r.x[k]; }).join() : "?" : ""); }
    function count(L) { var o = {}; L.forEach(function (r) { var k = key(r); o[k] = (o[k] || 0) + (r.q || 1); }); return o; }
    var have = count(held), pic = count(rows), left = {}, free = {}, equal = 0, any = false, out;
    Object.keys(have).forEach(function (k) { left[k] = have[k]; });
    out = rows.map(function (r) {   // the same piece first, so that an unread one can only stand for what is left over
      var k = key(r), h = have[k] || 0, q = r.q || 1, t; if (r.eq && !r.x) return null; t = Math.min(left[k] || 0, q); left[k] = (left[k] || 0) - t;
      return { kind: !h ? "new" : pic[k] === h ? "same" : pic[k] > h ? "more" : "less", have: h, add: q - t };
    });
    held.forEach(function (r) { if (r.eq) free[r.n] = 0; }); Object.keys(free).forEach(function (n) { Object.keys(left).forEach(function (k) { if (k.slice(0, n.length + 1) === n + "|") free[n] += left[k]; }); });
    rows.forEach(function (r, i) {
      var o = out[i], bare = left[r.n + "|?"] || 0; if (!r.eq || o && (o.kind !== "new" || !bare)) return;
      var f = r.x ? bare : free[r.n] || 0; if (f > 0) { out[i] = { kind: "maybe", have: f, add: 0 }; free[r.n]--; if (r.x) left[r.n + "|?"]--; } else out[i] = { kind: "new", have: 0, add: r.q || 1 };
    });
    Object.keys(pic).forEach(function (k) { if (have[k] === pic[k] && pic[k] > 1) equal++; }); any = out.some(function (o) { return o.have > 0; });
    return { verdict: equal >= 3 ? "same" : any ? "some" : "none", rows: out };
  }
  // the same as load + read, but on a thread of its own, so the page keeps moving while a picture is read. Where the browser
  // can't do that, it is read in the page. -> promise of read()'s result
  var SELF = typeof document !== "undefined" && document.currentScript ? document.currentScript.src : null, W = null, wait = {}, num = 0;
  function readAway(im, at, v) {
    function here() { return load(at, v).then(function () { return read(im); }); }
    if (!SELF || typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" || W === false) return here();
    return new Promise(function (ok, no) {
      if (!W) {
        try { W = new Worker(SELF); } catch (e) { W = false; return here().then(ok, no); }
        W.onmessage = function (e) { var f = wait[e.data.id]; delete wait[e.data.id]; if (f) f(e.data.out); };
        W.onerror = function () { W = false; var k = wait; wait = {}; Object.keys(k).forEach(function (i) { k[i](null); }); };
      }
      var id = ++num; wait[id] = function (out) { if (out) ok(out); else here().then(ok, no); }; W.postMessage({ id: id, im: im, at: new URL(at || "/assets/", location.href).href, v: v });
    });
  }
  if (typeof document === "undefined" && typeof WorkerGlobalScope !== "undefined") root.onmessage = function (e) { var q = e.data; load(q.at, q.v).then(function () { return read(q.im); }).catch(function () { return null; }).then(function (out) { root.postMessage({ id: q.id, out: out }); }); };
  root.ItemRead = { load: load, read: read, readAway: readAway, away: function () { return !!W; }, merge: merge, compare: compare };
})(typeof window !== "undefined" ? window : globalThis);
