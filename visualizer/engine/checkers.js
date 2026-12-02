// Exact unmodified BitCheckers 32-square bitboard engine logic (PVS + Quiescence + Zobrist/Map TT)
// Exposed for both main-thread move legality/UI helpers and the Web Worker search loop.

export const sqRow = sq => (sq / 4) | 0;
export const sqCol = sq => (sq % 4) * 2 + (sqRow(sq) % 2 === 0 ? 1 : 0);
export const rcToSq = (r, c) => (r < 0 || r >= 8 || c < 0 || c >= 8 || ((r + c) & 1) === 0) ? -1 : r * 4 + (c >> 1);
export const DR = [-1, -1, 1, 1];
export const DC = [-1, 1, -1, 1];
export const STEP = Array.from({ length: 32 }, (_, sq) => DR.map((dr, d) => rcToSq(sqRow(sq) + dr, sqCol(sq) + DC[d])));
export const J_MID = Array.from({ length: 32 }, (_, sq) => DR.map((dr, d) => rcToSq(sqRow(sq) + dr, sqCol(sq) + DC[d])));
export const J_DST = Array.from({ length: 32 }, (_, sq) => DR.map((dr, d) => rcToSq(sqRow(sq) + 2 * dr, sqCol(sq) + 2 * DC[d])));
export const POS_W = [4,4,4,4, 2,6,6,3, 3,8,8,2, 2,10,10,3, 3,10,10,2, 2,8,8,3, 3,6,6,2, 4,4,4,4];

export const popcnt = x => {
  x = x >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
};

export const tt = new Map();
export let stats = { nodes: 0, ttHits: 0, cutoffs: 0 };

export function resetSearchState() {
  stats = { nodes: 0, ttHits: 0, cutoffs: 0 };
  tt.clear();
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

export function quiescence(b0, b1, kg, s, alpha, beta, ply) {
  stats.nodes++;
  const stand = evaluate(b0, b1, kg, s);
  if (stand >= beta) return beta;
  if (alpha < stand) alpha = stand;
  if (ply > 24) return stand;
  const caps = genMoves(b0, b1, kg, s, true);
  for (const mv of caps) {
    const [nb0, nb1, nkg] = applyMove(b0, b1, kg, s, mv);
    const sc = -quiescence(nb0, nb1, nkg, s ^ 1, -beta, -alpha, ply + 1);
    if (sc >= beta) return beta;
    if (sc > alpha) alpha = sc;
  }
  return alpha;
}

export function negamax(b0, b1, kg, s, depth, alpha, beta, ply) {
  if ((s === 0 ? b0 : b1) === 0) return -(100000 - ply);
  if ((s === 0 ? b1 : b0) === 0) return (100000 - ply);
  if (depth <= 0) return quiescence(b0, b1, kg, s, alpha, beta, ply);
  stats.nodes++;

  const key = `${b0}:${b1}:${kg}:${s}`;
  const te = tt.get(key);
  if (te && te.depth >= depth) {
    stats.ttHits++;
    if (te.flag === 0) return te.score;
    if (te.flag === 1) alpha = Math.max(alpha, te.score);
    else if (te.flag === 2) beta = Math.min(beta, te.score);
    if (alpha >= beta) { stats.cutoffs++; return te.score; }
  }

  const moves = genMoves(b0, b1, kg, s, false);
  if (moves.length === 0) return -(100000 - ply);
  moves.sort((a, b) => ((b.cap ? 100 : 0) + (b.promo ? 50 : 0) + POS_W[b.dst]) - ((a.cap ? 100 : 0) + (a.promo ? 50 : 0) + POS_W[a.dst]));

  const origAlpha = alpha;
  let best = -1e9, bestMv = moves[0];
  const nextD = (moves.length === 1 && moves[0].cap) ? depth : depth - 1;

  for (let i = 0; i < moves.length; i++) {
    const [nb0, nb1, nkg] = applyMove(b0, b1, kg, s, moves[i]);
    let val = i === 0
      ? -negamax(nb0, nb1, nkg, s ^ 1, nextD, -beta, -alpha, ply + 1)
      : -negamax(nb0, nb1, nkg, s ^ 1, nextD, -alpha - 1, -alpha, ply + 1);
    if (i > 0 && val > alpha && val < beta) {
      val = -negamax(nb0, nb1, nkg, s ^ 1, nextD, -beta, -alpha, ply + 1);
    }
    if (val > best) { best = val; bestMv = moves[i]; }
    if (val > alpha) alpha = val;
    if (alpha >= beta) { stats.cutoffs++; break; }
  }
  tt.set(key, { depth, score: best, flag: best <= origAlpha ? 2 : best >= beta ? 1 : 0, bestMv });
  return best;
}
