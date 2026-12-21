/* Hyphae simulation core. Pure logic, no DOM, so it can be tested in Node. */
(function (root) {
  'use strict';

  var W = 60, H = 38, N = W * H;
  var SEASON_LEN = 30, YEAR = 120, YEARS = 5;
  var T = { SOIL: 0, ROCK: 1, TRUNK: 2, ROOT: 3, LOG: 4 };

  var SEASONS = [
    { id: 'winter', name: 'Winter', upkeep: 0.3, absorb: 0.3, regen: 0, sugar: 0.15, growth: 1, cost: 1.5, decomp: 0.4, reach: 4 },
    { id: 'spring', name: 'Spring', upkeep: 0.8, absorb: 1.2, regen: 2, sugar: 1.0, growth: 3, cost: 1, decomp: 1, reach: 9 },
    { id: 'summer', name: 'Summer', upkeep: 1.2, absorb: 1.0, regen: 0.5, sugar: 1.3, growth: 2, cost: 1, decomp: 1.2, reach: 7 },
    { id: 'autumn', name: 'Autumn', upkeep: 0.9, absorb: 1.0, regen: 1, sugar: 0.7, growth: 2, cost: 1, decomp: 1, reach: 6 }
  ];

  var CFG = {
    upkeep: 0.035, absorb: 0.12, decomp: 0.35, woodYield: 1.2, sugarRate: 3.0,
    treeCapBase: 0.5, treeCapScale: 0.5,
    cost: 2, costRoot: 3, thickenCost: 4, attackCost: 5, fruitB: 12, fruitN: 2,
    fruitGrow: 3, fruitLife: 12, sporeBase: 0.6, sporeSupport: 0.05, maxFruit: 8, supportCap: 30,
    regen: 0.004, ap: 6, thickenPer: 1, attackPer: 2, startB: 40, woodPerTile: 26, humus: 0.02, organic: 0.6, coreIncome: 1.2, tradeReserve: 14, sizeDrag: 300, webBonus: 0.25, treeLife: 650, parasiteDrain: 0.8, deathPulse: 50, motherWinter: 0.5, motherMul: 2, saplingMul: 0.5, motherSelf: 0.7, motherShelter: 0.6
  };

  /* difficulty: hard is the original tuning. growth/attack scale the rival AI, graze is the daily springtail chance in summer and autumn, drain scales honey fungus, dry is the peak dryness of the summer, spore scales rival spore output, startB is the player's starting biomass */
  var DIFFICULTY = {
    easy:   { id: 'easy',   name: 'Easy',   growth: 0.6, attack: 0.6, graze: 0.008, grazeMax: 2, drain: 0.5, dry: 0.45, startB: 60, spore: 0.55 },
    medium: { id: 'medium', name: 'Medium', growth: 0.8, attack: 0.8, graze: 0.015, grazeMax: 3, drain: 0.7, dry: 0.7, startB: 50, spore: 0.8 },
    hard:   { id: 'hard',   name: 'Hard',   growth: 1,   attack: 1,   graze: 0.025, grazeMax: 4, drain: 1,   dry: 1, startB: 40, spore: 1 }
  };

  /* daily puzzle: the difficulty ramps through the week, Monday (0) = easy to Sunday (6) = hard, passing through medium on Thursday */
  function dailyDifficulty(dow) {
    var t = Math.max(0, Math.min(6, dow)) / 6, a = t <= 0.5 ? DIFFICULTY.easy : DIFFICULTY.medium, b = t <= 0.5 ? DIFFICULTY.medium : DIFFICULTY.hard, u = t <= 0.5 ? t * 2 : (t - 0.5) * 2, d = { id: 'daily' };
    ['growth', 'attack', 'graze', 'drain', 'dry', 'spore'].forEach(function (k) { d[k] = a[k] + (b[k] - a[k]) * u; });
    d.grazeMax = Math.round(a.grazeMax + (b.grazeMax - a.grazeMax) * u); d.startB = Math.round(a.startB + (b.startB - a.startB) * u);
    d.name = t < 0.25 ? 'Easy' : t < 0.75 ? 'Medium' : 'Hard';
    return d;
  }
  /* FNV-1a of the date string, so everyone gets the same map on the same day */
  function dailySeed(key) {
    var h = 2166136261, str = 'hyphae-daily-' + key;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) % 2147483647;
  }

  var NB8 = [];
  (function () {
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var a = [];
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        var nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        a.push(ny * W + nx);
      }
      NB8.push(Int16Array.from(a));
    }
  })();

  function idx(x, y) { return y * W + x; }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function passable(g, i) { var t = g.terrain[i]; return t !== T.ROCK && t !== T.TRUNK; }
  function seasonOf(t) { return SEASONS[Math.floor((t % YEAR) / SEASON_LEN)]; }

  function msg(g, text, type) {
    g.msgs.push({ id: ++g.msgId, t: g.t, text: text, type: type || 'info' });
    if (g.msgs.length > 80) g.msgs.shift();
  }
  function fact(g, key, text) {
    if (g.flags[key]) return;
    g.flags[key] = 1;
    msg(g, text, 'fact');
  }
  function fail(text) { return { ok: false, msg: text }; }
  var OK = { ok: true };

  /* ---------- map generation ---------- */
  function markBox(occ, x0, y0, x1, y1) {
    for (var y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++)
      for (var x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) occ[y * W + x] = 1;
  }
  function boxFree(occ, x0, y0, x1, y1) {
    if (x0 < 1 || y0 < 1 || x1 > W - 2 || y1 > H - 2) return false;
    for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) if (occ[y * W + x]) return false;
    return true;
  }

  function genMap(g) {
    var rng = g.rng, occ = new Uint8Array(N), i, k;
    for (i = 0; i < N; i++) g.nutCap[i] = rng() * 0.8;
    for (k = 0; k < 10; k++) {
      var pcx = rng() * W, pcy = rng() * H, r = 2.5 + rng() * 2.5, peak = 3 + rng() * 5;
      for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
        var dx = x - pcx, dy = y - pcy, d2 = dx * dx + dy * dy;
        if (d2 < r * r * 3) g.nutCap[y * W + x] += peak * Math.exp(-d2 / (2 * Math.pow(r * 0.55, 2)));
      }
    }
    var cores = [g.p[1].core, g.p[2].core, g.p[3].core];
    cores.forEach(function (c) { var cx = c % W, cy = (c / W) | 0; markBox(occ, cx - 5, cy - 5, cx + 5, cy + 5); });

    // trees
    var trees = g.trees, px = g.p[1].core % W, py = (g.p[1].core / W) | 0;
    for (k = 0; k < 7; k++) {
      for (var a = 0; a < 800; a++) {
        var cx, cy;
        if (k === 0) { cx = px + 12 + Math.floor(rng() * 4); cy = py - 6 + Math.floor(rng() * 12); }
        else { cx = 6 + Math.floor(rng() * (W - 14)); cy = 5 + Math.floor(rng() * (H - 12)); }
        if (!boxFree(occ, cx - 5, cy - 5, cx + 6, cy + 6)) continue;
        var tooClose = false;
        for (var q = 0; q < trees.length; q++) if (Math.abs(trees[q].cx - cx) < 11 && Math.abs(trees[q].cy - cy) < 11) tooClose = true;
        if (tooClose) continue;
        var tid = trees.length, kind = tid === 3 ? 'mother' : (tid === 1 || tid === 5) ? 'sapling' : 'adult';
        var tree = { id: tid, cx: cx, cy: cy, tiles: [], segs: [], kind: kind, infect: 0, dead: false };
        if (kind === 'mother') g.motherId = tid;
        for (var ty = 0; ty < 2; ty++) for (var tx = 0; tx < 2; tx++) {
          var ti = idx(cx + tx, cy + ty); g.terrain[ti] = T.TRUNK; g.treeId[ti] = tid;
        }
        for (var arm = 0; arm < (kind === 'mother' ? 10 : kind === 'sapling' ? 4 : 7); arm++) {
          var ang = rng() * Math.PI * 2, len = (kind === 'mother' ? 4 : kind === 'sapling' ? 2 : 3) + Math.floor(rng() * 4);
          var ppx = cx + 1 + Math.cos(ang) * 1.4, ppy = cy + 1 + Math.sin(ang) * 1.4;
          var prevx = cx + 1, prevy = cy + 1;
          for (var st = 0; st < len; st++) {
            var fx = Math.floor(ppx), fy = Math.floor(ppy);
            if (fx < 0 || fy < 0 || fx >= W || fy >= H) break;
            var fi = idx(fx, fy);
            if (g.terrain[fi] === T.SOIL) { g.terrain[fi] = T.ROOT; g.treeId[fi] = tid; tree.tiles.push(fi); }
            else if (g.terrain[fi] !== T.ROOT || g.treeId[fi] !== tid) break;
            tree.segs.push([prevx, prevy, ppx, ppy]);
            prevx = ppx; prevy = ppy;
            ang += (rng() - 0.5) * 0.9;
            ppx += Math.cos(ang); ppy += Math.sin(ang);
          }
        }
        markBox(occ, cx - 5, cy - 5, cx + 6, cy + 6);
        trees.push(tree);
        break;
      }
    }

    // logs
    for (k = 0; k < 6; k++) {
      for (var b = 0; b < 800; b++) {
        var horiz = rng() < 0.6, L = 5 + Math.floor(rng() * 4), Wd = 2;
        var lw = horiz ? L : Wd, lh = horiz ? Wd : L;
        var lx = 3 + Math.floor(rng() * (W - lw - 6)), ly = 3 + Math.floor(rng() * (H - lh - 6));
        if (!boxFree(occ, lx - 1, ly - 1, lx + lw, ly + lh)) continue;
        var log = { x: lx, y: ly, w: lw, h: lh, horiz: horiz, tiles: [] };
        for (var yy = ly; yy < ly + lh; yy++) for (var xx = lx; xx < lx + lw; xx++) {
          var li = idx(xx, yy); g.terrain[li] = T.LOG; g.wood[li] = CFG.woodPerTile; log.tiles.push(li);
        }
        markBox(occ, lx - 1, ly - 1, lx + lw, ly + lh);
        g.logs.push(log);
        break;
      }
    }

    // rocks
    for (k = 0; k < 16; k++) {
      var rcx = 3 + Math.floor(rng() * (W - 6)), rcy = 3 + Math.floor(rng() * (H - 6)), rr = 0.9 + rng() * 1.3;
      var nearCore = cores.some(function (c) { return Math.abs((c % W) - rcx) < 4 && Math.abs(((c / W) | 0) - rcy) < 4; });
      if (nearCore) continue;
      for (var ry = rcy - 2; ry <= rcy + 2; ry++) for (var rx = rcx - 2; rx <= rcx + 2; rx++) {
        if (rx < 0 || ry < 0 || rx >= W || ry >= H) continue;
        var ri = idx(rx, ry);
        if ((rx - rcx) * (rx - rcx) + (ry - rcy) * (ry - rcy) <= rr * rr && g.terrain[ri] === T.SOIL) { g.terrain[ri] = T.ROCK; }
      }
    }

    for (i = 0; i < N; i++) {
      if (g.nutCap[i] > 10) g.nutCap[i] = 10;
      if (g.terrain[i] === T.ROCK || g.terrain[i] === T.TRUNK) g.nutCap[i] = 0;
      g.nut[i] = g.nutCap[i];
    }
  }

  function buildField(g, o) {
    var d = new Int16Array(N).fill(-1), q = [], i, h, k, pf = g.p[o].pref;
    var alive = g.trees.filter(function (t) { return !t.dead; });
    var mother = g.motherId >= 0 && !g.trees[g.motherId].dead;
    if (pf === 'ring') { g.field[o] = d; return; }
    if (pf === 'mother' && mother) g.trees[g.motherId].tiles.forEach(function (ti) { d[ti] = 0; q.push(ti); });
    else if (pf === 'log') { for (i = 0; i < N; i++) if (g.terrain[i] === T.LOG && g.wood[i] > 0) { d[i] = 0; q.push(i); } }
    else alive.forEach(function (t) { t.tiles.forEach(function (ti) { d[ti] = 0; q.push(ti); }); });
    for (h = 0; h < q.length; h++) {
      i = q[h];
      for (k = 0; k < NB8[i].length; k++) { var j = NB8[i][k]; if (d[j] < 0 && passable(g, j)) { d[j] = d[i] + 1; q.push(j); } }
    }
    g.field[o] = d;
  }

  var SPECIES = {
    turkey: { id: 'turkey', name: 'Turkey tail', latin: 'Trametes versicolor', col: [95, 176, 196], cap: '#5fb0c4', eff: 0.9, decompEff: 1.3, rate: 0.7, aggr: 0.3, wNut: 1.0, wLog: 3.0, wRoot: 0.8, sporeMul: 1.0, pref: 'log',
      blurb: 'Turkey tail specialises in dead wood and attacks less.' },
    honey: { id: 'honey', name: 'Honey fungus', latin: 'Armillaria mellea', col: [232, 154, 60], cap: '#e69a3c', eff: 0.9, decompEff: 1.1, rate: 0.8, aggr: 1.0, wNut: 1.0, wLog: 1.2, wRoot: 3.0, sporeMul: 1.3, pref: 'root', parasite: true,
      blurb: 'Honey fungus is a parasite. It drains living trees instead of trading, and kills them if it holds enough of their roots.' },
    agaric: { id: 'agaric', name: 'Fly agaric', latin: 'Amanita muscaria', col: [222, 70, 96], cap: '#de4660', eff: 1.0, decompEff: 0.15, rate: 0.65, aggr: 0.15, wNut: 1.3, wLog: 0.0, wRoot: 3.2, sporeMul: 1.0, pref: 'mother', mycoMul: 1.05, fruitExtra: 1,
      blurb: 'Fly agaric is a tree partner. It trades well, races for the mother tree, barely digests wood and fights weakly.' },
    fairy: { id: 'fairy', name: 'Fairy ring champignon', latin: 'Marasmius oreades', col: [176, 132, 224], cap: '#b084e0', eff: 1.5, decompEff: 0.4, rate: 0.62, aggr: 0.3, wNut: 0.8, wLog: 0.2, wRoot: 0.3, sporeMul: 0.55, pref: 'ring', ring: true, fruitExtra: 3,
      blurb: 'Fairy ring champignon grows in an expanding ring. It strips the soil inside it bare and fruits along the edge.' }
  };
  /* the rival species a normal game draws from; a daily puzzle always uses this pool so its seed stays stable */
  var DEFAULT_POOL = ['turkey', 'honey', 'agaric'];

  function claim(g, o, i) {
    g.owner[i] = o; g.thick[i] = 1;
  }

  function createGame(seed, opts) {
    var g = {
      seed: seed, rng: mulberry32(seed), t: 0, over: false, endless: false,
      years: Math.max(1, Math.min(20, Math.floor((opts && opts.years) || YEARS))),
      terrain: new Uint8Array(N), treeId: new Int8Array(N).fill(-1),
      nut: new Float32Array(N), nutCap: new Float32Array(N), wood: new Float32Array(N),
      owner: new Uint8Array(N), thick: new Uint8Array(N), conn: new Uint8Array(N),
      trees: [], motherId: -1, logs: [], fruits: [], targets: [], msgs: [], msgId: 0, flags: {},
      ev: { rain: 0, dry: 0, stress: 0, warned: -1 }, lastStarve: -99,
      stamp: new Int32Array(N), stampN: 0, queue: new Int32Array(N), parent: new Int32Array(N),
      p: [null], diff: (opts && opts.diffObj) || DIFFICULTY[(opts && opts.difficulty) || 'medium'] || DIFFICULTY.medium
    };
    function mk(id, name, latin, core, o) {
      var p = {
        id: id, name: name, latin: latin, core: core, B: CFG.startB, N: 0, spores: 0,
        eff: 1, decompEff: 1, sporeMul: 1, rate: 1, aggr: 0, wNut: 1, wLog: 1, wRoot: 1,
        income: 0, cells: 0, linked: 0, tilesBy: null, bodies: 0
      };
      for (var k in o) p[k] = o[k];
      return p;
    }
    var pool = ((opts && opts.pool) || []).filter(function (id, n, a) { return SPECIES[id] && a.indexOf(id) === n; });
    if (pool.length < 2) pool = DEFAULT_POOL.slice();
    var pick = (opts && opts.species) ? opts.species.slice() : [];
    if (!pick.length) { for (var sh = pool.length - 1; sh > 0; sh--) { var sj = Math.floor(g.rng() * (sh + 1)), tmp = pool[sh]; pool[sh] = pool[sj]; pool[sj] = tmp; } pick = pool.slice(0, 2); }
    function mkRival(id, sp, core) { var d = SPECIES[sp], o = {}; for (var kk in d) o[kk] = d[kk]; o.species = sp; return mk(id, d.name, d.latin, core, o); }
    g.p.push(mk(1, 'You', 'Your colony', idx(7, 19), { col: [250, 240, 205], cap: '#f6ecd0' }));
    g.p[1].B = g.diff.startB;
    /* a fairy ring starts well inside the map so its circle isn't clipped by the edge */
    function rivalCore(sp, corner) { return sp === 'fairy' ? idx(W - 20, Math.floor(H / 2)) : corner; }
    g.p.push(mkRival(2, pick[0], rivalCore(pick[0], idx(W - 8, 7))));
    g.p.push(mkRival(3, pick[1], rivalCore(pick[1], idx(W - 9, H - 8))));
    genMap(g);
    for (var o = 1; o <= 3; o++) {
      var c = g.p[o].core; claim(g, o, c);
      NB8[c].forEach(function (j) { if (passable(g, j)) claim(g, o, j); });
      g.thick[c] = 2;
    }
    g.field = [null, new Int16Array(N).fill(-1), null, null];
    buildField(g, 2); buildField(g, 3);
    computeConn(g);
    msg(g, 'A spore lands in damp soil and sends out its first threads. Reach the trees, the logs and the nutrient-rich ground.', 'info');
    return g;
  }

  /* ---------- connectivity ---------- */
  function computeConn(g) {
    g.conn.fill(0);
    var q = g.queue, owner = g.owner, conn = g.conn, o, i, k;
    for (o = 1; o <= 3; o++) {
      var p = g.p[o], h = 0, tl = 0, c = p.core;
      conn[c] = o; q[tl++] = c;
      while (h < tl) {
        i = q[h++]; var nb = NB8[i];
        for (k = 0; k < nb.length; k++) { var j = nb[k]; if (owner[j] === o && conn[j] === 0) { conn[j] = o; q[tl++] = j; } }
      }
      p.linked = tl; p.cells = 0;
    }
    for (i = 0; i < N; i++) if (owner[i]) g.p[owner[i]].cells++;
  }

  /* ---------- pathing ---------- */
  function nextStep(g, tgt) {
    var q = g.queue, st = ++g.stampN, h = 0, tl = 0;
    q[tl++] = tgt; g.stamp[tgt] = st;
    while (h < tl) {
      var c = q[h++], nb = NB8[c];
      for (var k = 0; k < nb.length; k++) if (g.conn[nb[k]] === 1) return c;
      for (k = 0; k < nb.length; k++) {
        var n = nb[k];
        if (g.stamp[n] !== st && g.owner[n] === 0 && passable(g, n)) { g.stamp[n] = st; q[tl++] = n; }
      }
    }
    return -1;
  }
  function expandCost(g, i, s) {
    return (g.terrain[i] === T.ROOT ? CFG.costRoot : CFG.cost) * s.cost;
  }
  function removeFruitAt(g, i) {
    for (var k = g.fruits.length - 1; k >= 0; k--) if (g.fruits[k].i === i) g.fruits.splice(k, 1);
  }

  /* ---------- player actions (turn-based) ---------- */
  function branchPlan(g, tgt, commit) {
    var p = g.p[1], s = seasonOf(g.t), cells = [], cost = 0, bal = p.B, blocked = '', reached = false;
    while (cells.length < s.reach) {
      var stp = nextStep(g, tgt);
      if (stp < 0) { blocked = 'route'; break; }
      var c = expandCost(g, stp, s);
      if (bal < c) { blocked = 'biomass'; break; }
      bal -= c; cost += c; cells.push(stp);
      g.owner[stp] = 1; g.conn[stp] = 1; g.thick[stp] = 1;
      if (stp === tgt) { reached = true; break; }
    }
    if (!commit) cells.forEach(function (i) { g.owner[i] = 0; g.conn[i] = 0; g.thick[i] = 0; });
    else {
      p.B = bal;
      cells.forEach(function (i) { if (g.terrain[i] === T.ROOT) fact(g, 'root', 'You have reached a tree root. Mycorrhizal fungi trade nutrients for sugar. Feed the tree nutrients from the soil and it pays you back.'); });
    }
    return { cells: cells, cost: cost, reached: reached, blocked: blocked };
  }
  function growBranch(g, i, commit) {
    if (g.over) return fail('The game is over.');
    if (!passable(g, i)) return fail('Too hard to grow through.');
    var ow = g.owner[i];
    if (ow === 1) return fail('Already your hyphae.');
    if (ow > 1) return fail('Occupied by ' + g.p[ow].name + '. Use Attack.');
    var plan = branchPlan(g, i, !!commit);
    if (!plan.cells.length) return fail(plan.blocked === 'biomass' ? 'Not enough biomass.' : 'No route from your network.');
    plan.ok = true; return plan;
  }
  function thickenPlan(g, i, commit) {
    var p = g.p[1];
    if (g.owner[i] !== 1) return fail('Pick one of your own hyphae.');
    if (!g.conn[i]) return fail('Cut off from the colony.');
    var x = i % W, y = (i / W) | 0, list = [], dx, dy;
    for (dy = -2; dy <= 2; dy++) for (dx = -2; dx <= 2; dx++) {
      var nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      var j = ny * W + nx;
      if (g.owner[j] === 1 && g.conn[j] && g.thick[j] < 3) list.push({ j: j, d: Math.max(Math.abs(dx), Math.abs(dy)) });
    }
    if (!list.length) return fail('Already full cords here.');
    list.sort(function (a, b) { return a.d - b.d; });
    var n = Math.min(list.length, Math.floor(p.B / CFG.thickenPer));
    if (!n) return fail('Needs ' + CFG.thickenPer + ' biomass per cell.');
    var cells = list.slice(0, n).map(function (e) { return e.j; }), cost = n * CFG.thickenPer;
    if (commit) { cells.forEach(function (j) { g.thick[j]++; }); p.B -= cost; }
    return { ok: true, cells: cells, cost: cost, partial: n < list.length };
  }
  function attStrength(g, k) {
    var x = k % W, y = (k / W) | 0, best = 0;
    for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
      var nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      var j = ny * W + nx; if (g.conn[j] === 1 && g.thick[j] > best) best = g.thick[j];
    }
    return best;
  }
  function attackPlan(g, j, commit) {
    var p = g.p[1], ow = g.owner[j];
    if (ow < 2) return fail('Pick a rival hypha.');
    var x = j % W, y = (j / W) | 0, list = [];
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
      var nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      var k = ny * W + nx;
      if (g.owner[k] !== ow || k === g.p[ow].core) continue;
      var att = attStrength(g, k);
      if (att > 0) list.push({ k: k, att: att, d: Math.max(Math.abs(dx), Math.abs(dy)) });
    }
    if (!list.length) return fail('Attack cells within two steps of your network.');
    list.sort(function (a, b) { return a.d - b.d; });
    var n = Math.min(list.length, Math.floor(p.B / CFG.attackPer));
    if (!n) return fail('Needs ' + CFG.attackPer + ' biomass per cell.');
    var tries = list.slice(0, n), odds = 0;
    tries.forEach(function (e) { e.prob = (e.att + 0.5) / (e.att + 0.5 + g.thick[e.k]); odds += e.prob; });
    var res = { ok: true, cells: tries.map(function (e) { return e.k; }), tried: n, cost: n * CFG.attackPer, odds: odds / n, won: 0 };
    if (commit) {
      p.B -= res.cost;
      tries.forEach(function (e) {
        if (g.rng() < e.prob) { removeFruitAt(g, e.k); claim(g, 1, e.k); g.conn[e.k] = 1; res.won++; }
      });
      if (res.won) fact(g, 'contact', 'Competing mycelia fight with enzymes and antifungal compounds. Thick cords hold the line.');
    }
    return res;
  }
  function fruit(g, o, i, dry) {
    var p = g.p[o];
    if (seasonOf(g.t).id !== 'autumn') return fail('Fruiting only works in autumn.');
    if (g.owner[i] !== o || !g.conn[i]) return fail('Fruit from your connected hyphae.');
    var mine = 0;
    for (var k = 0; k < g.fruits.length; k++) {
      var f = g.fruits[k];
      if (f.o === o) mine++;
      var dx = Math.abs((f.i % W) - (i % W)), dy = Math.abs(((f.i / W) | 0) - ((i / W) | 0));
      if (dx < 2 && dy < 2) return fail('Too close to another fruiting body.');
    }
    if (mine >= CFG.maxFruit) return fail('Only ' + CFG.maxFruit + ' fruiting bodies at once.');
    if (p.B < CFG.fruitB || p.N < CFG.fruitN) return fail('Needs ' + CFG.fruitB + ' biomass and ' + CFG.fruitN + ' nutrients.');
    if (dry) return OK;
    p.B -= CFG.fruitB; p.N -= CFG.fruitN;
    g.fruits.push({ i: i, o: o, age: 0 });
    if (o === 1) fact(g, 'fruit', 'Mushrooms are only the fruiting bodies. The organism itself is the hidden web of threads below.');
    return OK;
  }

  /* undo (deterministic actions only) */
  function snapshot(g) {
    var p = g.p[1];
    return { owner: g.owner.slice(), thick: g.thick.slice(), conn: g.conn.slice(), B: p.B, N: p.N,
      fruits: g.fruits.map(function (f) { return { i: f.i, o: f.o, age: f.age }; }) };
  }
  function restore(g, sn) {
    g.owner.set(sn.owner); g.thick.set(sn.thick); g.conn.set(sn.conn);
    g.p[1].B = sn.B; g.p[1].N = sn.N;
    g.fruits = sn.fruits.map(function (f) { return { i: f.i, o: f.o, age: f.age }; });
  }

  /* forecast: run a throwaway copy of the coming season */
  function cloneGame(g) {
    var c = Object.assign({}, g);
    ['owner', 'thick', 'conn', 'nut', 'nutCap', 'wood'].forEach(function (k) { c[k] = g[k].slice(); });
    c.terrain = g.terrain.slice(); c.trees = g.trees.map(function (t) { return Object.assign({}, t); }); c.logs = g.logs.slice();
    c.stamp = new Int32Array(N); c.stampN = 0; c.queue = new Int32Array(N); c.parent = new Int32Array(N);
    c.p = g.p.map(function (p) { return p ? Object.assign({}, p) : p; });
    c.fruits = g.fruits.map(function (f) { return { i: f.i, o: f.o, age: f.age }; });
    c.msgs = []; c.msgId = 0; c.flags = Object.assign({}, g.flags); c.ev = Object.assign({}, g.ev); c.targets = [];
    c.rng = mulberry32(((g.seed + g.t * 7919) >>> 0));
    return c;
  }
  /* economy: one day of the player's income by source, from a throwaway copy of the current state */
  function economy(g) {
    var c = cloneGame(g); step(c);
    var e = Object.assign({}, c.p[1].src); e.net = c.p[1].income; return e;
  }
  function forecast(g) {
    var c = cloneGame(g), s0 = g.p[1].spores;
    for (var k = 0; k < SEASON_LEN && !c.over; k++) step(c);
    computeConn(c);
    return { B: c.p[1].B, N: c.p[1].N, cells: c.p[1].cells, spores: c.p[1].spores - s0,
      rivals: [c.p[2].cells, c.p[3].cells] };
  }

  /* ---------- rival AI ---------- */
  var RING_FILL = 0.55;  // how full the ring's band must be before the ring widens
  var RING_BARREN = 5;   // cells behind the ring edge where the soil is stripped bare
  /* fairy ring: the ring has a target radius that only moves outward once its band is mostly filled,
     so it grows as an even circle. The soil well inside the band is stripped bare. */
  function ringUpdate(g, o) {
    var p = g.p[o], cx = p.core % W, cy = (p.core / W) | 0, i, own = 0, tot = 0;
    if (!p.ringR) p.ringR = 2;
    for (i = 0; i < N; i++) {
      var dx = (i % W) - cx, dy = ((i / W) | 0) - cy, d = Math.sqrt(dx * dx + dy * dy);
      if (d >= p.ringR - 2 && d <= p.ringR + 1.5 && passable(g, i)) { tot++; if (g.owner[i] === o) own++; }
    }
    if (tot && own / tot > RING_FILL && p.ringR < 45) p.ringR += 0.5;
    var br = p.ringR - RING_BARREN;
    if (br > (p.barrenR || 0) + 1) {
      for (i = 0; i < N; i++) {
        var ex = (i % W) - cx, ey = ((i / W) | 0) - cy;
        if (ex * ex + ey * ey < br * br && g.nutCap[i] > 0) { g.nutCap[i] = 0; g.nut[i] = 0; }
      }
      if (!p.barrenR) fact(g, 'ring', 'Fairy rings are real: the fungus feeds outward in a circle and the soil behind it is left dry and spent, often with a ring of mushrooms along the edge.');
      p.barrenR = br;
    }
  }
  function ringDist(g, o, i) { var p = g.p[o], dx = (i % W) - (p.core % W), dy = ((i / W) | 0) - ((p.core / W) | 0); return Math.sqrt(dx * dx + dy * dy); }

  function aiStep(g, o, s) {
    var p = g.p[o], rng = g.rng, i, k;
    if (p.ring) ringUpdate(g, o);
    var n = s.growth * p.rate * g.diff.growth; n = Math.floor(n) + (rng() < n - Math.floor(n) ? 1 : 0);
    if (n > 0 && p.B > 10) {
      var cand = [], st = ++g.stampN;
      for (i = 0; i < N; i++) {
        if (g.conn[i] !== o) continue;
        var nb = NB8[i];
        for (k = 0; k < nb.length; k++) {
          var j = nb[k];
          if (g.stamp[j] === st || g.owner[j] === o || !passable(g, j) || j === g.p[2].core || j === g.p[3].core || j === g.p[1].core) continue;
          g.stamp[j] = st; cand.push(j, i);
        }
      }
      var m = cand.length / 2;
      for (var a = 0; a < n && m > 0; a++) {
        var best = -1, bs = -1e9, bf = 0;
        for (var tries = 0; tries < 12; tries++) {
          var ci = Math.floor(rng() * m), cj = cand[ci * 2], cf = cand[ci * 2 + 1];
          if (g.owner[cj] === o) continue;
          var sc = 0.5 + rng() + p.wNut * Math.min(g.nut[cj], 8) / 8;
          if (g.terrain[cj] === T.LOG && g.wood[cj] > 0) sc += p.wLog;
          if (g.terrain[cj] === T.ROOT) sc += p.wRoot;
          if (g.owner[cj] > 0) sc += p.aggr - 0.8;
          if (p.ring) { var rd = ringDist(g, o, cj); if (rd > p.ringR + 1.5) continue; sc += 3 * Math.max(0, 1 - Math.abs(rd - (p.ringR - 0.5)) / 3) - (rd < p.ringR - RING_BARREN ? 3 : 0); }
          var fd = g.field[o][cj]; if (fd >= 0) sc += 3 * Math.max(0, 1 - fd / 40);
          if (sc > bs) { bs = sc; best = cj; bf = cf; }
        }
        if (best < 0) continue;
        if (g.owner[best] === 0) {
          var cost = expandCost(g, best, s);
          if (p.B >= cost + 8) { p.B -= cost; claim(g, o, best); }
        } else if (p.B >= CFG.attackCost + 8) {
          p.B -= 3;
          var att = (g.thick[bf] + 0.3 * p.aggr) * g.diff.attack, def = g.thick[best];
          if (rng() < att / (att + def)) {
            if (g.owner[best] === 1) fact(g, 'contact', 'A rival is pressing into your territory. Competing mycelia fight with enzymes and antifungal compounds. Thick cords hold the line.');
            removeFruitAt(g, best); claim(g, o, best);
          }
        }
      }
    }
    if (p.B > 60 && rng() < 0.3) {
      for (var t2 = 0; t2 < 20; t2++) {
        var ri = Math.floor(rng() * N);
        if (g.conn[ri] === o && g.thick[ri] < 3) {
          var hasEnemy = false, nb2 = NB8[ri];
          for (k = 0; k < nb2.length; k++) { var ow = g.owner[nb2[k]]; if (ow && ow !== o) hasEnemy = true; }
          if (hasEnemy || g.nut[ri] > 2 || g.terrain[ri] === T.LOG) { p.B -= CFG.thickenCost; g.thick[ri]++; break; }
        }
      }
    }
    if (s.id === 'autumn' && p.B > 30 && p.N >= CFG.fruitN && rng() < 0.35) {
      var cnt = 0; for (k = 0; k < g.fruits.length; k++) if (g.fruits[k].o === o) cnt++;
      if (cnt < 4 + (p.fruitExtra || 0) + Math.floor(g.t / YEAR / 2) && cnt < CFG.maxFruit) {
        if (p.ring) {
          /* spread the mushrooms around the rim: of several rim cells, take the one farthest from its existing mushrooms */
          var bestF = -1, bestD = -1;
          for (var t4 = 0; t4 < 60; t4++) {
            var rf = Math.floor(rng() * N);
            if (g.conn[rf] !== o || ringDist(g, o, rf) < p.ringR - 3 || g.owner[rf] !== o) continue;
            var nd = 99;
            for (k = 0; k < g.fruits.length; k++) if (g.fruits[k].o === o) { var fx2 = (g.fruits[k].i % W) - (rf % W), fy2 = ((g.fruits[k].i / W) | 0) - ((rf / W) | 0); nd = Math.min(nd, Math.sqrt(fx2 * fx2 + fy2 * fy2)); }
            if (nd > bestD) { bestD = nd; bestF = rf; }
          }
          if (bestF >= 0) fruit(g, o, bestF);
        } else for (var t3 = 0; t3 < 30; t3++) {
          var fi = Math.floor(rng() * N);
          if (g.conn[fi] === o) { if (fruit(g, o, fi).ok) break; }
        }
      }
    }
  }

  function killTree(g, k, tilesBy) {
    var tr = g.trees[k], tot = 0, o, i;
    tr.dead = true; tr.infect = CFG.treeLife;
    for (o = 1; o <= 3; o++) tot += tilesBy[o][k];
    var pulse = CFG.deathPulse * (tr.kind === 'mother' ? 2 : 1);
    if (tot > 0) for (o = 1; o <= 3; o++) g.p[o].B += pulse * tilesBy[o][k] / tot;
    var log = { x: tr.cx, y: tr.cy, w: 2, h: 2, horiz: true, tiles: [] };
    for (var dy = 0; dy < 2; dy++) for (var dx = 0; dx < 2; dx++) {
      i = idx(tr.cx + dx, tr.cy + dy); g.terrain[i] = T.LOG; g.wood[i] = 40; log.tiles.push(i);
    }
    g.logs.push(log);
    tr.tiles.forEach(function (ti) { g.terrain[ti] = T.SOIL; g.nutCap[ti] = Math.min(10, g.nutCap[ti] + 4); g.nut[ti] = Math.min(g.nutCap[ti], g.nut[ti] + 4); });
    buildField(g, 2); buildField(g, 3);
    msg(g, (tr.kind === 'mother' ? 'The mother tree has died! ' : 'A tree has died. ') + 'Its stored carbon floods into the network of whoever was linked to it, and its trunk is now dead wood.', 'warn');
    if (tilesBy[1][k] > 0) fact(g, 'treedeath', 'Dying trees are thought to pass carbon to neighbours through fungal networks. In the game it is a windfall, and the trunk becomes a feast of dead wood.');
  }

  /* ---------- dryness ----------
     A smooth seasonal curve: nil in winter, building through summer, peaking at the start of autumn, then easing. Each year has its own severity, a pure function of the seed and the year, so the forecast sees the same weather. Rain knocks it down. Tree stress follows dryness with a lag, so a dry late summer still hurts into autumn. */
  var DRY_CURVE = [[0, 0], [30, 0], [60, 0.2], [75, 0.7], [90, 1], [105, 0.45], [119, 0.1]];
  function dryCurve(doy) {
    for (var k = 1; k < DRY_CURVE.length; k++) {
      var a = DRY_CURVE[k - 1], b = DRY_CURVE[k];
      if (doy <= b[0]) return a[1] + (b[1] - a[1]) * (doy - a[0]) / (b[0] - a[0]);
    }
    return 0;
  }
  function yearSeverity(g, year) {
    var h = (Math.imul((g.seed + 0x9e3779b9) | 0, 2654435761) ^ Math.imul(year + 1, 40503)) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0; h = (h ^ (h >>> 13)) >>> 0;
    return Math.min(1, g.diff.dry * (0.55 + 0.9 * (h % 1000) / 1000));
  }
  function dryNow(g, t) { return dryCurve(t % YEAR) * yearSeverity(g, Math.floor(t / YEAR)); }
  /* multipliers read by the economy and by the interface */
  function uptakeMul(g) { return 1 - 0.5 * g.ev.stress; }
  function regenMul(g) { return 1 - 0.9 * g.ev.stress; }
  function infectMul(g, st) { if (st === undefined) st = g.ev.stress; return 0.2 + 1.8 * st; }
  function payMul(g, st) { if (st === undefined) st = g.ev.stress; return 1 - 0.25 * st; }
  /* stress felt by one tree. The mother tree is deep-rooted and resists drought (motherSelf). A tree joined to the mother tree by any mycorrhizal network (yours or a rival's, never a parasite's) is sheltered by it (motherShelter): the mother is thought to lift water from deep soil and share it. Read straight from live connectivity, so the interface updates as you link up. */
  function treeStress(g, tr) {
    var st = g.ev.stress, mt = g.motherId >= 0 ? g.trees[g.motherId] : null;
    if (tr.kind === 'mother') return { v: st * CFG.motherSelf, shelter: 'mother' };
    if (!mt || mt.dead || tr.dead) return { v: st, shelter: '' };
    for (var o = 1; o <= 3; o++) {
      if (g.p[o].parasite) continue;
      var a = false, b = false, k;
      for (k = 0; k < tr.tiles.length && !a; k++) if (g.conn[tr.tiles[k]] === o) a = true;
      if (!a) continue;
      for (k = 0; k < mt.tiles.length && !b; k++) if (g.conn[mt.tiles[k]] === o) b = true;
      if (b) return { v: st * CFG.motherShelter, shelter: 'linked', by: o };
    }
    return { v: st, shelter: '' };
  }

  /* ---------- main tick ---------- */
  function step(g) {
    if (g.over) return;
    var rng = g.rng, doy = g.t % YEAR, year = Math.floor(g.t / YEAR), s = seasonOf(g.t), i, k, o;

    if (doy % SEASON_LEN === 0) {
      var sn = s.id;
      if (sn === 'spring') msg(g, 'Spring. Rain returns and the soil wakes up. Threads reach furthest now.', 'season');
      if (sn === 'summer') msg(g, 'Summer. Trees pay the most sugar now, but the soil dries.', 'season');
      if (sn === 'autumn') {
        msg(g, 'Autumn. Leaf fall feeds the soil. Time to fruit: use the Fruit tool.', 'season');
        for (k = 0; k < 45; k++) {
          var tr = g.trees[Math.floor(rng() * g.trees.length)];
          if (!tr) break;
          var lx = tr.cx + Math.floor(rng() * 13) - 6, ly = tr.cy + Math.floor(rng() * 13) - 6;
          if (lx < 0 || ly < 0 || lx >= W || ly >= H) continue;
          var li = idx(lx, ly);
          if (g.terrain[li] === T.SOIL || g.terrain[li] === T.ROOT) { g.nutCap[li] = Math.min(10, g.nutCap[li] + 3); g.nut[li] = Math.min(g.nutCap[li], g.nut[li] + 3); }
        }
      }
      if (sn === 'winter' && year) msg(g, 'Year ' + (year + 1) + '. Winter. The colony slows down. Upkeep is low, but trees send almost no sugar.', 'season');
    }
    if (year === 1 && doy === 5 && (g.p[2].species === 'honey' || g.p[3].species === 'honey')) fact(g, 'honey', 'Honey fungus (Armillaria) holds the record for biggest known organism. One in Oregon spreads across roughly 9 square kilometres.');
    if (s.id === 'spring' && g.ev.rain === 0 && rng() < 0.03) { g.ev.rain = 10; msg(g, 'Heavy rain. Nutrients flush through the soil.', 'good'); }
    var wet = g.ev.rain > 0 ? 3 : 1;
    if (g.ev.rain > 0) g.ev.rain--;
    g.ev.dry = dryNow(g, g.t) * (g.ev.rain > 0 ? 0.3 : 1);
    g.ev.stress += (g.ev.dry - g.ev.stress) * 0.08;
    if (g.ev.stress > 0.5 && g.ev.warned !== year) { g.ev.warned = year; msg(g, 'Drought stress. The soil is parched and trees are weakened: nutrients are scarce, trees pay less, and honey fungus kills faster.', 'warn'); fact(g, 'stress', 'Drought-stressed trees have less sugar to spare and weaker defences. Armillaria is largely an opportunist that finishes off trees already under strain.'); }
    var dry = uptakeMul(g);

    computeConn(g);
    var lost = false;
    for (i = 0; i < N; i++) {
      if (g.owner[i] && !g.conn[i] && rng() < 0.08) {
        if (g.owner[i] === 1) lost = true;
        removeFruitAt(g, i); g.owner[i] = 0; g.thick[i] = 0;
      }
    }
    if (lost) fact(g, 'sever', 'Cut-off hyphae cannot be fed from the colony and die back. Protect the threads that link you to the core.');

    /* economy */
    var nTrees = g.trees.length, tilesBy = [null];
    for (o = 1; o <= 3; o++) { g.p[o].Bin = 0; g.p[o].Nin = 0; g.p[o].upkeepNow = 0; g.p[o].src = { soil: 0, wood: 0, sugar: 0, core: CFG.coreIncome, drain: 0, upkeep: 0, nIn: 0, nOut: 0 }; tilesBy.push(new Int16Array(nTrees)); }
    var anyLog = false;
    for (i = 0; i < N; i++) {
      o = g.owner[i]; if (!o) continue;
      var p = g.p[o], th = g.thick[i], m = 1 + 0.5 * (th - 1);
      p.upkeepNow += CFG.upkeep * m * s.upkeep * (1 + p.cells / CFG.sizeDrag) * (p.ring && ringDist(g, o, i) < p.ringR - 3 ? 0.15 : 1);
      if (g.conn[i]) {
        var a = Math.min(g.nut[i], CFG.absorb * m * s.absorb * dry * p.eff);
        var hb = CFG.humus * m * s.absorb * dry * p.eff + a * CFG.organic;
        g.nut[i] -= a; p.Nin += a; p.Bin += hb; p.src.soil += hb; p.src.nIn += a;
        var tt = g.terrain[i];
        if (tt === T.LOG && g.wood[i] > 0) {
          var d = Math.min(g.wood[i], CFG.decomp * m * s.decomp * p.decompEff);
          g.wood[i] -= d; p.Bin += d * CFG.woodYield; p.src.wood += d * CFG.woodYield;
          if (o === 1) anyLog = true;
        } else if (tt === T.ROOT) tilesBy[o][g.treeId[i]]++;
      }
    }
    if (anyLog) fact(g, 'log', 'You are digesting dead wood. White-rot fungi are among the few organisms that can break down lignin.');
    for (o = 1; o <= 3; o++) g.p[o].N += g.p[o].Nin;
    var webL = [0, 0, 0, 0], motherOn = [false, false, false, false];
    for (o = 1; o <= 3; o++) {
      for (k = 0; k < nTrees; k++) if (tilesBy[o][k] > 0) { webL[o]++; if (g.trees[k].kind === 'mother') motherOn[o] = true; }
      if (g.p[o].parasite) { webL[o] = 0; motherOn[o] = false; }
      g.p[o].webL = webL[o]; g.p[o].motherOn = motherOn[o];
    }
    if (webL[1] >= 2) fact(g, 'web', 'Your network now links trees together. Trees joined by fungal threads can trade sugar and signals through the "wood-wide web", so each pays you more.');
    if (motherOn[1]) fact(g, 'mother', 'You have reached a mother tree. Big old hub trees are thought to share stored sugar through fungal networks and to nurse young seedlings. Scientists still debate how far this goes in real forests.');
    for (k = 0; k < nTrees; k++) {
      var trk = g.trees[k]; if (trk.dead) continue;
      var total = 0, par = 0;
      for (o = 1; o <= 3; o++) { if (g.p[o].parasite) par += tilesBy[o][k]; else total += tilesBy[o][k]; }
      if (par > 0) {
        trk.infect += par * (s.id === 'winter' ? 0.4 : 1) * infectMul(g, treeStress(g, trk).v);
        for (o = 2; o <= 3; o++) if (g.p[o].parasite && tilesBy[o][k]) { var dr = tilesBy[o][k] * CFG.parasiteDrain * g.diff.drain * (0.4 + 0.6 * Math.max(0, 1 - trk.infect / CFG.treeLife)); g.p[o].Bin += dr; g.p[o].src.drain += dr; }
        if (trk.infect > 6) fact(g, 'parasite', 'Honey fungus is a parasite as well as a rotter. It drains living trees through black "bootlace" threads until they die.');
      } else if (trk.infect > 0) trk.infect = Math.max(0, trk.infect - 2);
      if (trk.infect >= CFG.treeLife) { killTree(g, k, tilesBy); continue; }
      if (!total) continue;
      var health = Math.max(0, 1 - trk.infect / CFG.treeLife);
      var kmul = (trk.kind === 'mother' ? CFG.motherMul : trk.kind === 'sapling' ? CFG.saplingMul : 1) * (0.3 + 0.7 * health) * payMul(g, treeStress(g, trk).v);
      var cap = (CFG.treeCapBase + CFG.treeCapScale * Math.sqrt(total)) * kmul;
      for (o = 1; o <= 3; o++) {
        var tl = tilesBy[o][k]; if (!tl || g.p[o].parasite) continue;
        var mul = 1 + CFG.webBonus * Math.min(webL[o] - 1, 4);
        if (trk.kind === 'sapling' && motherOn[o]) mul *= 2;
        var sug = (motherOn[o] ? Math.max(s.sugar, CFG.motherWinter) : s.sugar) * (g.p[o].mycoMul || 1);
        var pp = g.p[o], trade = Math.min(Math.max(0, pp.N - CFG.tradeReserve), tl / total * cap * mul);
        pp.N -= trade; pp.Bin += trade * CFG.sugarRate * sug; pp.src.sugar += trade * CFG.sugarRate * sug; pp.src.nOut += trade;
        if (o === 1 && trade > 0.05) fact(g, 'trade', 'Trade is flowing. Plants can pay fungal partners a sizeable cut of their sugar, often estimated at 10 to 20 per cent.');
      }
    }
    for (o = 1; o <= 3; o++) {
      var q = g.p[o];
      q.src.upkeep = q.upkeepNow; q.income = q.Bin + CFG.coreIncome - q.upkeepNow; q.B += q.income;
      if (q.B < 0) {
        q.B = 0;
        var rm = Math.max(1, Math.ceil(q.cells * 0.015)), done = 0;
        for (var tr2 = 0; tr2 < 80 && done < rm; tr2++) {
          var ci = Math.floor(rng() * N);
          if (g.owner[ci] === o && ci !== q.core) {
            var nbs = NB8[ci], sm = 0; for (k = 0; k < nbs.length; k++) if (g.owner[nbs[k]] === o) sm++;
            if (sm <= 2) { removeFruitAt(g, ci); g.owner[ci] = 0; g.thick[ci] = 0; done++; }
          }
        }
        if (o === 1 && g.t - g.lastStarve > 20) { g.lastStarve = g.t; msg(g, 'Starving. Biomass is gone and hyphae are dying back. Reach food or stop spending.', 'warn'); }
      }
    }

    /* fruiting bodies */
    for (k = g.fruits.length - 1; k >= 0; k--) {
      var f = g.fruits[k];
      if (g.owner[f.i] !== f.o) { g.fruits.splice(k, 1); continue; }
      f.age++;
      if (f.age > CFG.fruitGrow && f.age <= CFG.fruitGrow + CFG.fruitLife) {
        var fx = f.i % W, fy = (f.i / W) | 0, support = 0;
        for (var yy = fy - 4; yy <= fy + 4; yy++) for (var xx = fx - 4; xx <= fx + 4; xx++) {
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          if (g.conn[yy * W + xx] === f.o) support++;
        }
        g.p[f.o].spores += CFG.sporeBase * g.p[f.o].sporeMul * (f.o === 1 ? 1 : g.diff.spore) * (1 + CFG.sporeSupport * Math.min(support, CFG.supportCap));
        if (f.o === 1) fact(g, 'spore', 'A single mushroom can shed millions to billions of spores. The bigger the network behind it, the more it can afford to release.');
      }
      if (f.age > CFG.fruitGrow + CFG.fruitLife) g.fruits.splice(k, 1);
      else if (rng() < 0.012) { if (f.o === 1) msg(g, 'A beetle chewed through one of your mushrooms.', 'warn'); g.fruits.splice(k, 1); }
    }

    /* rivals and player growth */
    aiStep(g, 2, s); aiStep(g, 3, s);

    /* grazing */
    if ((s.id === 'summer' || s.id === 'autumn') && rng() < g.diff.graze) {
      var killed = 0;
      for (var tr3 = 0; tr3 < 120 && killed < g.diff.grazeMax; tr3++) {
        var gi = Math.floor(rng() * N);
        if (g.owner[gi] !== 1 || gi === g.p[1].core) continue;
        var nb = NB8[gi], same = 0;
        for (k = 0; k < nb.length; k++) if (g.owner[nb[k]] === 1) same++;
        if (same <= 2) { removeFruitAt(g, gi); g.owner[gi] = 0; g.thick[gi] = 0; killed++; }
      }
      if (killed) { msg(g, 'Springtails grazed ' + killed + ' of your hyphal tips.', 'warn'); fact(g, 'springtail', 'Springtails graze on fungal threads. A dense, well-fed network shrugs it off.'); }
    }

    /* soil recovery */
    var rg = CFG.regen * s.regen * wet * regenMul(g);
    if (rg > 0) for (i = 0; i < N; i++) if (g.nut[i] < g.nutCap[i]) g.nut[i] = Math.min(g.nutCap[i], g.nut[i] + rg);

    g.t++;
    if (!g.endless && g.t >= g.years * YEAR) { g.over = true; msg(g, 'The final autumn has passed. Count the spores.', 'season'); g.msgs[g.msgs.length - 1].t = g.t - 1; }
  }

  function webInfo(g, o) {
    var linked = [], mother = false;
    g.trees.forEach(function (tr) {
      if (tr.dead || g.p[o].parasite) return;
      var n = 0; tr.tiles.forEach(function (ti) { if (g.conn[ti] === o) n++; });
      if (n) { linked.push(tr.id); if (tr.kind === 'mother') mother = true; }
    });
    return { trees: linked, count: linked.length, mother: mother, bonus: linked.length > 1 ? CFG.webBonus * Math.min(linked.length - 1, 4) : 0 };
  }

  function aliveTrees(g) { return g.trees.filter(function (t) { return !t.dead; }).length; }

  function results(g) {
    return [1, 2, 3].map(function (o) { var p = g.p[o]; return { id: o, name: p.name, latin: p.latin, spores: p.spores, cells: p.cells }; })
      .sort(function (a, b) { return b.spores - a.spores; });
  }

  root.Sim = {
    W: W, H: H, N: N, YEAR: YEAR, YEARS: YEARS, SEASON_LEN: SEASON_LEN, T: T, SEASONS: SEASONS, CFG: CFG, NB8: NB8,
    createGame: createGame, dailyDifficulty: dailyDifficulty, dailySeed: dailySeed, economy: economy, uptakeMul: uptakeMul, dryNow: dryNow, infectMul: infectMul, payMul: payMul, treeStress: treeStress, DIFFICULTY: DIFFICULTY, step: step, growBranch: growBranch, thickenPlan: thickenPlan, attackPlan: attackPlan, fruit: fruit,
    DEFAULT_POOL: DEFAULT_POOL, snapshot: snapshot, restore: restore, forecast: forecast, computeConn: computeConn, webInfo: webInfo, aliveTrees: aliveTrees, SPECIES: SPECIES,
    results: results, seasonOf: seasonOf, passable: passable, idx: idx, nextStep: nextStep
  };
  if (typeof module !== 'undefined') module.exports = root.Sim;
})(typeof window !== 'undefined' ? window : globalThis);
