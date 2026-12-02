// Single plain state object + notation / FEN helpers for BitCheckers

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

export function parseFEN(text) {
  const s = text.trim();
  // Support 32-char compact format (e.g. "rrrrrrrrrrrr........bbbbbbbbbbbb") OR PDN/FEN "B:W1,2...:B21,22..."
  if (/^[.bBrR]{32}$/.test(s)) {
    let bp = 0, rp = 0, kings = 0;
    for (let i = 0; i < 32; i++) {
      const m = (1 << i) >>> 0;
      if (s[i] === 'b') bp |= m;
      else if (s[i] === 'B') { bp |= m; kings |= m; }
      else if (s[i] === 'r') rp |= m;
      else if (s[i] === 'R') { rp |= m; kings |= m; }
    }
    return { bp: bp >>> 0, rp: rp >>> 0, kings: kings >>> 0, side: 0 };
  }
  const m = s.match(/^([BW]):(?:W([^:]*))?:(?:B([^:]*))?$/i);
  if (!m) return null;
  let bp = 0, rp = 0, kings = 0;
  const side = m[1].toUpperCase() === 'B' ? 0 : 1;
  const addList = (str, isBlack) => {
    if (!str) return;
    for (const part of str.split(',')) {
      const t = part.trim();
      if (!t) continue;
      const isK = t[0].toUpperCase() === 'K';
      const num = parseInt(isK ? t.slice(1) : t, 10);
      if (isNaN(num) || num < 1 || num > 32) continue;
      const mask = (1 << (num - 1)) >>> 0;
      if (isBlack) bp |= mask;
      else rp |= mask;
      if (isK) kings |= mask;
    }
  };
  addList(m[2], false);
  addList(m[3], true);
  return { bp: bp >>> 0, rp: rp >>> 0, kings: kings >>> 0, side };
}

export const INITIAL_BP = 0xFFF00000 >>> 0;
export const INITIAL_RP = 0x00000FFF >>> 0;

export function createInitialState() {
  return {
    bp: INITIAL_BP,
    rp: INITIAL_RP,
    kings: 0,
    side: 0,              // 0 = Black, 1 = Red
    humanSide: 0,         // 0 = Black, 1 = Red
    flipped: false,
    depth: 6,
    thinkTimeMs: 1500,
    selectedSq: -1,
    multiJumpState: null, // { origSrc, curSq, capMask, path, isKing } when stepping multi-jump
    lastMove: null,       // { src, dst, path }
    flashIllegalSq: -1,
    searching: false,
    searchId: 0,
    searchRows: [],
    latestBestMv: null,
    telemetry: {
      nodes: 0,
      nps: 0,
      ms: 0,
      ttHits: 0,
      cutoffs: 0,
      scoreCp: 0,         // always relative to Black (+ = Black better)
    },
    evalHistory: [0],     // one centipawn point per ply (relative to Black)
    history: [            // snapshots for move list & review
      { bp: INITIAL_BP, rp: INITIAL_RP, kings: 0, side: 0, move: null, notation: 'Start', scoreCp: 0 }
    ],
    viewPly: 0,           // index into history (review mode when viewPly < history.length - 1)
    gameOverText: '',
    statusText: 'Black to move',
    activeTab: 'moves',   // mobile tabs: moves | search | bitboards
    showShortcuts: false,
    showLoadBox: false,
    flashTelemetry: false,
  };
}
