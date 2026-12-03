import { J_DST, J_MID, genMoves, popcnt, rcToSq, sqCol, sqRow } from '../engine/checkers.js';
import { formatMoveNotation } from '../state.js';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function makeKingSVG() {
  return `<svg class="king-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <path d="M4 17h16M5 17L3.5 8l4.5 3.5L12 6l4 5.5L20.5 8L19 17z"/>
  </svg>`;
}

export function initDOMCache(dom) {
  // Build 64 board squares once
  dom.cells = [];
  dom.boardGrid.innerHTML = '';
  for (let i = 0; i < 64; i++) {
    const cell = document.createElement('div');
    cell.className = 'sq';
    cell.dataset.visIdx = String(i);
    dom.boardGrid.appendChild(cell);
    dom.cells.push(cell);
  }

  // Build three 8x4 bitboard inspector grids once
  dom.bbCells = { b: [], r: [], k: [] };
  for (const key of ['b', 'r', 'k']) {
    const container = dom[`bbGrid_${key}`];
    container.innerHTML = '';
    for (let sq = 0; sq < 32; sq++) {
      const bitEl = document.createElement('div');
      bitEl.className = 'bb-bit';
      bitEl.title = `bit ${sq} · sq ${sq + 1}`;
      container.appendChild(bitEl);
      dom.bbCells[key].push(bitEl);
    }
  }
}

export function getDisplaySnapshot(state) {
  const snap = state.history[state.viewPly] || state.history[state.history.length - 1];
  const isReview = state.viewPly < state.history.length - 1;
  return {
    bp: snap.bp,
    rp: snap.rp,
    kings: snap.kings,
    side: snap.side,
    isReview,
  };
}

export function getContinuationDests(state, snap) {
  if (!state.multiJumpState) return null;
  const { curSq, capMask, isKing } = state.multiJumpState;
  const opp = snap.side === 0 ? snap.rp : snap.bp;
  const occWo = ((snap.bp | snap.rp) & ~((1 << state.multiJumpState.origSrc) >>> 0)) >>> 0;
  const dStart = (isKing || snap.side === 0) ? 0 : 2;
  const dEnd = (isKing || snap.side === 1) ? 4 : 2;
  const steps = [];
  for (let d = dStart; d < dEnd; d++) {
    const mid = J_MID[curSq][d], dst = J_DST[curSq][d];
    if (mid < 0 || dst < 0) continue;
    const midM = (1 << mid) >>> 0, dstM = (1 << dst) >>> 0;
    if ((opp & midM) && !(capMask & midM) && !(occWo & dstM)) {
      steps.push({ mid, dst, midM });
    }
  }
  return steps;
}

function renderSparkline(svgEl, evalHistory) {
  const w = 300, h = 46;
  const midY = h / 2;
  if (!evalHistory || evalHistory.length === 0) return;

  const clampCp = cp => Math.max(-500, Math.min(500, cp));
  const pts = evalHistory.map((cp, idx) => {
    const x = evalHistory.length === 1 ? w / 2 : (idx / (evalHistory.length - 1)) * (w - 8) + 4;
    const y = midY - (clampCp(cp) / 500) * (midY - 5);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  const last = evalHistory[evalHistory.length - 1];
  const lx = evalHistory.length === 1 ? w / 2 : (w - 4);
  const ly = midY - (clampCp(last) / 500) * (midY - 5);

  svgEl.innerHTML =
    `<line x1="0" y1="${midY}" x2="${w}" y2="${midY}" stroke="#262b31" stroke-width="1" stroke-dasharray="3 3"/>` +
    `<polyline fill="none" stroke="#4aa8d8" stroke-width="1" points="${pts}"/>` +
    `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="2" fill="#4aa8d8"/>`;
}

export function render(state, dom) {
  const snap = getDisplaySnapshot(state);
  const { bp, rp, kings, side, isReview } = snap;
  const interactive = !isReview && !state.gameOverText && !state.searching && side === state.humanSide;

  const legal = interactive ? genMoves(bp, rp, kings, side, false) : [];
  const mustCap = legal.length > 0 && legal[0].cap !== 0;
  const capSources = new Set(mustCap ? legal.map(m => m.src) : []);

  const contSteps = state.multiJumpState ? getContinuationDests(state, snap) : null;
  const hintMap = new Map(); // sq -> 'quiet' | 'cap'
  if (contSteps) {
    for (const s of contSteps) hintMap.set(s.dst, 'cap');
  } else if (state.selectedSq >= 0) {
    for (const m of legal) {
      if (m.src === state.selectedSq) {
        const firstDst = (m.cap && m.path && m.path.length > 0) ? m.path[0] : m.dst;
        hintMap.set(firstDst, m.cap ? 'cap' : 'quiet');
      }
    }
  }

  // Top bar & status
  dom.btnSide.textContent = `Side: ${state.humanSide === 0 ? 'Black' : 'Red'}`;
  dom.btnStop.disabled = !state.searching;
  dom.btnUndo.disabled = state.searching || state.history.length <= 1;
  dom.depthSelect.value = String(state.depth);
  dom.timeSelect.value = String(state.thinkTimeMs);

  let status = state.statusText;
  if (isReview) status = `Reviewing ply ${state.viewPly}/${state.history.length - 1}`;
  else if (state.searching) status = 'Searching...';
  else if (mustCap && interactive) status = 'Capture required';
  dom.statusText.textContent = status;
  dom.statusText.classList.toggle('is-alert', mustCap && interactive && !state.searching);

  // Game-over inline banner
  if (state.gameOverText) {
    dom.endBanner.hidden = false;
    dom.endBanner.textContent = state.gameOverText;
  } else {
    dom.endBanner.hidden = true;
  }

  // Review resume bar
  dom.btnResume.hidden = !isReview;

  // Coordinates around board
  const filesOrder = state.flipped ? [...FILES].reverse() : FILES;
  const ranksOrder = state.flipped ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
  dom.filesTop.innerHTML = filesOrder.map(f => `<span>${f}</span>`).join('');
  dom.filesBot.innerHTML = filesOrder.map(f => `<span>${f}</span>`).join('');
  dom.ranksLeft.innerHTML = ranksOrder.map(r => `<span>${r}</span>`).join('');
  dom.ranksRight.innerHTML = ranksOrder.map(r => `<span>${r}</span>`).join('');

  // Captured piece counts (top = opponent from viewer's perspective, bottom = bottom side)
  const bLost = 12 - popcnt(bp);
  const rLost = 12 - popcnt(rp);
  if (!state.flipped) {
    dom.capTop.textContent = bLost > 0 ? `Black captured x ${bLost}` : 'Black captured x 0';
    dom.capBot.textContent = rLost > 0 ? `Red captured x ${rLost}` : 'Red captured x 0';
  } else {
    dom.capTop.textContent = rLost > 0 ? `Red captured x ${rLost}` : 'Red captured x 0';
    dom.capBot.textContent = bLost > 0 ? `Black captured x ${bLost}` : 'Black captured x 0';
  }

  // Multi-jump partial display overlay pieces
  const activeSrc = state.multiJumpState ? state.multiJumpState.origSrc : -1;
  const activeCur = state.multiJumpState ? state.multiJumpState.curSq : -1;
  const activeCapMask = state.multiJumpState ? state.multiJumpState.capMask : 0;

  // Diff-update 64 squares
  for (let vis = 0; vis < 64; vis++) {
    const vr = (vis / 8) | 0;
    const vc = vis % 8;
    const r = state.flipped ? (7 - vr) : vr;
    const c = state.flipped ? (7 - vc) : vc;
    const sq = rcToSq(r, c);
    const cell = dom.cells[vis];

    if (sq < 0) {
      if (cell.dataset.sq !== '-1') {
        cell.className = 'sq sq-light';
        cell.dataset.sq = '-1';
        cell.removeAttribute('aria-label');
        cell.innerHTML = '';
      }
      continue;
    }

    const m = (1 << sq) >>> 0;
    let hasB = (bp & m) !== 0;
    let hasR = (rp & m) !== 0;
    let isK = (kings & m) !== 0;

    // Reflect in-progress multi-jump visually without mutating engine board yet
    if (state.multiJumpState) {
      if (sq === activeSrc) { hasB = false; hasR = false; isK = false; }
      if (activeCapMask & m) { hasB = false; hasR = false; isK = false; }
      if (sq === activeCur) {
        hasB = side === 0;
        hasR = side === 1;
        isK = state.multiJumpState.isKing;
      }
    }

    const isSelected = sq === state.selectedSq || sq === activeCur;
    const isLast = state.lastMove && (sq === state.lastMove.src || sq === state.lastMove.dst);
    const isMustCapSrc = capSources.has(sq) && !state.multiJumpState;
    const hintType = hintMap.get(sq) || '';
    const isIllegalFlash = sq === state.flashIllegalSq;

    const cls = [
      'sq',
      'sq-dark',
      isSelected ? 'is-selected' : '',
      isLast ? 'is-last' : '',
      isMustCapSrc ? 'is-cap-req' : '',
      isIllegalFlash ? 'is-illegal' : '',
    ].filter(Boolean).join(' ');

    if (cell.className !== cls) cell.className = cls;
    cell.dataset.sq = String(sq);

    const pieceKey = hasB ? (isK ? 'B' : 'b') : hasR ? (isK ? 'R' : 'r') : '';
    const selectable = interactive && ((side === 0 && hasB) || (side === 1 && hasR)) && legal.some(mv => mv.src === sq);
    const pieceLabel = pieceKey === 'b' ? 'black man' : pieceKey === 'B' ? 'black king' : pieceKey === 'r' ? 'red man' : pieceKey === 'R' ? 'red king' : 'empty';
    const aria = `square ${sq + 1}, ${pieceLabel}${selectable ? ', selectable' : ''}${hintType ? ', legal destination' : ''}`;
    if (cell.getAttribute('aria-label') !== aria) cell.setAttribute('aria-label', aria);

    const renderSig = `${sq}|${pieceKey}|${hintType}`;
    if (cell.dataset.sig !== renderSig) {
      cell.dataset.sig = renderSig;
      let html = `<span class="sq-num" aria-hidden="true">${sq + 1}</span>`;
      if (pieceKey) {
        const pSide = (pieceKey === 'b' || pieceKey === 'B') ? 'piece-b' : 'piece-r';
        html += `<div class="piece ${pSide}${isK ? ' piece-k' : ''}" data-sq="${sq}">${isK ? makeKingSVG() : ''}</div>`;
      }
      if (hintType === 'quiet') html += `<span class="hint-dot" aria-hidden="true"></span>`;
      else if (hintType === 'cap') html += `<span class="hint-ring" aria-hidden="true"></span>`;
      cell.innerHTML = html;
    }
  }

  // Multi-jump partial path SVG line
  if (state.multiJumpState && state.multiJumpState.path.length > 0) {
    const pts = [state.multiJumpState.origSrc, ...state.multiJumpState.path].map(sq => {
      const r = sqRow(sq), c = sqCol(sq);
      const vr = state.flipped ? (7 - r) : r;
      const vc = state.flipped ? (7 - c) : c;
      return `${(vc + 0.5) * 12.5},${(vr + 0.5) * 12.5}`;
    }).join(' ');
    dom.pathSvg.innerHTML = `<polyline fill="none" stroke="#4aa8d8" stroke-width="0.6" stroke-dasharray="1.4 1.2" points="${pts}"/>`;
  } else {
    dom.pathSvg.innerHTML = '';
  }

  // Move list (two columns: Black | Red)
  const moveRows = [];
  for (let i = 1; i < state.history.length; i += 2) {
    const mNum = ((i - 1) >> 1) + 1;
    const bEntry = state.history[i];
    const rEntry = state.history[i + 1];
    const bAct = state.viewPly === i ? ' is-active' : '';
    const rAct = rEntry && state.viewPly === i + 1 ? ' is-active' : '';
    moveRows.push(
      `<div class="mv-row">` +
      `<span class="mv-num">${mNum}.</span>` +
      `<button type="button" class="mv-btn${bAct}" data-ply="${i}">${bEntry.notation}</button>` +
      (rEntry ? `<button type="button" class="mv-btn${rAct}" data-ply="${i + 1}">${rEntry.notation}</button>` : `<span class="mv-empty"></span>`) +
      `</div>`
    );
  }
  dom.moveList.innerHTML = moveRows.length ? moveRows.join('') : '<div class="mv-empty-msg">No moves yet</div>';

  // Eval bar (relative to Black: + = Black better)
  const cp = state.telemetry.scoreCp;
  const pawnVal = (cp / 100);
  const sign = cp > 0 ? '+' : '';
  dom.evalLabel.textContent = Math.abs(cp) >= 90000 ? (cp > 0 ? '+WIN' : '-WIN') : `${sign}${pawnVal.toFixed(2)}`;
  const pct = Math.max(4, Math.min(96, 50 + (cp / 400) * 46));
  dom.evalFill.style.width = `${pct.toFixed(1)}%`;

  // Iterative deepening search table
  if (state.searchRows.length === 0) {
    dom.searchBody.innerHTML = '<tr><td colspan="5" class="muted-cell">Waiting for search</td></tr>';
  } else {
    dom.searchBody.innerHTML = state.searchRows.map((row, idx) => {
      const isLastRow = idx === state.searchRows.length - 1;
      const pvStr = (row.pv || []).map(formatMoveNotation).join(' ');
      const scStr = Math.abs(row.score) >= 90000 ? (row.score > 0 ? '+WIN' : '-WIN') : `${row.score >= 0 ? '+' : ''}${(row.score / 100).toFixed(2)}`;
      return `<tr class="${isLastRow ? 'is-latest' : ''}">` +
        `<td>${row.depth}</td>` +
        `<td>${scStr}</td>` +
        `<td>${row.nodes.toLocaleString()}</td>` +
        `<td>${row.ms.toFixed(1)}ms</td>` +
        `<td class="pv-cell" title="${pvStr}">${pvStr || '—'}</td>` +
        `</tr>`;
    }).join('');
  }

  // Telemetry dense table (only exposed metrics)
  const t = state.telemetry;
  dom.telNodes.textContent = t.nodes ? t.nodes.toLocaleString() : '—';
  dom.telNps.textContent = t.nps ? `${(t.nps / 1000).toFixed(1)}k/s` : '—';
  dom.telTime.textContent = t.ms ? `${t.ms.toFixed(1)} ms` : '—';
  dom.telTtHits.textContent = t.nodes ? t.ttHits.toLocaleString() : '—';
  dom.telCutoffs.textContent = t.nodes ? t.cutoffs.toLocaleString() : '—';
  dom.telemetryTable.classList.toggle('is-flash', state.flashTelemetry);

  // Sparkline
  renderSparkline(dom.sparklineSvg, state.evalHistory);

  // Three 8x4 Bitboard Inspector grids
  dom.bbHex_b.textContent = `0x${(bp >>> 0).toString(16).padStart(8, '0')}`;
  dom.bbHex_r.textContent = `0x${(rp >>> 0).toString(16).padStart(8, '0')}`;
  dom.bbHex_k.textContent = `0x${(kings >>> 0).toString(16).padStart(8, '0')}`;
  for (let sq = 0; sq < 32; sq++) {
    const m = (1 << sq) >>> 0;
    dom.bbCells.b[sq].classList.toggle('on-b', (bp & m) !== 0);
    dom.bbCells.r[sq].classList.toggle('on-r', (rp & m) !== 0);
    dom.bbCells.k[sq].classList.toggle('on-k', (kings & m) !== 0);
  }

  // Mobile tabs
  dom.panelLeft.classList.toggle('mob-active', state.activeTab === 'moves');
  dom.panelRight.classList.toggle('mob-active', state.activeTab === 'search' || state.activeTab === 'bitboards');
  dom.secSearch.classList.toggle('mob-hide', state.activeTab !== 'search');
  dom.secBitboards.classList.toggle('mob-hide', state.activeTab !== 'bitboards');
  for (const btn of dom.mobTabBtns) {
    btn.classList.toggle('is-active', btn.dataset.tab === state.activeTab);
  }

  dom.shortcutSheet.hidden = !state.showShortcuts;
  dom.loadBoxWrap.hidden = !state.showLoadBox;
}
