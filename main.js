(function () {
  'use strict';
  var S = window.Sim, W = S.W, H = S.H, N = S.N, T = S.T, YEAR = S.YEAR, SL = S.SEASON_LEN, CFG = S.CFG;
  var canvas = document.getElementById('map'), ctx = canvas.getContext('2d');
  var grain = document.createElement('canvas');
  var $ = function (id) { return document.getElementById(id); };
  var RATE = 14; // ticks per second while a season plays out
  var COL = { 1: [250, 240, 205], 2: [232, 154, 60], 3: [95, 176, 196] };
  var CAP = { 1: '#f6ecd0', 2: '#e69a3c', 3: '#5fb0c4' };
  function syncColours() { for (var o = 2; o <= 3; o++) { COL[o] = g.p[o].col; CAP[o] = g.p[o].cap; } var tb = $('turf').children; for (var q = 0; q < 3; q++) tb[q].style.background = CAP[q + 1]; }
  var TINT = ['rgba(150,180,225,0.09)', 'rgba(120,170,110,0.045)', 'rgba(235,190,80,0.04)', 'rgba(215,100,40,0.07)'];
  var SABBR = ['Win', 'Spr', 'Sum', 'Aut'];
  var HINTS = {
    winter: 'Dormant season. Growth is short and dear, and trees send almost no sugar. Reach toward roots and logs, then end the season.',
    spring: 'Rain wakes the soil and threads reach furthest. This is the season to expand.',
    summer: 'Trees pay the most sugar now. Thicken your borders and keep the network joined.',
    autumn: 'Fruiting season. Each mushroom costs an action, 12 biomass and 2 nutrients. Spores are your score.'
  };
  var TERRAIN = ['Soil', 'Rock', 'Tree trunk', 'Tree root', 'Dead wood'];

  var g, phase = 'plan', ap = CFG.ap, undo = [], tool = 'grow', hover = -1, ptr = { x: 0, y: 0 };
  var preview = null, fc = null, s0 = null, resolveAcc = 0, resolveTicks = 0, skip = false;
  var cs = 16, paths = null, webEdges = [null, [], [], []], pathsDirty = true, particles = [], shownMsg = 0, walkable = N, toastTimer = 0;
  var lastNow = performance.now();
  var JX = new Float32Array(N), JY = new Float32Array(N);
  var infoMode = false, toolInfo = '';

  function hash(i, k) { var x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); }
  for (var i0 = 0; i0 < N; i0++) { JX[i0] = (hash(i0, 1) - 0.5) * 0.45; JY[i0] = (hash(i0, 2) - 0.5) * 0.45; }
  function px(i) { return (i % W) + 0.5 + JX[i]; }
  function py(i) { return ((i / W) | 0) + 0.5 + JY[i]; }
  function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
  function r1(x) { return Math.round(x * 10) / 10; }
  function fmt(x) { return Math.abs(x) >= 100 ? String(Math.round(x)) : String(r1(x)); }
  function count(o) { var n = 0; for (var i = 0; i < N; i++) if (g.owner[i] === o) n++; return n; }
  function season() { return S.seasonOf(g.t); }

  /* ---------- turn flow ---------- */
  function newGame() {
    g = S.createGame((Math.random() * 2147483647) | 0);
    syncColours();
    phase = 'plan'; shownMsg = 0; particles = []; pathsDirty = true; skip = false; preview = null;
    walkable = 0;
    for (var i = 0; i < N; i++) if (g.terrain[i] !== T.ROCK && g.terrain[i] !== T.TRUNK) walkable++;
    $('notes').innerHTML = ''; $('over').hidden = true;
    $('report').innerHTML = '<p class="muted">Nothing yet. End your first season to see how the colony fared.</p>';
    flushMsgs(); beginTurn(); centreOnCore();
  }
  function centreOnCore() {
    var sc = $('scroller'), cc = g.p[1].core;
    sc.scrollLeft = ((cc % W) + 0.5) / W * sc.scrollWidth - sc.clientWidth / 2;
  }
  function beginTurn() {
    ap = CFG.ap; undo = []; phase = 'plan'; skip = false;
    S.computeConn(g);
    var s = season();
    $('hint').textContent = HINTS[s.id];
    $('ctGrow').textContent = 'Up to ' + s.reach + ' cells, ' + r1(CFG.cost * s.cost) + ' B each';
    $('ctThicken').textContent = CFG.thickenPer + ' B a cell, 5×5 area';
    $('ctFruit').textContent = CFG.fruitB + ' B + ' + CFG.fruitN + ' N, autumn';
    $('ctAttack').textContent = CFG.attackPer + ' B a cell, odds shown';
    refresh();
  }
  function refresh() {
    S.computeConn(g);
    fc = phase === 'plan' ? S.forecast(g) : null;
    computePreview(); updateUI(); renderInfo();
  }
  function stats() {
    S.computeConn(g);
    return { t: g.t, B: g.p[1].B, N: g.p[1].N, cells: g.p[1].cells, rc: [g.p[2].cells, g.p[3].cells], sp: g.p[1].spores };
  }
  function endSeason() {
    if (phase === 'resolve') { skip = true; return; }
    if (phase !== 'plan' || g.over) return;
    s0 = stats(); phase = 'resolve'; resolveTicks = 0; resolveAcc = 0; skip = false; preview = null; undo = [];
    hideTip(); updateUI();
  }
  function finishSeason() {
    var after = stats();
    flushMsgs();
    var r = { s: S.seasonOf(s0.t), year: Math.floor(s0.t / YEAR) + 1, a: s0, b: after };
    renderReport(r);
    if (g.over) { phase = 'over'; updateUI(); showEnd(); return; }
    beginTurn();
  }

  /* ---------- actions ---------- */
  function doAction(i) {
    if (phase !== 'plan' || g.over || i < 0) return;
    var r, snap = S.snapshot(g);
    if (tool === 'grow') {
      if (g.owner[i] === 1) { toast('Already your hyphae. Click open soil to branch out.'); return; }
      if (ap <= 0) { toast('No actions left. End the season.'); return; }
      r = S.growBranch(g, i, true);
    } else if (tool === 'thicken') { if (ap <= 0) { toast('No actions left. End the season.'); return; } r = S.thickenPlan(g, i, true); }
    else if (tool === 'fruit') { if (ap <= 0) { toast('No actions left. End the season.'); return; } r = S.fruit(g, 1, i); }
    else { if (ap <= 0) { toast('No actions left. End the season.'); return; } r = S.attackPlan(g, i, true); }
    if (!r.ok) { toast(r.msg); return; }
    if (tool === 'attack') { undo = []; toast(r.won + ' of ' + r.tried + ' cells captured.'); } else undo.push(snap);
    ap--; pathsDirty = true; flushMsgs(); refresh();
  }
  function undoAction() {
    if (phase !== 'plan' || !undo.length) return;
    S.restore(g, undo.pop()); ap++; pathsDirty = true; refresh();
  }

  function computePreview() {
    preview = null;
    if (phase !== 'plan' || hover < 0) { hideTip(); return; }
    var i = hover, r;
    if (tool === 'grow') {
      if (g.owner[i] === 1) { hideTip(); return; }
      r = S.growBranch(g, i, false);
      var linkTxt = '';
      if (r.ok) {
        var wi0 = S.webInfo(g, 1);
        for (var q = 0; q < r.cells.length; q++) if (g.terrain[r.cells[q]] === T.ROOT) {
          var trq = g.trees[g.treeId[r.cells[q]]];
          if (wi0.trees.indexOf(trq.id) < 0) { linkTxt = ' · links ' + (trq.kind === 'mother' ? 'the mother tree' : trq.kind === 'sapling' ? 'a sapling' : 'a tree'); break; }
        }
      }
      preview = r.ok ? { kind: 'grow', cells: r.cells, ok: true, text: r.cells.length + (r.cells.length === 1 ? ' cell' : ' cells') + ' · ' + r1(r.cost) + ' B' + (r.reached ? '' : ' · reach limit') + linkTxt } : { kind: 'none', ok: false, text: r.msg };
    } else if (tool === 'thicken') {
      if (g.owner[i] !== 1) { hideTip(); return; }
      r = S.thickenPlan(g, i, false);
      preview = r.ok ? { kind: 'box', cells: r.cells, ok: true, text: 'Thicken ' + r.cells.length + ' cells · ' + r1(r.cost) + ' B' } : { kind: 'none', ok: false, text: r.msg };
    } else if (tool === 'fruit') {
      if (g.owner[i] !== 1) { hideTip(); return; }
      r = S.fruit(g, 1, i, true);
      preview = r.ok ? { kind: 'box', cells: [i], ok: true, text: 'Fruit here · ' + CFG.fruitB + ' B + ' + CFG.fruitN + ' N' } : { kind: 'none', ok: false, text: r.msg };
    } else {
      if (g.owner[i] < 2) { hideTip(); return; }
      r = S.attackPlan(g, i, false);
      preview = r.ok ? { kind: 'atk', cells: r.cells, ok: true, text: 'Attack ' + r.tried + (r.tried === 1 ? ' cell' : ' cells') + ' · about ' + Math.round(r.odds * 100) + '% each · ' + r1(r.cost) + ' B' } : { kind: 'none', ok: false, text: r.msg };
    }
    if (ap <= 0 && preview) { preview.ok = false; preview.text = 'No actions left. End the season.'; }
    showTip(preview.text, !preview.ok);
  }
  function showTip(text, bad) { var t = $('tip'); t.hidden = false; t.textContent = text; t.className = 'tip' + (bad ? ' bad' : ''); placeTip(); }
  function placeTip() {
    var t = $('tip'), w = t.offsetWidth, x = ptr.x, y = ptr.y;
    if (x + 14 + w > canvas.clientWidth) x = canvas.clientWidth - w - 14;
    t.style.left = Math.max(0, x) + 'px'; t.style.top = y + 'px';
  }
  function hideTip() { $('tip').hidden = true; }

  /* ---------- setup ---------- */
  function resize() {
    var cssW = canvas.clientWidth, dpr = Math.min(window.devicePixelRatio || 1, 2);
    cs = Math.max(10, Math.floor(cssW * dpr / W));
    canvas.width = W * cs; canvas.height = H * cs;
    buildGrain();
  }
  function buildGrain() {
    grain.width = W * cs; grain.height = H * cs;
    var c = grain.getContext('2d'), k;
    c.fillStyle = '#1b130f'; c.fillRect(0, 0, grain.width, grain.height);
    for (k = 0; k < 70; k++) {
      var x = hash(k, 5) * grain.width, y = hash(k, 6) * grain.height, r = (0.07 + hash(k, 7) * 0.16) * grain.width;
      var gr = c.createRadialGradient(x, y, 0, x, y, r), light = hash(k, 8) > 0.5;
      gr.addColorStop(0, light ? 'rgba(96,64,42,0.17)' : 'rgba(6,4,3,0.3)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = gr; c.fillRect(0, 0, grain.width, grain.height);
    }
    for (k = 0; k < N * 6; k++) {
      var sx = hash(k, 11) * grain.width, sy = hash(k, 12) * grain.height, v = hash(k, 13);
      c.fillStyle = v > 0.5 ? 'rgba(180,130,90,' + (0.04 + v * 0.06) + ')' : 'rgba(0,0,0,' + (0.15 + v * 0.2) + ')';
      c.fillRect(sx, sy, Math.max(1, cs * 0.07), Math.max(1, cs * 0.07));
    }
    c.strokeStyle = 'rgba(255,230,200,0.022)'; c.lineWidth = 1; c.beginPath();
    for (var gx = 0; gx <= W; gx++) { c.moveTo(gx * cs, 0); c.lineTo(gx * cs, H * cs); }
    for (var gy = 0; gy <= H; gy++) { c.moveTo(0, gy * cs); c.lineTo(W * cs, gy * cs); }
    c.stroke();
  }

  /* ---------- hyphae paths ---------- */
  function buildPaths() {
    paths = [null];
    var o, i, k;
    for (o = 1; o <= 3; o++) paths.push({ th: [new Path2D(), new Path2D(), new Path2D()], nodes: [null, new Path2D(), new Path2D()], dead: new Path2D(), tips: [] });
    var D = [[1, 0], [-1, 1], [0, 1], [1, 1]];
    for (i = 0; i < N; i++) {
      o = g.owner[i]; if (!o) continue;
      var P = paths[o], live = g.conn[i] === o, x = i % W, y = (i / W) | 0, ax = px(i), ay = py(i), same = 0;
      for (k = 0; k < 4; k++) {
        var nx = x + D[k][0], ny = y + D[k][1];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        var j = ny * W + nx;
        if (g.owner[j] !== o) continue;
        var bx = px(j), by = py(j), mx = (ax + bx) / 2, my = (ay + by) / 2;
        var off = (hash(i, 20 + k) - 0.5) * 0.35, dx = bx - ax, dy = by - ay;
        var path = (live && g.conn[j] === o) ? P.th[Math.floor((g.thick[i] + g.thick[j]) / 2) - 1] : P.dead;
        path.moveTo(ax, ay); path.quadraticCurveTo(mx - dy * off, my + dx * off, bx, by);
      }
      var nb = S.NB8[i];
      for (k = 0; k < nb.length; k++) if (g.owner[nb[k]] === o) same++;
      var hairs = hash(i, 30) > 0.45 ? 2 : 1;
      for (k = 0; k < hairs; k++) {
        var ang = hash(i, 31 + k) * 6.283, len = 0.28 + hash(i, 35 + k) * 0.3, hp = live ? P.th[0] : P.dead;
        hp.moveTo(ax, ay); hp.lineTo(ax + Math.cos(ang) * len, ay + Math.sin(ang) * len);
      }
      if (live && g.thick[i] >= 2) { var nr = g.thick[i] === 2 ? 0.17 : 0.3; P.nodes[g.thick[i] - 1].moveTo(ax + nr, ay); P.nodes[g.thick[i] - 1].arc(ax, ay, nr, 0, 6.283); }
      if (live && same <= 2) P.tips.push(ax, ay);
    }
    webEdges = [null];
    for (o = 1; o <= 3; o++) {
      var wi = S.webInfo(g, o), pts = wi.trees.map(function (id) { return { x: g.trees[id].cx + 1, y: g.trees[id].cy + 1 }; }), E = [], inT = [0];
      while (pts.length > 1 && inT.length < pts.length) {
        var bd = 1e9, ba = -1, bb = -1;
        inT.forEach(function (a) { pts.forEach(function (p2, b) { if (inT.indexOf(b) >= 0) return; var d = Math.hypot(pts[a].x - p2.x, pts[a].y - p2.y); if (d < bd) { bd = d; ba = a; bb = b; } }); });
        E.push([pts[ba].x, pts[ba].y, pts[bb].x, pts[bb].y]); inT.push(bb);
      }
      webEdges.push(E);
    }
    pathsDirty = false;
  }

  /* ---------- drawing ---------- */
  function draw(now) {
    if (pathsDirty || !paths) buildPaths();
    var si = Math.floor((g.t % YEAR) / SL), i, k;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(grain, 0, 0);
    ctx.setTransform(cs, 0, 0, cs, 0, 0);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    var lv = [null, new Path2D(), new Path2D(), new Path2D(), new Path2D()];
    for (i = 0; i < N; i++) {
      var n = g.nut[i]; if (n < 0.6) continue;
      var l = n > 6 ? 4 : n > 4 ? 3 : n > 2 ? 2 : 1, x = i % W, y = (i / W) | 0;
      for (k = 0; k < l + 1; k++) lv[l].rect(x + 0.08 + hash(i, 40 + k) * 0.74, y + 0.08 + hash(i, 50 + k) * 0.74, 0.15, 0.15);
    }
    for (k = 1; k <= 4; k++) { ctx.fillStyle = 'rgba(134,201,172,' + (0.35 + k * 0.15) + ')'; ctx.fill(lv[k]); }

    var rk = new Path2D();
    for (i = 0; i < N; i++) if (g.terrain[i] === T.ROCK) { var rx = px(i), ry = py(i); rk.moveTo(rx + 0.62, ry); rk.arc(rx, ry, 0.62, 0, 6.283); }
    ctx.fillStyle = '#3b3330'; ctx.fill(rk); ctx.strokeStyle = 'rgba(255,240,220,0.09)'; ctx.lineWidth = 0.06; ctx.stroke(rk);

    var parO = g.p[2].parasite ? 2 : g.p[3].parasite ? 3 : 0;
    g.trees.forEach(function (tr) {
      if (tr.dead) return;
      var hl = Math.max(0, 1 - tr.infect / CFG.treeLife);
      var gr = ctx.createRadialGradient(tr.cx + 1, tr.cy + 1, 0.5, tr.cx + 1, tr.cy + 1, 7);
      gr.addColorStop(0, 'rgba(0,0,0,0.22)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gr; ctx.fillRect(tr.cx - 6.5, tr.cy - 6.5, 15, 15);
      ctx.strokeStyle = 'rgba(154,85,53,' + (0.35 + 0.55 * hl) + ')'; ctx.lineWidth = 0.2; ctx.beginPath();
      tr.segs.forEach(function (sg) { ctx.moveTo(sg[0], sg[1]); ctx.lineTo(sg[2], sg[3]); });
      ctx.stroke();
      ctx.strokeStyle = 'rgba(210,140,95,0.35)'; ctx.lineWidth = 0.06; ctx.stroke();
      var R = tr.kind === 'mother' ? 1.75 : tr.kind === 'sapling' ? 0.8 : 1.15, rk2 = R / 1.15, tcx = tr.cx + 1, tcy = tr.cy + 1;
      if (tr.kind === 'mother') { ctx.fillStyle = 'rgba(232,193,90,0.07)'; ctx.beginPath(); ctx.arc(tcx, tcy, R + 1.4, 0, 6.283); ctx.fill(); }
      ctx.fillStyle = '#4a2e1d'; ctx.beginPath(); ctx.arc(tcx, tcy, R, 0, 6.283); ctx.fill();
      ctx.strokeStyle = 'rgba(225,175,125,0.4)'; ctx.lineWidth = 0.05;
      [0.9, 0.65, 0.4, 0.18].forEach(function (r) { ctx.beginPath(); ctx.arc(tcx, tcy, r * rk2, 0, 6.283); ctx.stroke(); });
      if (tr.infect > 0 && parO) {
        ctx.fillStyle = 'rgba(40,12,8,' + (0.65 * (1 - hl)) + ')'; ctx.beginPath(); ctx.arc(tcx, tcy, R, 0, 6.283); ctx.fill();
        ctx.strokeStyle = rgba(COL[parO], 0.95); ctx.lineWidth = 0.16; ctx.beginPath(); ctx.arc(tcx, tcy, R + 0.7, -Math.PI / 2, -Math.PI / 2 + 6.283 * (1 - hl)); ctx.stroke();
      }
      if (tr.kind === 'mother') {
        ctx.strokeStyle = 'rgba(232,193,90,0.9)'; ctx.lineWidth = 0.1; ctx.setLineDash([0.28, 0.22]); ctx.lineDashOffset = -now / 220;
        ctx.beginPath(); ctx.arc(tcx, tcy, R + 0.4, 0, 6.283); ctx.stroke(); ctx.setLineDash([]);
      } else if (tr.kind === 'sapling') {
        ctx.strokeStyle = 'rgba(169,201,127,0.85)'; ctx.lineWidth = 0.07; ctx.beginPath(); ctx.arc(tcx, tcy, R + 0.28, 0, 6.283); ctx.stroke();
      }
      tr.tiles.forEach(function (ti) {
        var o = g.owner[ti]; if (!o) return;
        var cx = (ti % W) + 0.5, cy = ((ti / W) | 0) + 0.5, p = 0.85 + 0.15 * Math.sin(now / 500 + ti);
        ctx.fillStyle = rgba(COL[o], 0.22 * p); ctx.beginPath(); ctx.arc(cx, cy, 0.46, 0, 6.283); ctx.fill();
        ctx.strokeStyle = rgba(COL[o], 0.9); ctx.lineWidth = 0.07; ctx.stroke();
      });
    });

    g.logs.forEach(function (lg) {
      var left = 0; lg.tiles.forEach(function (ti) { left += g.wood[ti]; });
      var f = left / (lg.tiles.length * CFG.woodPerTile), r = Math.round(58 + f * 64), gg = Math.round(42 + f * 42), b = Math.round(32 + f * 22);
      var x = lg.x + 0.08, y = lg.y + 0.08, w = lg.w - 0.16, h = lg.h - 0.16;
      ctx.fillStyle = 'rgb(' + r + ',' + gg + ',' + b + ')'; ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, 0.45); else ctx.rect(x, y, w, h);
      ctx.fill();
      ctx.strokeStyle = 'rgba(20,12,8,0.45)'; ctx.lineWidth = 0.05; ctx.beginPath();
      if (lg.horiz) for (k = 1; k < lg.h * 2; k++) { ctx.moveTo(x + 0.4, lg.y + k * 0.5); ctx.lineTo(x + w - 0.4, lg.y + k * 0.5); }
      else for (k = 1; k < lg.w * 2; k++) { ctx.moveTo(lg.x + k * 0.5, y + 0.4); ctx.lineTo(lg.x + k * 0.5, y + h - 0.4); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(230,190,140,' + (0.15 + f * 0.3) + ')'; ctx.lineWidth = 0.05;
      var ex = lg.horiz ? [x + 0.5, x + w - 0.5] : [lg.x + lg.w / 2], ey = lg.horiz ? [lg.y + lg.h / 2] : [y + 0.5, y + h - 0.5];
      ex.forEach(function (ax) { ey.forEach(function (ay) { [0.4, 0.22].forEach(function (rr) { ctx.beginPath(); ctx.arc(ax, ay, rr, 0, 6.283); ctx.stroke(); }); }); });
    });

    var pulse = 0.9 + 0.1 * Math.sin(now / 600), gw = [0.3, 0.62, 1.0], cw = [0.08, 0.2, 0.38];
    [3, 2, 1].forEach(function (o) {
      var P = paths[o], c = COL[o], core = o === 1 ? 0.95 : 0.85;
      ctx.strokeStyle = 'rgba(130,100,80,0.6)'; ctx.lineWidth = 0.07; ctx.stroke(P.dead);
      ctx.globalCompositeOperation = 'lighter';
      for (var t = 0; t < 3; t++) { ctx.strokeStyle = rgba(c, 0.1 * pulse); ctx.lineWidth = gw[t]; ctx.stroke(P.th[t]); }
      ctx.fillStyle = rgba(c, 0.09 * pulse); ctx.lineWidth = 0.5;
      ctx.save(); ctx.scale(1, 1); ctx.fill(P.nodes[1]); ctx.fill(P.nodes[2]); ctx.restore();
      ctx.globalCompositeOperation = 'source-over';
      for (t = 0; t < 3; t++) { ctx.strokeStyle = rgba(c, t === 0 ? core * 0.72 : core); ctx.lineWidth = cw[t]; ctx.stroke(P.th[t]); }
      ctx.fillStyle = rgba(c, core); ctx.fill(P.nodes[1]); ctx.fill(P.nodes[2]);
      // bright inner core makes cords read as tubes
      ctx.strokeStyle = 'rgba(255,252,240,0.55)'; ctx.lineWidth = 0.07; ctx.stroke(P.th[1]);
      ctx.lineWidth = 0.14; ctx.stroke(P.th[2]);
      ctx.fillStyle = 'rgba(255,252,240,0.55)'; ctx.fill(P.nodes[2]);
      ctx.globalCompositeOperation = 'lighter';
      for (t = 0; t < P.tips.length; t += 2) {
        var ph = 0.6 + 0.4 * Math.sin(now / 350 + P.tips[t] * 3);
        ctx.fillStyle = rgba(c, 0.5 * ph); ctx.beginPath(); ctx.arc(P.tips[t], P.tips[t + 1], 0.2, 0, 6.283); ctx.fill();
        ctx.fillStyle = rgba(c, 0.1 * ph); ctx.beginPath(); ctx.arc(P.tips[t], P.tips[t + 1], 0.55, 0, 6.283); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
      var cc = g.p[o].core, cxx = (cc % W) + 0.5, cyy = ((cc / W) | 0) + 0.5;
      ctx.strokeStyle = rgba(c, 0.9); ctx.lineWidth = 0.07; ctx.beginPath(); ctx.arc(cxx, cyy, 0.75, 0, 6.283); ctx.stroke();
      ctx.fillStyle = rgba(c, 0.3); ctx.fill();
    });

    [3, 2, 1].forEach(function (o) {
      var E = webEdges[o]; if (!E || !E.length) return;
      E.forEach(function (e) {
        var mx = (e[0] + e[2]) / 2, my = (e[1] + e[3]) / 2, dx = e[2] - e[0], dy = e[3] - e[1], off = 0.12;
        ctx.beginPath(); ctx.moveTo(e[0], e[1]); ctx.quadraticCurveTo(mx - dy * off, my + dx * off, e[2], e[3]);
        ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = rgba(COL[o], 0.1); ctx.lineWidth = 0.55; ctx.stroke();
        ctx.globalCompositeOperation = 'source-over'; ctx.strokeStyle = rgba(COL[o], 0.85); ctx.lineWidth = 0.1;
        ctx.setLineDash([0.32, 0.28]); ctx.lineDashOffset = -now / 140; ctx.stroke(); ctx.setLineDash([]);
      });
    });

    g.fruits.forEach(function (f) {
      var h = f.age === 0 && phase === 'plan' ? 0.75 : Math.min(1, f.age / 3), x = (f.i % W) + 0.5, y = ((f.i / W) | 0) + 0.5;
      var fade = f.age > CFG.fruitGrow + CFG.fruitLife - 3 ? 0.55 : 1, topY = y + 0.35 - 1.25 * h;
      ctx.globalAlpha = fade;
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(x, y + 0.4, 0.5, 0.2, 0, 0, 6.283); ctx.fill();
      ctx.strokeStyle = '#efe3cf'; ctx.lineWidth = 0.24; ctx.beginPath(); ctx.moveTo(x, y + 0.38); ctx.lineTo(x, topY); ctx.stroke();
      ctx.fillStyle = CAP[f.o]; ctx.beginPath(); ctx.ellipse(x, topY, 0.85 * h + 0.05, 0.48 * h + 0.03, 0, Math.PI, 0); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      if (h > 0.6) { ctx.beginPath(); ctx.arc(x - 0.28, topY - 0.17, 0.07, 0, 6.283); ctx.arc(x + 0.22, topY - 0.22, 0.06, 0, 6.283); ctx.fill(); }
      ctx.globalAlpha = 1;
    });

    for (k = 0; k < particles.length; k++) {
      var pt = particles[k]; ctx.fillStyle = rgba(COL[pt.o], Math.max(0, pt.life / pt.max) * 0.85);
      ctx.beginPath(); ctx.arc(pt.x, pt.y, 0.07, 0, 6.283); ctx.fill();
    }

    // previews
    if (phase === 'plan' && hover >= 0) {
      var col = preview && !preview.ok ? '#e0693f' : tool === 'attack' ? '#e0693f' : tool === 'fruit' ? '#e69a3c' : '#f6ecd0';
      if (preview && preview.ok) {
        if (preview.kind === 'grow') {
          ctx.strokeStyle = 'rgba(250,240,205,0.5)'; ctx.lineWidth = 0.1; ctx.setLineDash([0.18, 0.2]);
          ctx.beginPath();
          preview.cells.forEach(function (c, n) { var cx = (c % W) + 0.5, cy = ((c / W) | 0) + 0.5; if (n) ctx.lineTo(cx, cy); else ctx.moveTo(cx, cy); });
          ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(250,240,205,0.65)';
          preview.cells.forEach(function (c) { ctx.beginPath(); ctx.arc((c % W) + 0.5, ((c / W) | 0) + 0.5, 0.17, 0, 6.283); ctx.fill(); });
          var e = preview.cells[preview.cells.length - 1];
          ctx.strokeStyle = 'rgba(250,240,205,0.95)'; ctx.lineWidth = 0.08; ctx.beginPath(); ctx.arc((e % W) + 0.5, ((e / W) | 0) + 0.5, 0.42, 0, 6.283); ctx.stroke();
        } else {
          ctx.strokeStyle = preview.kind === 'atk' ? 'rgba(224,105,63,0.95)' : 'rgba(246,236,208,0.85)'; ctx.lineWidth = 0.07;
          preview.cells.forEach(function (c) { ctx.strokeRect((c % W) + 0.1, ((c / W) | 0) + 0.1, 0.8, 0.8); });
        }
      }
      ctx.strokeStyle = col; ctx.lineWidth = 0.08; ctx.strokeRect((hover % W) + 0.06, ((hover / W) | 0) + 0.06, 0.88, 0.88);
    }
    ctx.fillStyle = TINT[si]; ctx.fillRect(0, 0, W, H);
  }

  /* ---------- loop ---------- */
  function frame(now) {
    var dt = Math.min(0.1, (now - lastNow) / 1000); lastNow = now;
    if (phase === 'resolve') {
      resolveAcc += dt * (skip ? 1000 : RATE);
      var n = 0;
      while (resolveAcc >= 1 && resolveTicks < SL && !g.over) { S.step(g); resolveTicks++; resolveAcc--; n++; }
      if (n) {
        pathsDirty = true; flushMsgs(); updateUI();
        $('endBtn').textContent = skip ? 'Finishing…' : 'Skip ▸';
      }
      if (!skip) g.fruits.forEach(function (f) {
        if (f.age > CFG.fruitGrow && particles.length < 360 && Math.random() < dt * RATE * 0.5) {
          particles.push({ x: (f.i % W) + 0.5, y: ((f.i / W) | 0) - 0.7, vx: (Math.random() - 0.3) * 0.9, vy: -0.3 - Math.random() * 0.7, life: 2.5, max: 2.5, o: f.o });
        }
      });
      if (resolveTicks >= SL || g.over) finishSeason();
    }
    for (var k = particles.length - 1; k >= 0; k--) {
      var p = particles[k]; p.x += p.vx * dt; p.y += p.vy * dt; p.vx += (Math.random() - 0.5) * dt * 2; p.life -= dt;
      if (p.life <= 0) particles.splice(k, 1);
    }
    draw(now);
    requestAnimationFrame(frame);
  }

  /* ---------- UI ---------- */
  function stamp(t) { return 'Y' + (Math.floor(t / YEAR) + 1) + ' · ' + SABBR[Math.floor((t % YEAR) / SL)] + ' ' + (((t % YEAR) % SL) + 1); }
  function flushMsgs() {
    var list = $('notes'), fresh = g.msgs.filter(function (m) { return m.id > shownMsg; });
    fresh.forEach(function (m) {
      var li = document.createElement('li'); li.className = m.type;
      var tm = document.createElement('time'); tm.textContent = stamp(m.t);
      var tx = document.createElement('span'); tx.textContent = m.text;
      li.appendChild(tm); li.appendChild(tx); list.insertBefore(li, list.firstChild); shownMsg = m.id;
    });
    while (list.children.length > 40) list.removeChild(list.lastChild);
  }
  function updateClock() {
    var tt = (g.over && !g.endless) ? g.t - 1 : g.t, s = S.seasonOf(tt);
    var si = Math.floor((tt % YEAR) / SL), yr = Math.min(Math.floor(tt / YEAR) + 1, S.YEARS), turn = Math.floor(tt / SL) + 1;
    $('yearLabel').textContent = g.endless ? 'Year ' + (Math.floor(tt / YEAR) + 1) + ' · Turn ' + turn : 'Year ' + yr + ' of ' + S.YEARS + ' · Turn ' + turn + ' of ' + (S.YEARS * 4);
    var sl = $('seasonLabel'); sl.textContent = s.name; sl.dataset.s = s.id;
    $('yearMarker').style.left = (g.over && !g.endless ? 100 : (g.t % YEAR) / YEAR * 100) + '%';
    var segs = $('yearBar').querySelectorAll('span'); for (var k = 0; k < 4; k++) segs[k].className = k === si ? 'on' : '';
  }
  function delta(a, b) { var d = b - a; return (d >= 0 ? '+' : '') + fmt(d); }
  function renderReport(r) {
    var a = r.a, b = r.b, box = $('report'); box.innerHTML = '';
    var h = document.createElement('p'); h.className = 'rep-title'; h.textContent = r.s.name + ', year ' + r.year; box.appendChild(h);
    var ul = document.createElement('ul'); ul.className = 'rows rep';
    function row(k, from, to, d, cls) {
      var li = document.createElement('li');
      li.innerHTML = '<span class="k"></span><span class="lead"></span><span class="v"></span><span class="d ' + (cls || '') + '"></span>';
      li.children[0].textContent = k; li.children[2].textContent = from + ' → ' + to; li.children[3].textContent = d;
      li.children[3].className = 'd ' + (cls || ''); ul.appendChild(li);
    }
    row('Biomass', fmt(a.B), fmt(b.B), delta(a.B, b.B), b.B - a.B >= 0 ? 'pos' : 'neg');
    row('Your cells', a.cells, b.cells, delta(a.cells, b.cells), b.cells - a.cells >= 0 ? 'pos' : 'neg');
    if (b.sp - a.sp > 0.5) row('Spores', '', '+' + Math.round(b.sp - a.sp) + 'M', '', 'pos');
    row(g.p[2].name, a.rc[0], b.rc[0], delta(a.rc[0], b.rc[0]), '');
    row(g.p[3].name, a.rc[1], b.rc[1], delta(a.rc[1], b.rc[1]), '');
    box.appendChild(ul);
  }
  function updateUI() {
    var p = g.p[1], s = season();
    updateClock();
    var pips = $('pips');
    if (pips.children.length !== CFG.ap) { pips.innerHTML = ''; for (var q = 0; q < CFG.ap; q++) { var sp = document.createElement('span'); sp.className = 'pip'; pips.appendChild(sp); } }
    for (var k = 0; k < CFG.ap; k++) pips.children[k].className = 'pip' + (k < ap && phase === 'plan' ? ' on' : '');
    var eb = $('endBtn');
    if (phase === 'plan') { eb.innerHTML = 'End ' + s.name.toLowerCase() + ' <kbd>E</kbd>'; eb.disabled = false; eb.classList.toggle('pulse', ap === 0); }
    else if (phase === 'resolve') { eb.textContent = 'Skip ▸'; eb.disabled = false; eb.classList.remove('pulse'); }
    else { eb.textContent = 'Season over'; eb.disabled = true; }
    $('undoBtn').disabled = !(phase === 'plan' && undo.length);

    $('rB').textContent = fmt(p.B); $('rN').textContent = fmt(p.N); $('rC').textContent = p.cells;
    var wi = S.webInfo(g, 1);
    $('rW').textContent = wi.count + ' / ' + S.aliveTrees(g);
    $('webNote').textContent = wi.count > 1 ? '+' + Math.round(wi.bonus * 100) + '% from the web' + (wi.mother ? ' · mother tree shares winter sugar' : ' · find the mother tree') : wi.mother ? 'Mother tree linked. Link a second tree to weave a web.' : 'Link two or more trees to weave a web.';
    var mine = g.fruits.filter(function (f) { return f.o === 1; }).length; $('rF').textContent = mine + ' / ' + CFG.maxFruit;
    $('fruitBtn').classList.toggle('locked', s.id !== 'autumn');
    if (fc) {
      $('fB').textContent = '≈ ' + fmt(fc.B) + ' (' + delta(p.B, fc.B) + ')';
      $('fC').textContent = '≈ ' + Math.round(fc.cells) + ' (' + delta(p.cells, fc.cells) + ')';
      $('fS').textContent = fc.spores > 0.5 ? '+' + Math.round(fc.spores) + 'M' : s.id === 'autumn' ? '+0M · plant mushrooms' : 'autumn only';
    } else { $('fB').textContent = '…'; $('fC').textContent = '…'; $('fS').textContent = '…'; }

    var segsT = $('turf').children;
    for (var o = 1; o <= 3; o++) segsT[o - 1].style.width = (g.p[o].cells / walkable * 100) + '%';
    var best = S.results(g)[0].id, ul = $('score'); ul.innerHTML = '';
    [1, 2, 3].forEach(function (o2) {
      var q2 = g.p[o2], li = document.createElement('li');
      var dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = CAP[o2];
      var nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = o2 === 1 ? 'You' : q2.name;
      if (o2 > 1) { var it = document.createElement('i'); it.textContent = q2.latin; nm.appendChild(it); }
      var sp2 = document.createElement('span'); sp2.className = 'sp'; sp2.textContent = Math.round(q2.spores) + 'M spores' + (best === o2 && q2.spores > 0 ? ' ★' : '');
      var sub = document.createElement('span'); sub.className = 'sub'; sub.textContent = q2.cells + ' cells · ' + g.fruits.filter(function (f) { return f.o === o2; }).length + ' mushrooms';
      li.appendChild(dot); li.appendChild(nm); li.appendChild(sp2); li.appendChild(sub); ul.appendChild(li);
    });
  }

  function showEnd() {
    var r = S.results(g), me = r.map(function (x) { return x.id; }).indexOf(1), mine = g.p[1].spores;
    var title = mine < 60 ? 'Lone spore' : mine < 150 ? 'Damp patch' : mine < 300 ? 'Fairy ring' : 'Forest-wide web';
    $('overRank').textContent = 'You finished ' + ['first', 'second', 'third'][me] + '. ' + title + '.';
    var top = Math.max(1, r[0].spores), ul = $('overRes'); ul.innerHTML = '';
    r.forEach(function (x) {
      var li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span'), bar = document.createElement('span'), fill = document.createElement('span');
      a.textContent = x.id === 1 ? 'You' : x.name; b.textContent = Math.round(x.spores) + 'M spores · ' + x.cells + ' cells';
      bar.className = 'bar'; fill.style.width = (x.spores / top * 100) + '%'; fill.style.background = CAP[x.id]; bar.appendChild(fill);
      li.appendChild(a); li.appendChild(b); li.appendChild(bar); ul.appendChild(li);
    });
    $('over').hidden = false;
  }
  function toast(text) {
    var t = $('toast'); t.textContent = text; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2300);
  }
  function setTool(t) {
    tool = t; computePreview();
    document.querySelectorAll('.tool').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.tool === t)); });
  }
  function inspect(i) {
    var el = $('inspect');
    if (i < 0) { el.innerHTML = '<span>Hover the soil to inspect a cell.</span>'; return; }
    var o = g.owner[i], t = g.terrain[i], parts = ['<span>cell <b>' + (i % W) + ',' + ((i / W) | 0) + '</b></span>', '<span><b>' + TERRAIN[t] + '</b></span>'];
    if (t === T.LOG) parts.push('<span>wood <b>' + g.wood[i].toFixed(0) + '/' + CFG.woodPerTile + '</b></span>');
    if (t !== T.ROCK && t !== T.TRUNK) parts.push('<span>nutrients <b>' + g.nut[i].toFixed(1) + '</b></span>');
    if (o) parts.push('<span><b>' + (o === 1 ? 'You' : g.p[o].name) + '</b>, ' + ['thread', 'cord', 'thick cord'][g.thick[i] - 1] + (g.conn[i] ? '' : ', cut off') + '</span>');
    el.innerHTML = parts.join('');
  }


  /* ---------- info mode ---------- */
  var TOOL_INFO = {
    grow: ['Grow', 'Sends a branch along the shortest free route toward the cell you click, as far as this season allows. Each new cell costs 2 biomass (3 on a root, 1.5 times that in winter). Hover soil first to preview the route and the cost.'],
    thicken: ['Thicken', 'Upgrades your connected cells in a 5×5 area, nearest first, for 1 biomass each: thread, then cord, then thick cord. Thicker cells harvest 1.5× or 2× as much but cost the same factor in upkeep, and they win more fights. Best on nutrient patches, logs, roots and borders.'],
    fruit: ['Fruit', 'Autumn only. Plants a mushroom on a connected cell for 12 biomass and 2 nutrients. It grows for 3 days, then releases spores for 12 days. Spores are your score, and a bigger network behind it releases more.'],
    attack: ['Attack', 'Hits the rival cell you click and the rival cells touching it, if they are within two steps of your network. Costs 2 biomass per cell and each is a dice roll weighted by thickness. Captured cells become yours. Cores cannot be taken.']
  };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function logOf(i) { for (var k = 0; k < g.logs.length; k++) if (g.logs[k].tiles.indexOf(i) >= 0) return g.logs[k]; return null; }
  function describeCell(i) {
    var s = season(), o = g.owner[i], t = g.terrain[i], rows = [], texts = [], title, k;
    var dry = g.ev.drought > 0 ? 0.5 : 1;
    function sugarLine() { return 'Sugar rate now: ×' + s.sugar + ' (' + s.name.toLowerCase() + ')'; }
    var fr = null; for (k = 0; k < g.fruits.length; k++) if (g.fruits[k].i === i) fr = g.fruits[k];
    if (fr) {
      var cx = i % W, cy = (i / W) | 0, sup = 0;
      for (var yy = cy - 4; yy <= cy + 4; yy++) for (var xx = cx - 4; xx <= cx + 4; xx++) if (xx >= 0 && yy >= 0 && xx < W && yy < H && g.conn[yy * W + xx] === fr.o) sup++;
      var perDay = CFG.sporeBase * (1 + CFG.sporeSupport * Math.min(sup, CFG.supportCap));
      title = (fr.o === 1 ? 'Your mushroom' : g.p[fr.o].name + ' mushroom');
      texts.push('The fruiting body, the only part of a fungus you normally see. It grows for 3 days, then releases spores for 12 days. Beetles sometimes eat them, and if the cell is captured the mushroom is lost.');
      rows.push(['Network behind it', sup + ' cells (counts up to ' + CFG.supportCap + ')'], ['Spores per day', '≈ ' + perDay.toFixed(1) + 'M'], ['Age', fr.age + ' days']);
      return { title: title, texts: texts, rows: rows };
    }
    if (o && g.p[o].core === i) {
      title = o === 1 ? 'Your core' : g.p[o].name + ' core';
      texts.push(o === 1 ? 'Where your spore landed. It cannot be captured and gives about ' + CFG.coreIncome + ' free biomass a day. Every thread must stay linked to it, or it is cut off and dies back.' : 'The rival colony\'s origin. It cannot be captured.');
      return { title: title, texts: texts, rows: rows };
    }
    if (o === 1) {
      var th = g.thick[i], m = 1 + 0.5 * (th - 1);
      title = ['Thread', 'Cord', 'Thick cord'][th - 1] + ' (yours)';
      if (!g.conn[i]) { texts.push('Cut off from your core. It cannot harvest and will die back. Grow a branch to rejoin the network.'); rows.push(['Status', 'cut off']); return { title: title, texts: texts, rows: rows }; }
      var a = Math.min(g.nut[i], CFG.absorb * m * s.absorb * dry), bGain = CFG.humus * m * s.absorb * dry + a * CFG.organic, logB = 0;
      if (t === T.LOG && g.wood[i] > 0) logB = Math.min(g.wood[i], CFG.decomp * m * s.decomp) * CFG.woodYield;
      var up = CFG.upkeep * m * s.upkeep * (1 + g.p[1].cells / CFG.sizeDrag);
      texts.push('Part of your connected network. Thickness multiplies what it harvests and what it costs, and it decides who wins fights.');
      if (t === T.ROOT) texts.push('On a tree root: it also feeds the tree trade. Hover the root for how that works.');
      rows.push(['Nutrients per day', '+' + a.toFixed(2)], ['Biomass per day', '+' + (bGain + logB).toFixed(2)], ['Upkeep per day', '-' + up.toFixed(2)], ['Strength', th + ' of 3']);
      return { title: title, texts: texts, rows: rows };
    }
    if (o > 1) {
      title = g.p[o].name + ' (' + ['thread', 'cord', 'thick cord'][g.thick[i] - 1] + ')';
      texts.push(g.p[o].blurb);
      texts.push('Attack hits this cell and its neighbours within two steps of your network. Your odds per cell are (your thickness + 0.5) over (your thickness + 0.5 + theirs).');
      rows.push(['Strength', g.thick[i] + ' of 3'], ['Linked to its core', g.conn[i] ? 'yes' : 'no, dying']);
      return { title: title, texts: texts, rows: rows };
    }
    if (t === T.ROOT || t === T.TRUNK) {
      var tr = g.trees[g.treeId[i]], mine = 0, h2 = 0, tu = 0, wb = Math.round(CFG.webBonus * 100);
      tr.tiles.forEach(function (ti) { var ow = g.conn[ti]; if (ow === 1) mine++; else if (ow === 2) h2++; else if (ow === 3) tu++; });
      var total = mine + (g.p[2].parasite ? 0 : h2) + (g.p[3].parasite ? 0 : tu), wi = S.webInfo(g, 1), isRoot = t === T.ROOT;
      var KN = { mother: 'Mother tree', sapling: 'Sapling', adult: 'Tree' };
      title = KN[tr.kind] + (isRoot ? ' root' : tr.kind === 'adult' ? ' trunk' : '');
      if (isRoot) {
        texts.push('Reach a root and your network joins that tree\'s trade. Each day the tree takes nutrients from you, up to a limit shared with rivals by how many roots each holds, and pays 3 biomass per nutrient. Growing onto a root costs 3 biomass. Only nutrients above 14 are traded.');
      } else {
        texts.push('The tree itself. Fungi cannot grow through the trunk. It makes sugar from sunlight and pays it out through its roots, most in summer and almost none in winter.');
      }
      if (tr.kind === 'mother') texts.push('Mother tree: old, large and linked to many neighbours. It pays ' + CFG.motherMul + '× the usual trade. If your network reaches it, it shares stored sugar through winter (your trade rate never drops below ×' + CFG.motherWinter + ') and nurses linked saplings so they pay double.');
      else if (tr.kind === 'sapling') texts.push('Sapling: young and shaded, so it pays only ' + CFG.saplingMul + '× the usual trade. Link it to the mother tree through your network and it is nursed, paying double.');
      else texts.push('Link this tree with others and every tree on your web pays ' + wb + '% more for each extra tree, up to +' + wb * 4 + '%.');
      if (isRoot) rows.push(['Sugar rate now', '×' + s.sugar + ' (' + s.name.toLowerCase() + ')'], ['Roots held', 'you ' + mine + ' · ' + g.p[2].name.split(' ')[0].toLowerCase() + ' ' + h2 + ' · ' + g.p[3].name.split(' ')[0].toLowerCase() + ' ' + tu], ['Daily limit', total ? ((CFG.treeCapBase + CFG.treeCapScale * Math.sqrt(total)) * (tr.kind === 'mother' ? CFG.motherMul : tr.kind === 'sapling' ? CFG.saplingMul : 1)).toFixed(1) + ' nutrients' : 'no one trading yet']);
      else rows.push(['Sugar by season', 'win ×0.15 · spr ×1 · sum ×1.3 · aut ×0.7'], ['Root tiles', tr.tiles.length]);
      if (tr.infect > 0) rows.push(['Tree health', Math.round(Math.max(0, 1 - tr.infect / CFG.treeLife) * 100) + '% (being drained)']);
      rows.push(['Your web', wi.count + ' of ' + S.aliveTrees(g) + ' trees' + (wi.mother ? ' · mother linked' : '')]);
      return { title: title, texts: texts, rows: rows };
    }
    if (t === T.LOG) {
      var lg = logOf(i), left = 0; lg.tiles.forEach(function (ti) { left += g.wood[ti]; });
      title = 'Dead wood';
      texts.push('Food that cannot run away. Hyphae on a log digest it each day, 0.35 wood per cell (more when thick), and gain 1.2 biomass for every wood. When it is gone, it is gone. Growing onto it costs 2 biomass.');
      rows.push(['Wood in this cell', g.wood[i].toFixed(0) + ' / ' + CFG.woodPerTile], ['Whole log', Math.round(left) + ' / ' + (lg.tiles.length * CFG.woodPerTile)], ['Digest rate', 'up to ' + (CFG.decomp * s.decomp).toFixed(2) + ' wood per cell per day']);
      return { title: title, texts: texts, rows: rows };
    }
    if (t === T.ROCK) return { title: 'Rock', texts: ['Too hard to grow through. Branches route around it.'], rows: rows };
    if (g.nut[i] >= 0.6) {
      title = 'Nutrient-rich soil';
      texts.push('The teal specks are minerals such as nitrogen and phosphorus. Your hyphae in this cell soak them up every day, about 0.12 a cell. A drained cell refills slowly, faster in spring and after rain.');
      texts.push('Nutrients go into your pool. Trees buy them for sugar, and mushrooms need a few.');
      rows.push(['In this cell', g.nut[i].toFixed(1) + ' of ' + g.nutCap[i].toFixed(1)]);
      return { title: title, texts: texts, rows: rows };
    }
    title = 'Bare soil';
    texts.push('Little to eat here, but it is the way between places. Growing into a cell costs 2 biomass, 1.5 times that in winter.');
    rows.push(['Nutrients', g.nut[i].toFixed(1)]);
    return { title: title, texts: texts, rows: rows };
  }
  function renderInfo() {
    var box = $('info');
    if (!infoMode) { box.hidden = true; return; }
    var d;
    if (toolInfo) d = { title: TOOL_INFO[toolInfo][0], texts: [TOOL_INFO[toolInfo][1], 'Each use costs one action.'], rows: [] };
    else if (hover >= 0) d = describeCell(hover);
    else d = { title: 'Info mode', texts: ['Hover anything on the map, or a tool below, to see what it is and how it works.'], rows: [] };
    box.innerHTML = '';
    box.appendChild(el('h3', '', d.title));
    d.texts.forEach(function (tx, n) { box.appendChild(el('p', n ? 'dim' : '', tx)); });
    if (d.rows.length) {
      var dl = el('dl'); d.rows.forEach(function (r) { var dt = el('dt', '', r[0]), dd = el('dd', '', String(r[1])); if (/^\+/.test(dd.textContent)) dd.className = 'pos'; if (/^-/.test(dd.textContent)) dd.className = 'neg'; dl.appendChild(dt); dl.appendChild(dd); });
      box.appendChild(dl);
    }
    box.hidden = false;
  }
  function setInfo(on) {
    infoMode = on; $('infoBtn').setAttribute('aria-pressed', String(on)); renderInfo();
    try { localStorage.setItem('hyphae-info', on ? '1' : '0'); } catch (e) { }
  }

  /* ---------- input ---------- */
  function cellAt(e) {
    var r = canvas.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * W), y = Math.floor((e.clientY - r.top) / r.height * H);
    return (x < 0 || y < 0 || x >= W || y >= H) ? -1 : y * W + x;
  }
  function track(e) { var r = canvas.getBoundingClientRect(); ptr.x = e.clientX - r.left; ptr.y = e.clientY - r.top; }
  canvas.addEventListener('pointermove', function (e) {
    track(e); var i = cellAt(e);
    if (i !== hover) { hover = i; inspect(i); computePreview(); renderInfo(); } else if (!$('tip').hidden) placeTip();
  });
  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault(); track(e); var i = cellAt(e);
    if (e.pointerType === 'touch' && i !== hover) { hover = i; inspect(i); computePreview(); renderInfo(); return; }
    hover = i; doAction(i); renderInfo();
  });
  canvas.addEventListener('pointerleave', function (e) { if (e.pointerType === 'touch') return; hover = -1; inspect(-1); computePreview(); renderInfo(); });

  document.querySelectorAll('.tool').forEach(function (b) {
    b.addEventListener('click', function () { setTool(b.dataset.tool); });
    b.addEventListener('mouseenter', function () { toolInfo = b.dataset.tool; renderInfo(); });
    b.addEventListener('mouseleave', function () { toolInfo = ''; renderInfo(); });
    b.addEventListener('focus', function () { toolInfo = b.dataset.tool; renderInfo(); });
    b.addEventListener('blur', function () { toolInfo = ''; renderInfo(); });
  });
  $('infoBtn').addEventListener('click', function () { setInfo(!infoMode); });
  $('endBtn').addEventListener('click', endSeason);
  $('undoBtn').addEventListener('click', undoAction);
  $('again').addEventListener('click', newGame);
  $('keep').addEventListener('click', function () { g.over = false; g.endless = true; $('over').hidden = true; beginTurn(); });
  window.addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key.toLowerCase();
    if (helpOpen()) { if (k === 'escape') closeHelp(); else if (k === 'tab') { e.preventDefault(); $('helpClose').focus(); } return; }
    if (k === '?') { openHelp(); return; }
    if (k === 'g') setTool('grow'); else if (k === 't') setTool('thicken'); else if (k === 'f') setTool('fruit'); else if (k === 'a') setTool('attack');
    else if (k === 'i') setInfo(!infoMode); else if (k === 'z') undoAction(); else if (k === 'e') endSeason();
  });

  /* ---------- how-to-play dialog ---------- */
  function helpOpen() { return !$('help').hidden; }
  function openHelp() { $('help').hidden = false; $('helpClose').focus(); }
  function closeHelp() { $('help').hidden = true; $('helpBtn').focus(); }
  $('helpBtn').addEventListener('click', openHelp);
  $('helpClose').addEventListener('click', closeHelp);
  $('help').addEventListener('click', function (e) { if (e.target === $('help')) closeHelp(); });

  /* ---------- boot ---------- */
  try { if (localStorage.getItem('hyphae-info') === '1') setInfo(true); } catch (e) { }
  newGame(); resize();
  if (window.ResizeObserver) new ResizeObserver(function () { resize(); }).observe(canvas); else window.addEventListener('resize', resize);
  requestAnimationFrame(frame);
  // first visit: show how to play once
  try {
    if (localStorage.getItem('hyphae-help-seen') !== '1') { openHelp(); localStorage.setItem('hyphae-help-seen', '1'); }
  } catch (e) { openHelp(); }
})();
