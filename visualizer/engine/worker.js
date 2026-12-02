import { applyMove, negamax, resetSearchState, stats, tt } from './checkers.js';

function extractPV(bp, rp, kings, side, maxLen = 8) {
  const pv = [];
  let b0 = bp >>> 0, b1 = rp >>> 0, kg = kings >>> 0, s = side;
  const seen = new Set();
  for (let i = 0; i < maxLen; i++) {
    const key = `${b0}:${b1}:${kg}:${s}`;
    if (seen.has(key)) break;
    seen.add(key);
    const te = tt.get(key);
    if (!te || !te.bestMv) break;
    pv.push(te.bestMv);
    [b0, b1, kg] = applyMove(b0, b1, kg, s, te.bestMv);
    s ^= 1;
  }
  return pv;
}

self.onmessage = (e) => {
  const { id, bp, rp, kings, side, maxDepth, thinkTimeMs } = e.data;
  resetSearchState();
  const t0 = performance.now();
  let bestScore = 0;
  let bestMv = null;

  for (let d = 1; d <= maxDepth; d++) {
    bestScore = negamax(bp >>> 0, rp >>> 0, kings >>> 0, side, d, -1e9, 1e9, 0);
    const te = tt.get(`${bp >>> 0}:${rp >>> 0}:${kings >>> 0}:${side}`);
    if (te && te.bestMv) bestMv = te.bestMv;
    const ms = Math.max(performance.now() - t0, 0.1);
    const pv = extractPV(bp, rp, kings, side, 6);

    self.postMessage({
      type: 'depth',
      id,
      depth: d,
      score: bestScore,
      nodes: stats.nodes,
      ttHits: stats.ttHits,
      cutoffs: stats.cutoffs,
      ms,
      nps: Math.round((stats.nodes * 1000) / ms),
      bestMv,
      pv,
    });

    if (Math.abs(bestScore) >= 99000) break;
    if (thinkTimeMs > 0 && ms >= thinkTimeMs) break;
  }

  const totalMs = Math.max(performance.now() - t0, 0.1);
  self.postMessage({
    type: 'done',
    id,
    score: bestScore,
    nodes: stats.nodes,
    ttHits: stats.ttHits,
    cutoffs: stats.cutoffs,
    ms: totalMs,
    nps: Math.round((stats.nodes * 1000) / totalMs),
    bestMv,
  });
};
