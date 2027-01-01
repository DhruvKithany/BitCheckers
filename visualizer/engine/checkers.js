// BitCheckers 32-square bitboard engine (English Draughts)
// Supports:
//   - 32-bit bitboards (bp, rp, kings) with bit index = square - 1 (0..31)
//   - Full English Draughts rules (mandatory capture, non-max multi-jump, promotion ends turn)
//   - 64-bit (2x32) Zobrist hashing + 1M-entry (2^20) TypedArray direct-mapped TT
//   - Iterative Deepening Negamax with toggleable PVS vs Alpha-Beta + Capture Quiescence
//   - Killer + History move ordering + Triangular PV tracking + Perft

export const sqRow = sq => (sq / 4) | 0;
export const sqCol = sq => (sq % 4) * 2 + (sqRow(sq) % 2 === 0 ? 1 : 0);
export const rcToSq = (r, c) => (r < 0 || r >= 8 || c < 0 || c >= 8 || ((r + c) & 1) === 0) ? -1 : r * 4 + (c >> 1);
export const DR = [-1, -1, 1, 1];
export const DC = [-1, 1, -1, 1];
export const STEP = Array.from({ length: 32 }, (_, sq) => DR.map((dr, d) => rcToSq(sqRow(sq) + dr, sqCol(sq) + DC[d])));
export const J_MID = Array.from({ length: 32 }, (_, sq) => DR.map((dr, d) => rcToSq(sqRow(sq) + dr, sqCol(sq) + DC[d])));
export const J_DST = Array.from({ length: 32 }, (_, sq) => DR.map((dr, d) => rcToSq(sqRow(sq) + 2 * dr, sqCol(sq) + 2 * DC[d])));
export const POS_W = [4,4,4,4, 2,6,6,3, 3,8,8,2, 2,10,10,3, 3,10,10,2, 2,8,8,3, 3,6,6,2, 4,4,4,4];

export const WIN_SCORE = 100000;
export const INF = 1000000;
export const MAX_PLY = 64;

export const TT_SIZE = 1 << 20; // 1,048,576 entries (19 MiB TypedArrays: 19 B × 1,048,576 = 19,922,944 B)
export const TT_MASK = TT_SIZE - 1;
export const TT_NONE = 0;
export const TT_EXACT = 1;
export const TT_LOWER = 2;
export const TT_UPPER = 3;

export const popcnt = x => {
  x = x >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
};

// Deterministic 64-bit SplitMix64 Zobrist tables (exact parity with src/bitcheckers_engine.cpp)
// Computed once at module init with BigInt, stored as 2x32-bit Uint32Arrays for zero runtime BigInt cost.
const Z_HI = [new Uint32Array(32), new Uint32Array(32), new Uint32Array(32), new Uint32Array(32)];
const Z_LO = [new Uint32Array(32), new Uint32Array(32), new Uint32Array(32), new Uint32Array(32)];
let Z_SIDE_HI = 0;
let Z_SIDE_LO = 0;

(function initZobrist() {
  const MASK64 = (1n << 64n) - 1n;
  let state = 0x9E3779B97F4A7C15n;
  const next64 = () => {
    state = (state + 0x9E3779B97F4A7C15n) & MASK64;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & MASK64;
    z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & MASK64;
    return (z ^ (z >> 31n)) & MASK64;
  };
  for (let p = 0; p < 4; p++) {
    for (let sq = 0; sq < 32; sq++) {
      const k = next64();
      Z_HI[p][sq] = Number((k >> 32n) & 0xFFFFFFFFn) >>> 0;
      Z_LO[p][sq] = Number(k & 0xFFFFFFFFn) >>> 0;
    }
  }
  const sk = next64();
  Z_SIDE_HI = Number((sk >> 32n) & 0xFFFFFFFFn) >>> 0;
  Z_SIDE_LO = Number(sk & 0xFFFFFFFFn) >>> 0;
})();

export function computeHash(b0, b1, kg, s) {
  let hi = 0, lo = 0;
  let m = b0 >>> 0;
  while (m) {
    const sq = 31 - Math.clz32(m & -m);
    m &= m - 1;
    const idx = (kg & (1 << sq)) ? 1 : 0;
    hi = (hi ^ Z_HI[idx][sq]) >>> 0;
    lo = (lo ^ Z_LO[idx][sq]) >>> 0;
  }
  m = b1 >>> 0;
  while (m) {
    const sq = 31 - Math.clz32(m & -m);
    m &= m - 1;
    const idx = (kg & (1 << sq)) ? 3 : 2;
    hi = (hi ^ Z_HI[idx][sq]) >>> 0;
    lo = (lo ^ Z_LO[idx][sq]) >>> 0;
  }
  if (s === 1) {
    hi = (hi ^ Z_SIDE_HI) >>> 0;
    lo = (lo ^ Z_SIDE_LO) >>> 0;
  }
  return { hi, lo };
}

// 1M-entry direct-mapped Transposition Table
const ttKeyHi = new Uint32Array(TT_SIZE);
const ttKeyLo = new Uint32Array(TT_SIZE);
const ttScore = new Int32Array(TT_SIZE);
const ttBestKey = new Uint32Array(TT_SIZE);
const ttBestHop = new Uint8Array(TT_SIZE);
const ttDepth = new Uint8Array(TT_SIZE);
const ttFlag = new Uint8Array(TT_SIZE);
let ttOccupied = 0;

// Move ordering heuristics
const killers0 = new Uint32Array(MAX_PLY);
const killers1 = new Uint32Array(MAX_PLY);
const historyTbl = [
  Array.from({ length: 32 }, () => new Int32Array(32)),
  Array.from({ length: 32 }, () => new Int32Array(32)),
];

// Triangular PV table
const pvTable = Array.from({ length: MAX_PLY }, () => new Array(MAX_PLY).fill(null));
const pvLen = new Int32Array(MAX_PLY);

// Backward-compatible Map alias metadata + live stats
export const tt = {
  get size() { return ttOccupied; },
  clear() { clearTT(); },
};

export let stats = {
  nodes: 0,
  qnodes: 0,
  ttProbes: 0,
  ttOrderHits: 0,
  ttHits: 0,
  ttCutoffs: 0,
  cutoffs: 0,
  pvsResearches: 0,
};

let searchUsePvs = true;
let searchDeadlineMs = 0;
let searchTimeUp = false;

export function clearTT() {
  ttFlag.fill(TT_NONE);
  ttKeyHi.fill(0);
  ttKeyLo.fill(0);
  ttScore.fill(0);
  ttBestKey.fill(0);
  ttBestHop.fill(0);
  ttDepth.fill(0);
  ttOccupied = 0;
}

export function clearHeuristics() {
  killers0.fill(0);
  killers1.fill(0);
  for (let s = 0; s < 2; s++) {
    for (let i = 0; i < 32; i++) historyTbl[s][i].fill(0);
  }
}

export function resetSearchStats() {
  stats = {
    nodes: 0,
    qnodes: 0,
    ttProbes: 0,
    ttOrderHits: 0,
    ttHits: 0,
    ttCutoffs: 0,
    cutoffs: 0,
    pvsResearches: 0,
  };
  searchTimeUp = false;
}

export function resetSearchState(shouldClearTT = true) {
  resetSearchStats();
  clearHeuristics();
  if (shouldClearTT) clearTT();
}

export function getTTStats() {
  return {
    capacity: TT_SIZE,
    occupied: ttOccupied,
    occupancyPct: (ttOccupied * 100) / TT_SIZE,
    memoryMB: 19,
  };
}

// 17-bit move key: (src << 8) | dst | (capture flag at bit 16).
// Matches C++ Move::key16() identically for exact move-ordering/node parity.
export function moveKey(mv) {
  if (!mv) return 0;
  return ((mv.src << 8) | mv.dst | (mv.cap ? 0x10000 : 0)) >>> 0;
}

export function lookupTTMove(b0, b1, kg, s) {
  const { hi, lo } = computeHash(b0, b1, kg, s);
  const idx = lo & TT_MASK;
  if (ttFlag[idx] !== TT_NONE && ttKeyHi[idx] === hi && ttKeyLo[idx] === lo) {
    return { bestKey: ttBestKey[idx], bestHop: ttBestHop[idx], depth: ttDepth[idx], flag: ttFlag[idx], score: ttScore[idx] };
  }
  return null;
}

export function genJumpsFrom(origSrc, curSq, isKing, capMask, opp, occWo, sideToMove, path, out) {
  let extended = false;
  const dStart = (isKing || sideToMove === 0) ? 0 : 2;
  const dEnd = (isKing || sideToMove === 1) ? 4 : 2;
  for (let d = dStart; d < dEnd; d++) {
    const mid = J_MID[curSq][d], dst = J_DST[curSq][d];
    if (mid < 0 || dst < 0) continue;
    const midM = (1 << mid) >>> 0, dstM = (1 << dst) >>> 0;
    if ((opp & midM) && !(capMask & midM) && !(occWo & dstM)) {
      extended = true;
      const nextPath = path.concat(dst);
      const promo = !isKing && ((sideToMove === 0 && dst < 4) || (sideToMove === 1 && dst >= 28));
      if (promo || nextPath.length >= 12) {
        out.push({ src: origSrc, dst, cap: (capMask | midM) >>> 0, promo, path: nextPath });
      } else {
        genJumpsFrom(origSrc, dst, isKing, (capMask | midM) >>> 0, opp, occWo, sideToMove, nextPath, out);
      }
    }
  }
  if (!extended && path.length > 0) {
    out.push({ src: origSrc, dst: path[path.length - 1], cap: capMask >>> 0, promo: false, path });
  }
}

export function genMoves(b0, b1, kg, s, capOnly = false) {
  const mine = s === 0 ? b0 : b1, opp = s === 0 ? b1 : b0, occ = (b0 | b1) >>> 0;
  const out = [];
  for (let sq = 0; sq < 32; sq++) {
    const m = (1 << sq) >>> 0;
    if (mine & m) {
      genJumpsFrom(sq, sq, (kg & m) !== 0, 0, opp, (occ & ~m) >>> 0, s, [], out);
    }
  }
  if (out.length > 0 || capOnly) return out;
  for (let sq = 0; sq < 32; sq++) {
    const m = (1 << sq) >>> 0;
    if (!(mine & m)) continue;
    const isK = (kg & m) !== 0;
    const dStart = (isK || s === 0) ? 0 : 2, dEnd = (isK || s === 1) ? 4 : 2;
    for (let d = dStart; d < dEnd; d++) {
      const dst = STEP[sq][d];
      if (dst >= 0 && !(occ & ((1 << dst) >>> 0))) {
        out.push({ src: sq, dst, cap: 0, promo: !isK && ((s === 0 && dst < 4) || (s === 1 && dst >= 28)), path: [dst] });
      }
    }
  }
  return out;
}

export function applyMove(b0, b1, kg, s, mv) {
  const sm = (1 << mv.src) >>> 0, dm = (1 << mv.dst) >>> 0;
  const becomesK = ((kg & sm) !== 0) || mv.promo;
  let nb0 = b0, nb1 = b1, nkg = (kg & ~(sm | mv.cap)) >>> 0;
  if (s === 0) { nb0 = ((b0 & ~sm) | dm) >>> 0; nb1 = (b1 & ~mv.cap) >>> 0; }
  else { nb1 = ((b1 & ~sm) | dm) >>> 0; nb0 = (b0 & ~mv.cap) >>> 0; }
  if (becomesK) nkg = (nkg | dm) >>> 0;
  return [nb0, nb1, nkg];
}

function advanceHash(hi, lo, kg, s, mv) {
  const sm = (1 << mv.src) >>> 0;
  const wasK = (kg & sm) !== 0;
  const becomesK = wasK || mv.promo;
  const myBase = s * 2;
  const oppBase = (s ^ 1) * 2;
  hi = (hi ^ Z_HI[myBase + (wasK ? 1 : 0)][mv.src] ^ Z_HI[myBase + (becomesK ? 1 : 0)][mv.dst]) >>> 0;
  lo = (lo ^ Z_LO[myBase + (wasK ? 1 : 0)][mv.src] ^ Z_LO[myBase + (becomesK ? 1 : 0)][mv.dst]) >>> 0;
  let cm = mv.cap >>> 0;
  while (cm) {
    const csq = 31 - Math.clz32(cm & -cm);
    cm &= cm - 1;
    const cking = (kg & (1 << csq)) !== 0;
    hi = (hi ^ Z_HI[oppBase + (cking ? 1 : 0)][csq]) >>> 0;
    lo = (lo ^ Z_LO[oppBase + (cking ? 1 : 0)][csq]) >>> 0;
  }
  hi = (hi ^ Z_SIDE_HI) >>> 0;
  lo = (lo ^ Z_SIDE_LO) >>> 0;
  return [hi, lo];
}

export function evaluate(b0, b1, kg, s) {
  let bs = popcnt(b0 & ~kg) * 100 + popcnt(b0 & kg) * 165;
  let rs = popcnt(b1 & ~kg) * 100 + popcnt(b1 & kg) * 165;
  for (let sq = 0; sq < 32; sq++) {
    const m = (1 << sq) >>> 0;
    if (b0 & m) { bs += POS_W[sq]; if (!(kg & m)) bs += (7 - sqRow(sq)) * 3; }
    else if (b1 & m) { rs += POS_W[sq]; if (!(kg & m)) rs += sqRow(sq) * 3; }
  }
  return s === 0 ? (bs - rs) : (rs - bs);
}

function checkDeadline() {
  if (searchDeadlineMs > 0 && (stats.nodes & 4095) === 0 && performance.now() >= searchDeadlineMs) {
    searchTimeUp = true;
    return true;
  }
  return searchTimeUp;
}

export function quiescence(b0, b1, kg, s, alpha, beta, ply) {
  if (checkDeadline()) return 0;
  stats.nodes++;
  stats.qnodes++;
  const stand = evaluate(b0, b1, kg, s);
  if (stand >= beta) return beta;
  if (alpha < stand) alpha = stand;
  if (ply >= MAX_PLY - 1) return stand;
  const caps = genMoves(b0, b1, kg, s, true);
  for (let i = 0; i < caps.length; i++) {
    const [nb0, nb1, nkg] = applyMove(b0, b1, kg, s, caps[i]);
    const sc = -quiescence(nb0, nb1, nkg, s ^ 1, -beta, -alpha, ply + 1);
    if (searchTimeUp) return 0;
    if (sc >= beta) return beta;
    if (sc > alpha) alpha = sc;
  }
  return alpha;
}

function scoreMove(s, mv, ttBest, ply) {
  const mk = moveKey(mv);
  if (ttBest && mk === ttBest) return 10000000;
  let sc = 0;
  if (mv.cap) sc += 5000000 + popcnt(mv.cap) * 100000;
  if (mv.promo) sc += 2000000;
  if (ply < MAX_PLY) {
    if (mk === killers0[ply]) sc += 1000000;
    else if (mk === killers1[ply]) sc += 900000;
  }
  sc += historyTbl[s][mv.src][mv.dst] + POS_W[mv.dst] * 10;
  return sc;
}

function negamaxInner(b0, b1, kg, s, hHi, hLo, depth, alpha, beta, ply) {
  if (ply < MAX_PLY) pvLen[ply] = 0;
  if (checkDeadline()) return 0;

  if (b0 === 0 || b1 === 0) {
    stats.nodes++;
    const mine = s === 0 ? b0 : b1;
    return mine ? (WIN_SCORE - ply) : -(WIN_SCORE - ply);
  }
  if (depth <= 0) return quiescence(b0, b1, kg, s, alpha, beta, ply);
  if (ply >= MAX_PLY - 1) return evaluate(b0, b1, kg, s);
  stats.nodes++;

  const idx = hLo & TT_MASK;
  const flag = ttFlag[idx];
  let ttBest = 0;
  stats.ttProbes++;
  if (flag !== TT_NONE && ttKeyHi[idx] === hHi && ttKeyLo[idx] === hLo) {
    ttBest = ttBestKey[idx];
    stats.ttOrderHits++;
    if (ttDepth[idx] >= depth) {
      stats.ttHits++;
      let sc = ttScore[idx];
      if (sc > WIN_SCORE - 1000) sc -= ply;
      else if (sc < -(WIN_SCORE - 1000)) sc += ply;

      if (flag === TT_EXACT) {
        stats.ttCutoffs++;
        return sc;
      }
      if (flag === TT_LOWER) alpha = Math.max(alpha, sc);
      else if (flag === TT_UPPER) beta = Math.min(beta, sc);
      if (alpha >= beta) {
        stats.ttCutoffs++;
        return sc;
      }
    }
  }

  const moves = genMoves(b0, b1, kg, s, false);
  if (moves.length === 0) return -(WIN_SCORE - ply);

  const nextD = (moves.length === 1 && moves[0].cap) ? depth : depth - 1;

  const mScores = new Int32Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    mScores[i] = scoreMove(s, moves[i], ttBest, ply);
  }

  const origAlpha = alpha;
  let best = -INF;
  let bestMv = moves[0];

  for (let i = 0; i < moves.length; i++) {
    let bestIdx = i;
    for (let j = i + 1; j < moves.length; j++) {
      if (mScores[j] > mScores[bestIdx]) bestIdx = j;
    }
    if (bestIdx !== i) {
      const tmpM = moves[i]; moves[i] = moves[bestIdx]; moves[bestIdx] = tmpM;
      const tmpS = mScores[i]; mScores[i] = mScores[bestIdx]; mScores[bestIdx] = tmpS;
    }

    const mv = moves[i];
    const [nb0, nb1, nkg] = applyMove(b0, b1, kg, s, mv);
    const [nhHi, nhLo] = advanceHash(hHi, hLo, kg, s, mv);

    let val;
    if (!searchUsePvs || i === 0) {
      val = -negamaxInner(nb0, nb1, nkg, s ^ 1, nhHi, nhLo, nextD, -beta, -alpha, ply + 1);
    } else {
      val = -negamaxInner(nb0, nb1, nkg, s ^ 1, nhHi, nhLo, nextD, -alpha - 1, -alpha, ply + 1);
      if (!searchTimeUp && val > alpha && val < beta) {
        stats.pvsResearches++;
        val = -negamaxInner(nb0, nb1, nkg, s ^ 1, nhHi, nhLo, nextD, -beta, -alpha, ply + 1);
      }
    }
    if (searchTimeUp) return 0;

    if (val > best) {
      best = val;
      bestMv = mv;
      if (val > alpha) {
        alpha = val;
        if (ply < MAX_PLY) {
          pvTable[ply][0] = mv;
          const childLen = (ply + 1 < MAX_PLY) ? pvLen[ply + 1] : 0;
          const copyLen = Math.min(childLen, MAX_PLY - 1 - ply);
          for (let k = 0; k < copyLen; k++) {
            pvTable[ply][k + 1] = pvTable[ply + 1][k];
          }
          pvLen[ply] = 1 + copyLen;
        }
        if (alpha >= beta) {
          stats.cutoffs++;
          if (!mv.cap) {
            if (ply < MAX_PLY) {
              const mk = moveKey(mv);
              if (mk !== killers0[ply]) {
                killers1[ply] = killers0[ply];
                killers0[ply] = mk;
              }
            }
            const MAX_HISTORY = 16384;
            const bonus = depth * depth;
            const h = historyTbl[s][mv.src][mv.dst];
            historyTbl[s][mv.src][mv.dst] = h + bonus - Math.trunc((h * bonus) / MAX_HISTORY);
          }
          break;
        }
      }
    }
  }

  let storeFlag = TT_EXACT;
  if (best <= origAlpha) storeFlag = TT_UPPER;
  else if (best >= beta) storeFlag = TT_LOWER;

  let storeScore = best;
  if (storeScore > WIN_SCORE - 1000) storeScore += ply;
  else if (storeScore < -(WIN_SCORE - 1000)) storeScore -= ply;

  if (ttFlag[idx] === TT_NONE) ttOccupied++;
  ttKeyHi[idx] = hHi;
  ttKeyLo[idx] = hLo;
  ttScore[idx] = storeScore;
  ttBestKey[idx] = moveKey(bestMv);
  ttBestHop[idx] = (bestMv.path && bestMv.path.length > 0) ? bestMv.path[0] : bestMv.dst;
  ttDepth[idx] = depth;
  ttFlag[idx] = storeFlag;

  return best;
}

export function negamax(b0, b1, kg, s, depth, alpha, beta, ply, opts = null) {
  if (opts) {
    searchUsePvs = opts.usePvs !== false;
    searchDeadlineMs = opts.deadlineMs || 0;
  } else if (ply === 0) {
    searchUsePvs = true;
    searchDeadlineMs = 0;
  }
  if (ply === 0) searchTimeUp = false;
  const { hi, lo } = computeHash(b0, b1, kg, s);
  return negamaxInner(b0 >>> 0, b1 >>> 0, kg >>> 0, s, hi, lo, depth, alpha, beta, ply);
}

export function getRootPV(bp, rp, kings, side, depth) {
  const pv = [];
  let b0 = bp >>> 0, b1 = rp >>> 0, kg = kings >>> 0, s = side;
  const triLen = pvLen[0] || 0;
  for (let i = 0; i < triLen; i++) {
    const mv = pvTable[0][i];
    if (!mv) break;
    pv.push(mv);
    [b0, b1, kg] = applyMove(b0, b1, kg, s, mv);
    s ^= 1;
  }

  let ttExtended = false;
  const seen = new Set();
  const targetLen = Math.max(1, depth);
  if (pv.length < targetLen) {
    for (let step = pv.length; step < targetLen; step++) {
      const te = lookupTTMove(b0, b1, kg, s);
      if (!te || !te.bestKey) break;
      const hashKey = `${b0}:${b1}:${kg}:${s}`;
      if (seen.has(hashKey)) break;
      seen.add(hashKey);
      const legal = genMoves(b0, b1, kg, s, false);
      const mv = legal.find(m => moveKey(m) === te.bestKey && ((m.path && m.path.length > 0 ? m.path[0] : m.dst) === te.bestHop))
        || legal.find(m => moveKey(m) === te.bestKey);
      if (!mv) break;
      pv.push(mv);
      ttExtended = true;
      [b0, b1, kg] = applyMove(b0, b1, kg, s, mv);
      s ^= 1;
    }
  }

  let source = 'PV';
  if (pv.length === 0 || triLen === 0) source = 'TT';
  else if (ttExtended) source = 'PV+TT';
  else if (pv.length < depth) source = 'PV/q';

  const extCount = Math.max(0, pv.length - depth);
  return { moves: pv, triLen, ttExtended, extCount, source };
}

export function isSearchTimedOut() {
  return searchTimeUp;
}

export function searchFixed(bp, rp, kings, side, maxDepth, opts = {}) {
  const clearTtBefore = opts.clearTT !== false;
  const usePvs = opts.usePvs !== false;
  const timeLimitMs = opts.timeLimitMs || 0;
  resetSearchState(clearTtBefore);
  searchUsePvs = usePvs;
  const t0 = performance.now();
  searchDeadlineMs = timeLimitMs > 0 ? (t0 + timeLimitMs) : 0;

  const legal = genMoves(bp >>> 0, rp >>> 0, kings >>> 0, side, false);
  let bestMv = legal.length > 0 ? legal[0] : null;
  let bestScore = 0;
  let maxDepthReached = 0;
  let bestPv = { moves: [], source: 'PV' };

  for (let d = 1; d <= maxDepth; d++) {
    const sc = negamax(bp, rp, kings, side, d, -INF, INF, 0, { usePvs, deadlineMs: searchDeadlineMs });
    if (searchTimeUp) break;
    maxDepthReached = d;
    bestScore = sc;
    const te = lookupTTMove(bp >>> 0, rp >>> 0, kings >>> 0, side);
    if (te && te.bestKey) {
      const matched = legal.find(m => moveKey(m) === te.bestKey);
      if (matched) bestMv = matched;
    }
    bestPv = getRootPV(bp, rp, kings, side, d);
    if (Math.abs(bestScore) >= WIN_SCORE - 100) break;
  }
  const ms = performance.now() - t0;
  return {
    bestMv,
    score: bestScore,
    depth: maxDepthReached,
    nodes: stats.nodes,
    qnodes: stats.qnodes,
    ttProbes: stats.ttProbes,
    ttOrderHits: stats.ttOrderHits,
    ttHits: stats.ttHits,
    ttCutoffs: stats.ttCutoffs,
    cutoffs: stats.cutoffs,
    pvsResearches: stats.pvsResearches,
    pv: bestPv.moves,
    pvSource: bestPv.source,
    ms,
    tt: getTTStats(),
  };
}

export function perft(bp, rp, kings, side, depth) {
  if (depth <= 0) return 1;
  const moves = genMoves(bp >>> 0, rp >>> 0, kings >>> 0, side, false);
  if (depth === 1) return moves.length;
  let nodes = 0;
  for (let i = 0; i < moves.length; i++) {
    const [nbp, nrp, nkg] = applyMove(bp, rp, kings, side, moves[i]);
    nodes += perft(nbp, nrp, nkg, side ^ 1, depth - 1);
  }
  return nodes;
}
