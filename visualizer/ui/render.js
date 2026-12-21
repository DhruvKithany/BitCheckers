import { J_DST, J_MID, WIN_SCORE, genMoves, popcnt, rcToSq, sqCol, sqRow } from '../engine/checkers.js';
import { formatMoveNotation } from '../state.js';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function makeKingSVG() {
  return `<svg class="king-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
    <path d="M4 17.5h16M5 17.5L3.5 8.5l4.5 3.5L12 5.5l4 6.5 4.5-3.5L19 17.5z"/>
  </svg>`;
}

export function checkGameOutcome(bp, rp, kings, side) {
  if ((bp >>> 0) === 0) return 'Red wins: Black has no pieces';
  if ((rp >>> 0) === 0) return 'Black wins: Red has no pieces';
  if (genMoves(bp >>> 0, rp >>> 0, kings >>> 0, side, false).length === 0) {
    return side === 0 ? 'Red wins: no legal moves' : 'Black wins: no legal moves';
  }
  return '';
}

export function formatScoreCp(cp) {
  if (Math.abs(cp) >= 90000) return cp > 0 ? '+WIN' : '-WIN';
  const sign = cp > 0 ? '+' : '';
  return `${sign}${(cp / 100).toFixed(2)}`;
}

export function initDOMCache(dom) {
  dom.cells = [];
  dom.boardGrid.innerHTML = '';
  for (let i = 0; i < 64; i++) {
    const cell = document.createElement('div');
    cell.className = 'sq';
    cell.dataset.visIdx = String(i);
    dom.boardGrid.appendChild(cell);
    dom.cells.push(cell);
  }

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
  const isLiveAnalyzingThisPly = state.searching && state.searchMode === 'analyze' && state.searchTargetPly === state.viewPly;
  return {
    bp: snap.bp,
    rp: snap.rp,
    kings: snap.kings,
    side: snap.side,
    isReview,
    lastMove: isReview ? snap.lastMove : state.lastMove,
    searchRows: (isReview || isLiveAnalyzingThisPly) ? (isLiveAnalyzingThisPly ? state.searchRows : (snap.searchRows || [])) : state.searchRows,
    searchContext: (isReview || isLiveAnalyzingThisPly) ? (isLiveAnalyzingThisPly ? state.searchContext : (snap.searchContext || 'Static eval')) : state.searchContext,
    telemetry: (isReview || isLiveAnalyzingThisPly) ? (isLiveAnalyzingThisPly ? state.telemetry : (snap.telemetry || state.telemetry)) : state.telemetry,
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

function renderEvalHistory(svgEl, evalHistory, viewPly) {
  const w = 340, h = 68;
  const padL = 28, padR = 8, padT = 10, padB = 14;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const midY = padT + plotH / 2;

  if (!evalHistory || evalHistory.length === 0) {
    svgEl.innerHTML = '';
    return;
  }

  const MAX_CP = 600;
  const clampCp = cp => {
    if (cp >= 90000) return MAX_CP;
    if (cp <= -90000) return -MAX_CP;
    return Math.max(-MAX_CP, Math.min(MAX_CP, cp));
  };
  const toX = idx => evalHistory.length === 1 ? padL + plotW / 2 : padL + (idx / (evalHistory.length - 1)) * plotW;
  const toY = cp => midY - (clampCp(cp) / MAX_CP) * (plotH / 2);

  const pts = evalHistory.map((cp, idx) => `${toX(idx).toFixed(1)},${toY(cp).toFixed(1)}`).join(' ');
  const lastIdx = evalHistory.length - 1;
  const activeIdx = Math.min(Math.max(0, viewPly), lastIdx);
  const activeCp = evalHistory[activeIdx];
  const ax = toX(activeIdx);
  const ay = toY(activeCp);
  const dotColor = activeCp < 0 ? '#c94a3f' : '#eae7df';

  const maxPlyLabel = `Ply ${lastIdx}`;
  svgEl.innerHTML =
    `<line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="#1c1f25" stroke-width="1"/>` +
    `<line x1="${padL}" y1="${midY}" x2="${w - padR}" y2="${midY}" stroke="#2c313a" stroke-width="1" stroke-dasharray="3 3"/>` +
    `<line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="#1c1f25" stroke-width="1"/>` +
    `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${h - padB}" stroke="#262a32" stroke-width="1"/>` +
    `<text x="${padL - 4}" y="${padT + 3}" text-anchor="end" font-size="8" fill="#8b8f96">+6</text>` +
    `<text x="${padL - 4}" y="${midY + 3}" text-anchor="end" font-size="8" fill="#8b8f96">0</text>` +
    `<text x="${padL - 4}" y="${h - padB + 2}" text-anchor="end" font-size="8" fill="#c94a3f">-6</text>` +
    `<text x="${padL + 2}" y="${h - 2}" text-anchor="start" font-size="8" fill="#6f747d">0</text>` +
    `<text x="${w - padR}" y="${h - 2}" text-anchor="end" font-size="8" fill="#6f747d">${maxPlyLabel}</text>` +
    `<line x1="${ax.toFixed(1)}" y1="${padT}" x2="${ax.toFixed(1)}" y2="${h - padB}" stroke="rgba(234,231,223,0.22)" stroke-width="1"/>` +
    (evalHistory.length > 1
      ? `<polyline fill="none" stroke="#a8a39a" stroke-width="1.5" points="${pts}"/>`
      : '') +
    evalHistory.map((cp, idx) => {
      const cx = toX(idx).toFixed(1);
      const cy = toY(cp).toFixed(1);
      const c = cp < 0 ? '#c94a3f' : '#eae7df';
      return `<circle cx="${cx}" cy="${cy}" r="${idx === activeIdx ? 3.2 : 1.7}" fill="${c}" opacity="${idx === activeIdx ? 1 : 0.75}"/>`;
    }).join('') +
    `<circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="4.5" fill="none" stroke="${dotColor}" stroke-width="1" opacity="0.6"/>`;
}

function renderBenchmarkPanel(state, dom) {
  const b = state.benchmark;
  const p = state.perft;
  dom.btnRunBench.disabled = b.running || state.searching;
  dom.btnRunBench.textContent = b.running ? (b.progressText || 'Running...') : 'Run Browser Benchmark';
  dom.btnRunPerft.disabled = p.running || state.searching;
  dom.btnRunPerft.textContent = p.running ? (p.progressText || 'Running...') : 'Run Perft (D1–D7)';

  if (!b.data) {
    dom.benchSummary.textContent = 'Not run yet. Click "Run Browser Benchmark" to run 1 warmup + 5 timed runs per position (fixed depth, cold TT, median ms) and PVS vs Alpha-Beta ablation in this browser.';
    dom.benchBody.innerHTML = '<tr><td colspan="7" class="muted-cell">Click Run Browser Benchmark to measure live JS Web Worker throughput &amp; PVS ablation.</td></tr>';
  } else {
    const d = b.data;
    const nodeDeltaPct = d.totalAbNodes > 0 ? (((d.totalNodes - d.totalAbNodes) / d.totalAbNodes) * 100).toFixed(1) : '0.0';
    dom.benchSummary.innerHTML =
      `<strong>Browser JS Worker</strong> (${d.warmup} warmup, median of ${d.runs} runs, cold 1M TT): ` +
      `<strong>${(d.aggregateNps / 1e6).toFixed(2)}M NPS</strong> ` +
      `(${d.totalNodes.toLocaleString()} total nodes / ${d.totalMs.toFixed(2)} ms) · ` +
      `PVS vs Alpha-Beta: ${d.totalNodes.toLocaleString()} vs ${d.totalAbNodes.toLocaleString()} nodes (${nodeDeltaPct}%)`;

    dom.benchBody.innerHTML = d.results.map(r => {
      const diffPct = r.abNodes > 0 ? (((r.nodes - r.abNodes) / r.abNodes) * 100).toFixed(1) : '0.0';
      const npsStr = r.nps >= 1e6 ? `${(r.nps / 1e6).toFixed(2)}M/s` : `${(r.nps / 1e3).toFixed(0)}k/s`;
      const hitRate = r.ttProbes > 0 ? `${((r.ttOrderHits * 100) / r.ttProbes).toFixed(1)}%` : '0%';
      return `<tr>` +
        `<td>${r.name} (D${r.depth})</td>` +
        `<td>${r.nodes.toLocaleString()}</td>` +
        `<td>${r.abNodes.toLocaleString()} <span class="muted-sub">(${diffPct}%)</span></td>` +
        `<td>${r.ms.toFixed(2)} ms <span class="muted-sub">[${r.minMs.toFixed(1)}–${r.maxMs.toFixed(1)}]</span></td>` +
        `<td class="hl-cell">${npsStr}</td>` +
        `<td>${r.ttCutoffs.toLocaleString()} / ${r.cutoffs.toLocaleString()}</td>` +
        `<td>${r.ttOccupied.toLocaleString()} (${hitRate})</td>` +
        `</tr>`;
    }).join('');
  }

  if (!p.rows) {
    dom.perftBody.innerHTML = '<tr><td colspan="5" class="muted-cell">Click Run Perft to verify legal move-generation counts (D1–D7) against known English Draughts values.</td></tr>';
  } else {
    dom.perftBody.innerHTML = p.rows.map(r => {
      const npsStr = r.nps ? (r.nps >= 1e6 ? `${(r.nps / 1e6).toFixed(2)}M/s` : `${(r.nps / 1e3).toFixed(0)}k/s`) : '<0.5ms floor';
      return `<tr>` +
        `<td>D${r.depth}</td>` +
        `<td>${r.nodes.toLocaleString()}</td>` +
        `<td>${r.expected.toLocaleString()}</td>` +
        `<td>${r.ms.toFixed(2)} ms · ${npsStr}</td>` +
        `<td class="${r.pass ? 'pass-cell' : 'fail-cell'}">${r.pass ? 'PASS' : 'FAIL'}</td>` +
        `</tr>`;
    }).join('');
  }
}

export function render(state, dom) {
  const snap = getDisplaySnapshot(state);
  const { bp, rp, kings, side, isReview, lastMove, searchRows, searchContext, telemetry } = snap;

  // Single source of truth for game outcome
  const snapOutcome = checkGameOutcome(bp, rp, kings, side);
  const liveOutcome = checkGameOutcome(state.bp, state.rp, state.kings, state.side);
  const interactive = !isReview && !snapOutcome && !state.searching && side === state.humanSide;

  const legal = interactive ? genMoves(bp, rp, kings, side, false) : [];
  const mustCap = legal.length > 0 && legal[0].cap !== 0;
  const capSources = new Set(mustCap ? legal.map(m => m.src) : []);

  const contSteps = state.multiJumpState ? getContinuationDests(state, snap) : null;
  const hintMap = new Map();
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

  // View mode (Arena vs Benchmark & Perft)
  const isBenchView = state.viewMode === 'benchmark';
  dom.workspaceArena.hidden = isBenchView;
  dom.benchmarkView.hidden = !isBenchView;
  dom.btnViewArena.classList.toggle('is-tab-active', !isBenchView);
  dom.btnViewBench.classList.toggle('is-tab-active', isBenchView);

  // Top bar & engine controls
  dom.btnSide.textContent = `Side: ${state.humanSide === 0 ? 'Black' : 'Red'}`;
  dom.btnSearchMode.textContent = state.usePvs ? 'Mode: PVS' : 'Mode: Alpha-Beta';
  dom.btnSearchMode.classList.toggle('is-ab', !state.usePvs);
  dom.btnTtMode.textContent = state.persistTT ? 'TT: Keep' : 'TT: Fresh';
  dom.btnStop.disabled = !state.searching;
  dom.btnUndo.disabled = state.searching || state.history.length <= 1;
  dom.btnAnalyze.disabled = state.searching || Boolean(snapOutcome);
  dom.depthSelect.value = String(state.depth);
  dom.timeSelect.value = String(state.thinkTimeMs);

  // Single-source status + end banner
  const sideLabel = side === 0 ? 'Black' : 'Red';
  let headerStatus = `${sideLabel} to move`;
  if (isReview) {
    headerStatus = `Reviewing ply ${state.viewPly}/${state.history.length - 1} · ${snapOutcome || `${sideLabel} to move`}`;
  } else if (snapOutcome) {
    headerStatus = snapOutcome;
  } else if (state.searching) {
    headerStatus = state.searchMode === 'analyze'
      ? `Analyzing (${state.usePvs ? 'PVS' : 'AB'})...`
      : `Searching (${state.usePvs ? 'PVS' : 'AB'})...`;
  } else if (state.illegalHint) {
    headerStatus = state.illegalHint;
  } else if (mustCap && interactive) {
    headerStatus = `${sideLabel} to move · Capture required`;
  }

  dom.statusText.textContent = headerStatus;
  dom.statusText.classList.toggle('is-alert', Boolean(state.illegalHint || (mustCap && interactive && !state.searching)));
  dom.statusText.classList.toggle('is-gameover', Boolean(snapOutcome && !isReview));

  const showBanner = Boolean(snapOutcome);
  dom.endBanner.hidden = !showBanner;
  dom.endBanner.textContent = snapOutcome;

  // Board illegal/info micro-hint line
  if (state.illegalHint) {
    dom.boardNote.textContent = state.illegalHint;
    dom.boardNote.classList.add('is-warn');
  } else if (snapOutcome && !isReview) {
    dom.boardNote.textContent = `${snapOutcome} — New Game (N) or Undo (U).`;
    dom.boardNote.classList.remove('is-warn');
  } else if (state.multiJumpState) {
    dom.boardNote.textContent = 'Multi-jump in progress — complete jump sequence with active piece.';
    dom.boardNote.classList.remove('is-warn');
  } else if (mustCap && interactive) {
    dom.boardNote.textContent = 'Mandatory capture — select a crimson-outlined piece.';
    dom.boardNote.classList.remove('is-warn');
  } else if (isReview) {
    dom.boardNote.textContent = `Viewing ply ${state.viewPly} of ${state.history.length - 1} (read-only). Click Resume or Analyze.`;
    dom.boardNote.classList.remove('is-warn');
  } else {
    dom.boardNote.textContent = `${sideLabel} to move · ${state.usePvs ? 'PVS' : 'Alpha-Beta'} · ${state.persistTT ? 'Persistent 1M TT' : 'Fresh TT per search'}`;
    dom.boardNote.classList.remove('is-warn');
  }

  dom.btnResume.hidden = !isReview;
  dom.btnRevStart.disabled = state.viewPly <= 0;
  dom.btnRevPrev.disabled = state.viewPly <= 0;
  dom.btnRevNext.disabled = state.viewPly >= state.history.length - 1;
  dom.btnRevEnd.disabled = state.viewPly >= state.history.length - 1;

  // Coordinates around board
  const filesOrder = state.flipped ? [...FILES].reverse() : FILES;
  const ranksOrder = state.flipped ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
  dom.filesTop.innerHTML = filesOrder.map(f => `<span>${f}</span>`).join('');
  dom.filesBot.innerHTML = filesOrder.map(f => `<span>${f}</span>`).join('');
  dom.ranksLeft.innerHTML = ranksOrder.map(r => `<span>${r}</span>`).join('');
  dom.ranksRight.innerHTML = ranksOrder.map(r => `<span>${r}</span>`).join('');

  // Compute live display bitboards (including in-progress multi-jump state!)
  let dispBp = bp >>> 0;
  let dispRp = rp >>> 0;
  let dispKings = kings >>> 0;
  if (state.multiJumpState) {
    const srcM = (1 << state.multiJumpState.origSrc) >>> 0;
    const curM = (1 << state.multiJumpState.curSq) >>> 0;
    const capM = state.multiJumpState.capMask >>> 0;
    if (side === 0) {
      dispBp = ((dispBp & ~srcM) | curM) >>> 0;
      dispRp = (dispRp & ~capM) >>> 0;
    } else {
      dispRp = ((dispRp & ~srcM) | curM) >>> 0;
      dispBp = (dispBp & ~capM) >>> 0;
    }
    dispKings = (dispKings & ~(srcM | capM)) >>> 0;
    if (state.multiJumpState.isKing) dispKings = (dispKings | curM) >>> 0;
  }

  // Unambiguous piece & lost counts aligned with board orientation & live multi-jump state
  const bCount = popcnt(dispBp);
  const rCount = popcnt(dispRp);
  const bLost = Math.max(0, state.initialCounts.b - bCount);
  const rLost = Math.max(0, state.initialCounts.r - rCount);
  const redText = `<span class="side-dot dot-r"></span>Red: ${rCount} on board · Red lost × ${rLost}`;
  const blackText = `<span class="side-dot dot-b"></span>Black: ${bCount} on board · Black lost × ${bLost}`;
  if (!state.flipped) {
    dom.capTop.innerHTML = redText;
    dom.capBot.innerHTML = blackText;
  } else {
    dom.capTop.innerHTML = blackText;
    dom.capBot.innerHTML = redText;
  }

  // Diff-update 64 squares
  const activeCur = state.multiJumpState ? state.multiJumpState.curSq : -1;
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
    const hasB = (dispBp & m) !== 0;
    const hasR = (dispRp & m) !== 0;
    const isK = (dispKings & m) !== 0;

    const isSelected = sq === state.selectedSq || sq === activeCur;
    const isLast = lastMove && (sq === lastMove.src || sq === lastMove.dst);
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
    dom.pathSvg.innerHTML = `<polyline fill="none" stroke="#eae7df" stroke-width="0.7" stroke-dasharray="1.4 1.2" points="${pts}"/>`;
  } else {
    dom.pathSvg.innerHTML = '';
  }

  // Move list (Black | Red)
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

  // Load FEN inline validation error
  if (state.loadError) {
    dom.loadError.hidden = false;
    dom.loadError.textContent = state.loadError;
    dom.loadInput.classList.add('is-invalid');
  } else {
    dom.loadError.hidden = true;
    dom.loadError.textContent = '';
    dom.loadInput.classList.remove('is-invalid');
  }

  // Eval bar (integrated along board edge + numeric badge)
  const cp = telemetry.scoreCp || 0;
  const scoreText = formatScoreCp(cp);
  const evalTag = telemetry.evalKind === 'static' ? 'Static' : telemetry.evalKind === 'terminal' ? 'Mate' : `D${telemetry.depth || state.depth}`;
  dom.evalLabel.textContent = `${scoreText} (${evalTag})`;
  dom.boardEvalVal.textContent = scoreText;
  dom.boardEvalKind.textContent = evalTag;

  const pct = Math.max(4, Math.min(96, 50 + (cp / 450) * 46));
  dom.boardEvalEdge.classList.toggle('is-flipped', state.flipped);
  dom.boardEvalFill.style.height = `${pct.toFixed(1)}%`;

  // Iterative Deepening table
  dom.searchCtxLabel.textContent = searchContext || 'Static eval';
  dom.btnTogglePvWrap.textContent = state.pvExpanded ? 'Compact PV' : 'Expand PV';
  dom.searchTable.classList.toggle('pv-expanded', state.pvExpanded);

  if (!searchRows || searchRows.length === 0) {
    const emptyMsg = telemetry.evalKind === 'terminal'
      ? 'Terminal position (0 legal replies)'
      : 'Static eval only — move or click Analyze';
    dom.searchBody.innerHTML = `<tr><td colspan="6" class="muted-cell">${emptyMsg}</td></tr>`;
  } else {
    dom.searchBody.innerHTML = searchRows.map((row, idx) => {
      const isLastRow = idx === searchRows.length - 1;
      const pvMoves = row.pv || [];
      const pvStr = pvMoves.map(formatMoveNotation).join(' ');
      const scStr = formatScoreCp(row.score);
      const iterNodesStr = (row.iterNodes ?? row.nodes).toLocaleString();
      const cumNodesStr = row.nodes.toLocaleString();
      const timeStr = row.ms < 0.5 ? '<0.5ms' : `${row.ms.toFixed(1)}ms`;
      const tag = row.pvSource && row.pvSource !== 'PV' ? ` <span class="pv-tag">[${row.pvSource}]</span>` : '';
      return `<tr class="${isLastRow ? 'is-latest' : ''}">` +
        `<td>${row.depth}</td>` +
        `<td class="${row.score < 0 ? 'score-red' : 'score-blk'}">${scStr}</td>` +
        `<td>${iterNodesStr}</td>` +
        `<td>${cumNodesStr}</td>` +
        `<td>${timeStr}</td>` +
        `<td class="pv-cell" title="${pvStr}${row.pvSource ? ` (${row.pvSource})` : ''}">${pvStr || '—'}${tag}</td>` +
        `</tr>`;
    }).join('');
  }

  // Telemetry & 1M TT Ledger
  const t = telemetry;
  const hasSearch = t.nodes > 0;
  const ttHitRate = t.ttProbes > 0 ? ((t.ttOrderHits * 100) / t.ttProbes).toFixed(1) : '0.0';
  dom.telNodes.textContent = hasSearch ? `${t.nodes.toLocaleString()} (${t.qnodes?.toLocaleString() || 0} q)` : '—';
  dom.telNps.textContent = hasSearch ? (t.subMs || t.nps == null ? '<0.5ms timer floor' : `${(t.nps / 1000).toFixed(1)}k/s`) : '—';
  dom.telTime.textContent = hasSearch ? (t.ms < 0.5 ? '<0.5 ms' : `${t.ms.toFixed(1)} ms`) : '—';
  dom.telTtStats.textContent = hasSearch
    ? `${t.ttOrderHits.toLocaleString()} (${ttHitRate}%) · ${t.ttCutoffs.toLocaleString()} cut / ${t.ttProbes.toLocaleString()}`
    : '—';
  dom.telCutoffs.textContent = hasSearch
    ? `${t.cutoffs.toLocaleString()} β (${t.usePvs ? `${t.pvsResearches || 0} PVS re-search` : 'AB full-window'})`
    : '—';
  const ttS = state.ttStats;
  dom.telTtOcc.textContent = `${ttS.occupied.toLocaleString()} / ${ttS.capacity.toLocaleString()} (${ttS.occupancyPct.toFixed(2)}%)`;
  dom.telemetryTable.classList.toggle('is-flash', state.flashTelemetry);

  // Eval History chart
  renderEvalHistory(dom.sparklineSvg, state.evalHistory, state.viewPly);

  // Live 8x4 Bitboard Inspector (reflects multi-jump state!)
  dom.bbJumpBadge.hidden = !state.multiJumpState;
  dom.bbHex_b.textContent = `0x${(dispBp >>> 0).toString(16).padStart(8, '0')}`;
  dom.bbHex_r.textContent = `0x${(dispRp >>> 0).toString(16).padStart(8, '0')}`;
  dom.bbHex_k.textContent = `0x${(dispKings >>> 0).toString(16).padStart(8, '0')}`;
  for (let sq = 0; sq < 32; sq++) {
    const m = (1 << sq) >>> 0;
    dom.bbCells.b[sq].classList.toggle('on-b', (dispBp & m) !== 0);
    dom.bbCells.r[sq].classList.toggle('on-r', (dispRp & m) !== 0);
    dom.bbCells.k[sq].classList.toggle('on-k', (dispKings & m) !== 0);
  }

  // Benchmark & Perft view
  renderBenchmarkPanel(state, dom);

  // Responsive mobile tabs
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
