import {
  INF,
  WIN_SCORE,
  clearTT,
  genMoves,
  getRootPV,
  getTTStats,
  isSearchTimedOut,
  lookupTTMove,
  moveKey,
  negamax,
  perft,
  resetSearchState,
  searchFixed,
  stats,
} from './checkers.js';

function parseBoard32(str, side) {
  let bp = 0, rp = 0, kings = 0;
  for (let i = 0; i < 32 && i < str.length; i++) {
    const m = (1 << i) >>> 0;
    const ch = str[i];
    if (ch === 'b') bp = (bp | m) >>> 0;
    else if (ch === 'B') { bp = (bp | m) >>> 0; kings = (kings | m) >>> 0; }
    else if (ch === 'r') rp = (rp | m) >>> 0;
    else if (ch === 'R') { rp = (rp | m) >>> 0; kings = (kings | m) >>> 0; }
  }
  return { bp, rp, kings, side };
}

const BENCH_SUITE = [
  { name: 'Opening', caseId: 'opening_d8', board: 'rrrrrrrrrrrr........bbbbbbbbbbbb', side: 0, depth: 8, nativeNodes: 41151 },
  { name: 'Midgame tactical', caseId: 'midgame_d9', board: '.rr.r.r.r..b..r..b..b.b..b.b.b..', side: 0, depth: 9, nativeNodes: 69771 },
  { name: 'Endgame', caseId: 'endgame_d12', board: '....R.......B....r......b.......', side: 0, depth: 12, nativeNodes: 9143 },
];

const KNOWN_PERFT = [
  { depth: 1, expected: 7 },
  { depth: 2, expected: 49 },
  { depth: 3, expected: 302 },
  { depth: 4, expected: 1469 },
  { depth: 5, expected: 7361 },
  { depth: 6, expected: 36768 },
  { depth: 7, expected: 179740 },
];

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const mid = (s.length / 2) | 0;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function runBenchmarkSuite(id, runs = 5, warmup = 1) {
  const results = [];
  let totalNodes = 0;
  let totalMs = 0;
  let totalAbNodes = 0;
  let totalAbMs = 0;
  let totalTtProbes = 0;
  let totalTtHits = 0;
  let totalTtCutoffs = 0;
  let totalCutoffs = 0;

  for (let idx = 0; idx < BENCH_SUITE.length; idx++) {
    const c = BENCH_SUITE[idx];
    const b = parseBoard32(c.board, c.side);

    // Warmup PVS
    for (let w = 0; w < warmup; w++) {
      searchFixed(b.bp, b.rp, b.kings, b.side, c.depth, { clearTT: true, usePvs: true, timeLimitMs: 0 });
    }

    const pvsTimes = [];
    let pvsRes = null;
    for (let r = 0; r < runs; r++) {
      pvsRes = searchFixed(b.bp, b.rp, b.kings, b.side, c.depth, { clearTT: true, usePvs: true, timeLimitMs: 0 });
      pvsTimes.push(pvsRes.ms);
    }
    const pvsMedMs = median(pvsTimes);

    // Warmup Alpha-Beta baseline
    for (let w = 0; w < warmup; w++) {
      searchFixed(b.bp, b.rp, b.kings, b.side, c.depth, { clearTT: true, usePvs: false, timeLimitMs: 0 });
    }

    const abTimes = [];
    let abRes = null;
    for (let r = 0; r < runs; r++) {
      abRes = searchFixed(b.bp, b.rp, b.kings, b.side, c.depth, { clearTT: true, usePvs: false, timeLimitMs: 0 });
      abTimes.push(abRes.ms);
    }
    const abMedMs = median(abTimes);

    const pvsNps = pvsMedMs > 0 ? Math.round((pvsRes.nodes * 1000) / pvsMedMs) : 0;
    const abNps = abMedMs > 0 ? Math.round((abRes.nodes * 1000) / abMedMs) : 0;

    totalNodes += pvsRes.nodes;
    totalMs += pvsMedMs;
    totalAbNodes += abRes.nodes;
    totalAbMs += abMedMs;
    totalTtProbes += pvsRes.ttProbes;
    totalTtHits += pvsRes.ttHits;
    totalTtCutoffs += pvsRes.ttCutoffs;
    totalCutoffs += pvsRes.cutoffs;

    const minMs = Math.min(...pvsTimes);
    const maxMs = Math.max(...pvsTimes);
    const spreadPct = pvsMedMs > 0 ? ((maxMs - minMs) * 100) / pvsMedMs : 0;

    results.push({
      name: c.name,
      caseId: c.caseId,
      depth: pvsRes.depth,
      score: pvsRes.score,
      nodes: pvsRes.nodes,
      nativeNodes: c.nativeNodes,
      qnodes: pvsRes.qnodes,
      ms: pvsMedMs,
      minMs,
      maxMs,
      spreadPct,
      nps: pvsNps,
      ttProbes: pvsRes.ttProbes,
      ttOrderHits: pvsRes.ttOrderHits,
      ttHits: pvsRes.ttHits,
      ttCutoffs: pvsRes.ttCutoffs,
      ttOccupied: pvsRes.tt.occupied,
      cutoffs: pvsRes.cutoffs,
      pvsResearches: pvsRes.pvsResearches,
      abNodes: abRes.nodes,
      abMs: abMedMs,
      abNps,
      abScore: abRes.score,
    });

    self.postMessage({
      type: 'bench_progress',
      id,
      completed: idx + 1,
      total: BENCH_SUITE.length,
      currentCase: c.name,
    });
  }

  // Clear TT after benchmark so active game TT isn't polluted by benchmark positions
  clearTT();

  const aggregateNps = totalMs > 0 ? Math.round((totalNodes * 1000) / totalMs) : 0;
  const aggregateAbNps = totalAbMs > 0 ? Math.round((totalAbNodes * 1000) / totalAbMs) : 0;

  self.postMessage({
    type: 'bench_done',
    id,
    warmup,
    runs,
    results,
    totalNodes,
    totalMs,
    aggregateNps,
    totalAbNodes,
    totalAbMs,
    aggregateAbNps,
    totalTtProbes,
    totalTtHits,
    totalTtCutoffs,
    totalCutoffs,
    ttClearedByBench: true,
    tt: getTTStats(),
  });
}

function runPerftSuite(id, maxDepth = 7) {
  const b = parseBoard32('rrrrrrrrrrrr........bbbbbbbbbbbb', 0);
  const rows = [];
  for (const item of KNOWN_PERFT) {
    if (item.depth > maxDepth) break;
    const t0 = performance.now();
    const nodes = perft(b.bp, b.rp, b.kings, b.side, item.depth);
    const ms = performance.now() - t0;
    rows.push({
      depth: item.depth,
      nodes,
      expected: item.expected,
      pass: nodes === item.expected,
      ms,
      nps: ms >= 0.5 ? Math.round((nodes * 1000) / ms) : null,
    });
    self.postMessage({ type: 'perft_progress', id, depth: item.depth, total: maxDepth });
  }
  self.postMessage({ type: 'perft_done', id, rows, tt: getTTStats() });
}

self.onmessage = (e) => {
  const msg = e.data;
  const type = msg.type || 'search';

  if (type === 'clearTT') {
    clearTT();
    self.postMessage({ type: 'tt_cleared', tt: getTTStats() });
    return;
  }

  if (type === 'benchmark') {
    runBenchmarkSuite(msg.id, msg.runs || 5, msg.warmup ?? 1);
    return;
  }

  if (type === 'perft') {
    runPerftSuite(msg.id, msg.maxDepth || 7);
    return;
  }

  const {
    id,
    mode = 'move',
    bp,
    rp,
    kings,
    side,
    maxDepth,
    thinkTimeMs,
    usePvs = true,
    persistTT = true,
  } = msg;

  resetSearchState(!persistTT);
  const t0 = performance.now();
  const deadlineMs = thinkTimeMs > 0 ? (t0 + thinkTimeMs) : 0;

  const legal = genMoves(bp >>> 0, rp >>> 0, kings >>> 0, side, false);
  let bestMv = legal.length > 0 ? legal[0] : null;
  let bestScore = 0;
  let reachedDepth = 0;
  let stoppedByTime = false;

  for (let d = 1; d <= maxDepth; d++) {
    const iterT0 = performance.now();
    const iterStartNodes = stats.nodes;
    const iterStartTtCuts = stats.ttCutoffs;
    const sc = negamax(bp >>> 0, rp >>> 0, kings >>> 0, side, d, -INF, INF, 0, {
      usePvs,
      deadlineMs,
    });
    if (isSearchTimedOut()) {
      stoppedByTime = true;
      break;
    }

    reachedDepth = d;
    bestScore = sc;
    const iterNodes = stats.nodes - iterStartNodes;
    const iterTtCuts = stats.ttCutoffs - iterStartTtCuts;
    const iterCachedTT = iterNodes <= 1 && iterTtCuts >= 1;
    const iterMs = Math.max(0, performance.now() - iterT0);
    const cumMs = Math.max(0, performance.now() - t0);

    const te = lookupTTMove(bp >>> 0, rp >>> 0, kings >>> 0, side);
    if (te && te.bestKey) {
      const matched = legal.find(m => moveKey(m) === te.bestKey && ((m.path && m.path.length > 0 ? m.path[0] : m.dst) === te.bestHop))
        || legal.find(m => moveKey(m) === te.bestKey);
      if (matched) bestMv = matched;
    }

    const pvInfo = getRootPV(bp >>> 0, rp >>> 0, kings >>> 0, side, d);
    if (!bestMv && pvInfo.moves.length > 0) bestMv = pvInfo.moves[0];

    const subMs = cumMs < 0.5;
    self.postMessage({
      type: 'depth',
      id,
      mode,
      depth: d,
      score: bestScore,
      iterNodes,
      iterMs,
      iterCachedTT,
      nodes: stats.nodes,
      qnodes: stats.qnodes,
      ttProbes: stats.ttProbes,
      ttOrderHits: stats.ttOrderHits,
      ttHits: stats.ttHits,
      ttCutoffs: stats.ttCutoffs,
      cutoffs: stats.cutoffs,
      pvsResearches: stats.pvsResearches,
      ms: cumMs,
      nps: subMs ? null : Math.round((stats.nodes * 1000) / cumMs),
      subMs,
      bestMv,
      pv: pvInfo.moves,
      pvSource: pvInfo.source,
      pvExtCount: pvInfo.extCount,
      usePvs,
      tt: getTTStats(),
    });

    if (Math.abs(bestScore) >= WIN_SCORE - 100) break;
    if (thinkTimeMs > 0 && cumMs >= thinkTimeMs) {
      stoppedByTime = true;
      break;
    }
  }

  const totalMs = Math.max(0, performance.now() - t0);
  const subMs = totalMs < 0.5;
  self.postMessage({
    type: 'done',
    id,
    mode,
    depth: reachedDepth,
    score: bestScore,
    nodes: stats.nodes,
    qnodes: stats.qnodes,
    ttProbes: stats.ttProbes,
    ttOrderHits: stats.ttOrderHits,
    ttHits: stats.ttHits,
    ttCutoffs: stats.ttCutoffs,
    cutoffs: stats.cutoffs,
    pvsResearches: stats.pvsResearches,
    ms: totalMs,
    nps: subMs ? null : Math.round((stats.nodes * 1000) / totalMs),
    subMs,
    stoppedByTime,
    bestMv,
    usePvs,
    tt: getTTStats(),
  });
};
