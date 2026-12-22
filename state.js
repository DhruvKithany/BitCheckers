import { TT_SIZE, evaluate, popcnt } from './engine/checkers.js';

export const INITIAL_BP = 0xFFF00000 >>> 0;
export const INITIAL_RP = 0x00000FFF >>> 0;

export const POSITION_PRESETS = [
  { id: 'opening', label: 'Opening', fen: 'B:W1,2,3,4,5,6,7,8,9,10,11,12:B21,22,23,24,25,26,27,28,29,30,31,32' },
  { id: 'midgame', label: 'Midgame tactical', fen: 'B:W2,3,5,7,9,15:B12,18,21,23,26,28,30' },
  { id: 'endgame', label: 'Endgame', fen: 'B:WK5,18:BK13,25' },
  { id: 'multijump', label: 'Multi-jump', fen: 'B:W11,17,18:B22,30' },
];

export function formatMoveNotation(mv) {
  if (!mv) return '';
  const sq1 = mv.src + 1;
  if (mv.cap && mv.path && mv.path.length > 0) {
    return [sq1, ...mv.path.map(s => s + 1)].join('x');
  }
  return `${sq1}-${mv.dst + 1}`;
}

export function boardToFEN(bp, rp, kings, side) {
  const sideChar = side === 0 ? 'B' : 'W';
  const bList = [];
  const wList = [];
  for (let sq = 0; sq < 32; sq++) {
    const m = (1 << sq) >>> 0;
    const prefix = (kings & m) ? 'K' : '';
    if (bp & m) bList.push(`${prefix}${sq + 1}`);
    else if (rp & m) wList.push(`${prefix}${sq + 1}`);
  }
  return `${sideChar}:W${wList.join(',')}:B${bList.join(',')}`;
}

function checkPromotionRowMen(bp, rp, kings) {
  const bMenOnPromo = ((bp & ~kings) & 0x0000000F) >>> 0; // squares 1..4 (row 8)
  if (bMenOnPromo) {
    const sq1 = 1 + (31 - Math.clz32(bMenOnPromo & -bMenOnPromo));
    return `Black man on sq ${sq1} must be a king (K${sq1}) — men promote on row 8.`;
  }
  const rMenOnPromo = ((rp & ~kings) & 0xF0000000) >>> 0; // squares 29..32 (row 1)
  if (rMenOnPromo) {
    const sq1 = 1 + (31 - Math.clz32(rMenOnPromo & -rMenOnPromo));
    return `Red man on sq ${sq1} must be a king (K${sq1}) — men promote on row 1.`;
  }
  return null;
}

export function validateFEN(text) {
  const s = (text || '').trim();
  if (!s) {
    return { ok: false, error: 'Enter a PDN/FEN string (B:W...:B..., where W = Red) or a 32-char board.' };
  }

  // 1) Compact 32-char format (optionally followed by " b" or " r" side-to-move)
  if (/^[.bBrR]+(?:\s+[a-zA-Z]+)?$/.test(s) && !s.includes(':')) {
    const parts = s.split(/\s+/);
    const boardPart = parts[0];
    if (boardPart.length !== 32) {
      return { ok: false, error: `32-char board must have exactly 32 squares (got ${boardPart.length}).` };
    }
    let side = 0;
    if (parts.length > 1) {
      const sc = parts[1].toUpperCase();
      if (sc === 'B') side = 0;
      else if (sc === 'R' || sc === 'W') side = 1;
      else return { ok: false, error: `Invalid side '${parts[1]}' after 32-char board (use b or r).` };
    }
    let bp = 0, rp = 0, kings = 0;
    for (let i = 0; i < 32; i++) {
      const m = (1 << i) >>> 0;
      const ch = boardPart[i];
      if (ch === 'b') bp = (bp | m) >>> 0;
      else if (ch === 'B') { bp = (bp | m) >>> 0; kings = (kings | m) >>> 0; }
      else if (ch === 'r') rp = (rp | m) >>> 0;
      else if (ch === 'R') { rp = (rp | m) >>> 0; kings = (kings | m) >>> 0; }
    }
    const bCnt = popcnt(bp), rCnt = popcnt(rp);
    if (bCnt === 0 || rCnt === 0) {
      return { ok: false, error: `Each side needs 1–12 pieces (got Black: ${bCnt}, Red: ${rCnt}).` };
    }
    if (bCnt > 12) return { ok: false, error: `Black has ${bCnt} pieces (max 12 per side).` };
    if (rCnt > 12) return { ok: false, error: `Red has ${rCnt} pieces (max 12 per side).` };
    const promoErr = checkPromotionRowMen(bp, rp, kings);
    if (promoErr) return { ok: false, error: promoErr };
    return { ok: true, bp, rp, kings, side };
  }

  // 2) PDN / FEN format: B:W1,2,...:B21,22,... (or W:... where W = Red)
  const segs = s.split(':');
  if (segs.length !== 3) {
    return { ok: false, error: 'Invalid FEN format. Use S:W...:B... (W = Red, prefix each king with K, e.g. B:WK1,K2:B21,K32) or 32 chars [.bBrR].' };
  }
  const sideSeg = segs[0].trim().toUpperCase();
  if (sideSeg !== 'B' && sideSeg !== 'W') {
    return { ok: false, error: `Invalid side '${segs[0].trim() || '?'}'. PDN uses B (Black) or W (Red).` };
  }
  const side = sideSeg === 'B' ? 0 : 1;

  let bp = 0, rp = 0, kings = 0;
  let seenW = false, seenB = false;

  const parseSideGroup = (seg) => {
    const raw = seg.trim();
    if (!raw) return 'Empty piece group (expected W... or B...).';
    const tag = raw[0].toUpperCase();
    if (tag !== 'W' && tag !== 'B') {
      return `Invalid piece group '${raw}' (expected W... for Red or B... for Black).`;
    }
    const isBlack = tag === 'B';
    if (isBlack && seenB) return 'Duplicate B: group in FEN.';
    if (!isBlack && seenW) return 'Duplicate W: group in FEN.';
    if (isBlack) seenB = true;
    else seenW = true;

    const listStr = raw.slice(1).trim();
    if (!listStr) return null;

    const tokens = listStr.split(',');
    for (const tok of tokens) {
      const t = tok.trim();
      if (!t) return `Empty square token in ${tag}: list (remove extra commas).`;
      const m = t.match(/^(K?)(\d+)$/i);
      if (!m) {
        return `Invalid square token '${t}' in ${tag}: (expected 1..32 or K1..K32).`;
      }
      const isK = m[1].length > 0;
      const num = parseInt(m[2], 10);
      if (num < 1 || num > 32) {
        return `Square '${t}' out of range (must be 1..32).`;
      }
      const mask = (1 << (num - 1)) >>> 0;
      if (isBlack) {
        if (bp & mask) return `Duplicate square ${num} in Black (B) pieces.`;
        bp = (bp | mask) >>> 0;
      } else {
        if (rp & mask) return `Duplicate square ${num} in Red (W) pieces.`;
        rp = (rp | mask) >>> 0;
      }
      if (isK) kings = (kings | mask) >>> 0;
    }
    return null;
  };

  const err1 = parseSideGroup(segs[1]);
  if (err1) return { ok: false, error: err1 };
  const err2 = parseSideGroup(segs[2]);
  if (err2) return { ok: false, error: err2 };

  const overlap = (bp & rp) >>> 0;
  if (overlap !== 0) {
    const sq1 = 1 + (31 - Math.clz32(overlap & -overlap));
    return { ok: false, error: `Overlap on square ${sq1}: occupied by both Black and Red.` };
  }

  const bCnt = popcnt(bp), rCnt = popcnt(rp);
  if (bCnt === 0 || rCnt === 0) {
    return { ok: false, error: `Each side needs 1–12 pieces (got Black: ${bCnt}, Red: ${rCnt}).` };
  }
  if (bCnt > 12) return { ok: false, error: `Black has ${bCnt} pieces (max 12 per side).` };
  if (rCnt > 12) return { ok: false, error: `Red has ${rCnt} pieces (max 12 per side).` };

  const promoErr = checkPromotionRowMen(bp, rp, kings);
  if (promoErr) return { ok: false, error: promoErr };

  return { ok: true, bp: bp >>> 0, rp: rp >>> 0, kings: kings >>> 0, side };
}

export function parseFEN(text) {
  const res = validateFEN(text);
  return res.ok ? { bp: res.bp, rp: res.rp, kings: res.kings, side: res.side } : null;
}

export function makeTelemetry(scoreCp = 0, evalKind = 'static') {
  return {
    depth: 0,
    targetDepth: 0,
    nodes: 0,
    qnodes: 0,
    nps: null,
    ms: 0,
    subMs: false,
    ttProbes: 0,
    ttOrderHits: 0,
    ttHits: 0,
    ttCutoffs: 0,
    cutoffs: 0,
    pvsResearches: 0,
    scoreCp,
    evalKind, // 'static' | 'search' | 'analysis' | 'terminal'
    usePvs: true,
    stoppedByTime: false,
  };
}

export function createInitialState() {
  const initCp = evaluate(INITIAL_BP, INITIAL_RP, 0, 0);
  const initTel = makeTelemetry(initCp, 'static');
  return {
    bp: INITIAL_BP,
    rp: INITIAL_RP,
    kings: 0,
    side: 0,              // 0 = Black, 1 = Red
    humanSide: 0,         // 0 = Black, 1 = Red
    flipped: false,
    depth: 6,
    thinkTimeMs: 1500,
    usePvs: true,         // PVS vs Alpha-Beta ablation toggle
    persistTT: true,      // Keep 1M-entry TT across moves within a game
    initialCounts: { b: 12, r: 12 },
    selectedSq: -1,
    multiJumpState: null, // { origSrc, curSq, capMask, path, isKing }
    lastMove: null,       // { src, dst, path }
    flashIllegalSq: -1,
    illegalHint: '',
    searching: false,
    searchMode: null,     // 'move' | 'analyze' | null
    searchTargetPly: 0,
    searchId: 0,
    searchRows: [],
    searchContext: 'Static eval (Start)',
    pvExpanded: false,
    latestBestMv: null,
    telemetry: initTel,
    ttStats: {
      capacity: TT_SIZE,
      occupied: 0,
      occupancyPct: 0,
      memoryMB: 19,
    },
    ttNote: '',
    ttClearedByBench: false,
    pendingSideSwitch: false,
    engineMenuOpen: false,
    hoverSq: -1,
    hoverMove: null,      // { src, dst, path, cap } hovered PV chip
    bbLayer: 'all',       // 'all' | 'b' | 'r' | 'k' | 'last'
    railTab: 'search',    // 'search' | 'position' | 'bits'
    history: [
      {
        bp: INITIAL_BP,
        rp: INITIAL_RP,
        kings: 0,
        side: 0,
        move: null,
        lastMove: null,
        bestMv: null,
        notation: 'Start',
        scoreCp: initCp,
        staticCp: initCp,
        searchRows: [],
        searchContext: 'Static eval (Start)',
        telemetry: { ...initTel },
        ttSnap: { occupied: 0, capacity: TT_SIZE },
      },
    ],
    viewPly: 0,
    viewMode: 'arena',    // 'arena' | 'benchmark'
    loadError: '',
    showShortcuts: false,
    flashTelemetry: false,
    benchmark: {
      running: false,
      progressText: '',
      data: null,
    },
    perft: {
      running: false,
      progressText: '',
      rows: null,
    },
  };
}
