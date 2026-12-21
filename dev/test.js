const S = require('../sim.js');
const { W, H, N, T, YEAR, YEARS, SEASON_LEN, CFG } = S;

function distField(g) {
  const dist = new Int16Array(N).fill(-1), q = [];
  for (let i = 0; i < N; i++) if (g.conn[i] === 1) { dist[i] = 0; q.push(i); }
  for (let h = 0; h < q.length; h++) { const i = q[h]; for (const j of S.NB8[i]) if (dist[j] < 0 && g.owner[j] === 0 && S.passable(g, j)) { dist[j] = dist[i] + 1; q.push(j); } }
  return dist;
}
function bestTarget(g, avoid, smart) {
  const dist = distField(g); const wi = S.webInfo(g, 1), linked = new Set(wi.trees); let best = -1, bs = 0;
  for (let i = 0; i < N; i++) {
    if (dist[i] < 1 || dist[i] > 16 || avoid.has(i)) continue;
    let v = g.nut[i] * 0.6;
    if (g.terrain[i] === T.LOG && g.wood[i] > 0) v += 5;
    if (g.terrain[i] === T.ROOT) { v += 7; if (smart) { const tr = g.trees[g.treeId[i]]; if (!linked.has(tr.id)) v += 6; if (tr.kind === 'mother') v += 8; } }
    v += Math.random() * 1.5;
    const reach = S.seasonOf(g.t).reach; const sc = (v + 1.3 * Math.min(dist[i], reach)) / (1 + 0.04 * dist[i]); if (sc > bs) { bs = sc; best = i; }
  }
  return best;
}
function turn(g, skill) {
  if (skill === 0) return;
  const p = g.p[1], s = S.seasonOf(g.t); let ap = CFG.ap; const tried = new Set();
  if (s.id === 'autumn') {
    for (let n = 0; n < 5 && ap > 0; n++) for (let k = 0; k < 80; k++) {
      const i = Math.floor(Math.random() * N);
      if (g.owner[i] === 1 && g.conn[i] && S.fruit(g, 1, i).ok) { ap--; break; }
    }
  }
  let guard = 0;
  while (ap > 0 && guard++ < 20) {
    const roll = Math.random();
    if (roll < 0.12 && p.B > 40) {
      for (let k = 0; k < 60; k++) { const i = Math.floor(Math.random() * N); if (g.owner[i] === 1 && g.conn[i] && (g.nut[i] > 2 || g.terrain[i] === T.LOG)) { const r = S.thickenPlan(g, i, true); if (r.ok) { ap--; } break; } }
    } else if (roll < 0.2 && p.B > 50) {
      for (let k = 0; k < 80; k++) { const i = Math.floor(Math.random() * N); if (g.owner[i] > 1) { const r = S.attackPlan(g, i, true); if (r.ok) { ap--; break; } } }
    } else {
      const t = bestTarget(g, tried, skill === 2); if (t < 0) break; tried.add(t);
      const snap = S.snapshot(g);
      const r = S.growBranch(g, t, true);
      if (r.ok) { if (S.forecast(g).B < 6) { S.restore(g, snap); break; } ap--; }
    }
  }
}
const COMBO = process.env.COMBO ? process.env.COMBO.split(',') : undefined;
const POOL = process.env.POOL ? process.env.POOL.split(',') : undefined;   // e.g. POOL=turkey,fairy draws both rivals from that pool
function run(seed, skill) {
  const g = S.createGame(seed, { species: COMBO, pool: POOL, difficulty: process.env.DIFF }); const rows = [];
  while (!g.over) {
    turn(g, skill);
    for (let k = 0; k < SEASON_LEN && !g.over; k++) S.step(g);
    if (g.t % YEAR === 0) rows.push([g.t / YEAR, g.p[1].cells, g.p[2].cells, g.p[3].cells, Math.round(g.p[1].B), Math.round(g.p[1].N), Math.round(g.p[1].spores)]);
  }
  return { g, rows };
}
const skill = process.argv[2] === undefined ? 1 : +process.argv[2];
const seeds = Array.from({length: 24}, (_, i) => i + 1);
const tot = { 1: 0, 2: 0, 3: 0 }, wins = { 1: 0, 2: 0, 3: 0 }; let deadTrees = 0;
for (const sd of seeds) {
  const { g, rows } = run(sd, skill), r = S.results(g);
  wins[r[0].id]++; deadTrees += g.trees.filter(x => x.dead).length; for (const o of [1, 2, 3]) tot[o] += g.p[o].spores;
  console.log('seed', sd, r.map(x => `${x.name}:${Math.round(x.spores)}M/${x.cells}c`).join('  '));
  if (sd === 1) console.log(' yr cells(you,honey,turkey) B N spores\n', rows.map(r => r.join('\t')).join('\n '));
}
console.log(process.env.COMBO || 'random', 'avg spores', Object.values(tot).map(v => Math.round(v / seeds.length)), 'wins', JSON.stringify(wins), 'dead trees/game', (deadTrees / seeds.length).toFixed(1));
