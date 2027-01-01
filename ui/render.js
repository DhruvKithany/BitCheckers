import { J_DST, J_MID, computeHash, genMoves, popcnt, rcToSq, sqCol, sqRow } from '../engine/checkers.js';
import { formatMoveNotation } from '../state.js';

const NATIVE_REF_NPS = {
  opening_d8: 4227478,
  midgame_d9: 3670279,
  endgame_d12: 4503551,
  aggregate: 3904091,
};

function makeCrownSVG() {
  return `<svg class="crown-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
    <path d="M4.5 18h15M5 17.5L3.8 8.5l4.4 3.4L12 5.8l3.8 6.1 4.4-3.4L19 17.5"/>
  </svg>`;
}

export function checkGameOutcome(bp, rp, kings, side) {
  if ((bp >>> 0) === 0) return 'Red wins · Black out of pieces';
  if ((rp >>> 0) === 0) return 'Black wins · Red out of pieces';
  if (genMoves(bp >>> 0, rp >>> 0, kings >>> 0, side, false).length === 0) {
    return side === 0 ? 'Red wins · no legal moves' : 'Black wins · no legal moves';
  }
  return '';
}

export function formatScoreCp(cp) {
  if (Math.abs(cp) >= 90000) return cp > 0 ? '+WIN' : '−WIN';
  const abs = Math.abs(cp) / 100;
  const sign = cp > 0 ? '+' : cp < 0 ? '−' : '';
  return `${sign}${abs.toFixed(2)}`;
}

function fmtMs(ms) {
  if (ms == null || ms < 0.5) return '<1 ms';
  if (ms < 10) return `${ms.toFixed(1)} ms`;
  return `${Math.round(ms)} ms`;
}

function fmtNps(nps) {
  if (nps == null || nps <= 0) return '—';
  if (nps >= 1e6) return `${(nps / 1e6).toFixed(2)}M/s`;
  return `${Math.round(nps / 1e3)}k/s`;
}

function fmtPct(val) {
  const r = Math.round(val * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(1)}%`;
}

function toHex8(x) {
  return `0x${(x >>> 0).toString(16).padStart(8, '0')}`;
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

  // Actual 8x4 staggered checkerboard geometry inside Bits inspector
  dom.bitCells = [];
  dom.bitsBoard.innerHTML = '';
  for (let i = 0; i < 64; i++) {
    const sqEl = document.createElement('div');
    sqEl.className = 'bit-sq';
    sqEl.dataset.visIdx = String(i);
    dom.bitsBoard.appendChild(sqEl);
    dom.bitCells.push(sqEl);
  }
}

export function getDisplaySnapshot(state) {
  const idx = Math.max(0, Math.min(state.history.length - 1, state.viewPly));
  const snap = state.history[idx];
  const isReview = idx < state.history.length - 1;
  const isLiveAnalyzingThisPly = state.searching && state.searchMode === 'analyze' && state.searchTargetPly === idx;
  const useLive = isLiveAnalyzingThisPly || (!isReview && state.searching && state.searchMode === 'move');

  return {
    ply: idx,
    bp: snap.bp,
    rp: snap.rp,
    kings: snap.kings,
    side: snap.side,
    isReview,
    lastMove: snap.lastMove || null,
    bestMv: useLive ? state.latestBestMv : (snap.bestMv || null),
    searchRows: useLive ? state.searchRows : (snap.searchRows || []),
    searchContext: useLive ? state.searchContext : (snap.searchContext || 'Static eval'),
    telemetry: useLive ? state.telemetry : (snap.telemetry || state.telemetry),
    scoreCp: useLive ? state.telemetry.scoreCp : (snap.scoreCp ?? 0),
    ttSnap: snap.ttSnap || null,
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

function sqCenterPct(sq, flipped) {
  const r = sqRow(sq), c = sqCol(sq);
  const vr = flipped ? (7 - r) : r;
  const vc = flipped ? (7 - c) : c;
  return [(vc + 0.5) * 12.5, (vr + 0.5) * 12.5];
}

function buildMoveLineSvg(mv, flipped, stroke, dashed = false, width = 0.85, opacity = 0.92) {
  if (!mv) return '';
  const seq = (mv.path && mv.path.length > 0) ? [mv.src, ...mv.path] : [mv.src, mv.dst];
  if (seq.length < 2) return '';
  const pts = seq.map(sq => sqCenterPct(sq, flipped));
  const poly = pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  const dashAttr = dashed ? ` stroke-dasharray="1.8 1.2"` : '';
  const end = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const ang = Math.atan2(end[1] - prev[1], end[0] - prev[0]);
  const ah = 2.6;
  const p1 = `${(end[0] - ah * Math.cos(ang - 0.55)).toFixed(2)},${(end[1] - ah * Math.sin(ang - 0.55)).toFixed(2)}`;
  const p2 = `${(end[0] - ah * Math.cos(ang + 0.55)).toFixed(2)},${(end[1] - ah * Math.sin(ang + 0.55)).toFixed(2)}`;
  const dots = seq.slice(1, -1).map(sq => {
    const [x, y] = sqCenterPct(sq, flipped);
    return `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="1.25" fill="${stroke}" opacity="${opacity}"/>`;
  }).join('');
  return `<polyline fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"${dashAttr} points="${poly}"/>` +
    `<polygon points="${end[0].toFixed(2)},${end[1].toFixed(2)} ${p1} ${p2}" fill="${stroke}" opacity="${opacity}"/>` + dots;
}

function collapseTTCachedRows(rows) {
  const out = [];
  let i = 0;
  while (i < rows.length) {
    const r = rows[i];
    if (r.iterCachedTT) {
      let j = i;
      while (j + 1 < rows.length && rows[j + 1].iterCachedTT) j++;
      const first = rows[i], last = rows[j];
      out.push({
        label: i === j ? `D${first.depth}` : `D${first.depth}–${last.depth}`,
        score: last.score,
        iterNodes: rows.slice(i, j + 1).reduce((a, x) => a + (x.iterNodes ?? 0), 0),
        nodes: last.nodes,
        ms: last.ms,
        pv: last.pv || [],
        pvSource: 'TT',
        pvExtCount: last.pvExtCount || 0,
        collapsed: true,
        isLatest: j === rows.length - 1,
      });
      i = j + 1;
    } else {
      out.push({
        label: `D${r.depth}`,
        score: r.score,
        iterNodes: r.iterNodes ?? r.nodes,
        nodes: r.nodes,
        ms: r.ms,
        pv: r.pv || [],
        pvSource: r.pvSource || 'PV',
        pvExtCount: r.pvExtCount ?? Math.max(0, (r.pv || []).length - r.depth),
        collapsed: false,
        isLatest: i === rows.length - 1,
      });
      i++;
    }
  }
  return out;
}

function computeDynamicScaleCp(values) {
  let maxAbs = 200; // ±2.00 baseline scale
  for (const v of values) {
    if (Math.abs(v) < 90000) maxAbs = Math.max(maxAbs, Math.abs(v));
  }
  if (maxAbs <= 200) return 200;
  if (maxAbs <= 400) return 400;
  if (maxAbs <= 600) return 600;
  return 900;
}

function renderEvalHistory(svgEl, history, viewPly, scaleLabelEl) {
  const w = 328, h = 92;
  const padL = 36, padR = 10, padT = 12, padB = 20;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const midY = padT + plotH / 2;

  const series = history.map(entry => entry.scoreCp ?? 0);
  if (series.length === 0) {
    svgEl.innerHTML = '';
    return;
  }

  const maxCp = computeDynamicScaleCp(series);
  const scaleTag = `±${(maxCp / 100).toFixed(0)}`;
  if (scaleLabelEl) scaleLabelEl.textContent = `Black-relative · ${scaleTag}`;

  const clampCp = cp => {
    if (cp >= 90000) return maxCp;
    if (cp <= -90000) return -maxCp;
    return Math.max(-maxCp, Math.min(maxCp, cp));
  };
  const n = series.length;
  const toX = idx => n === 1 ? padL + plotW / 2 : padL + (idx / (n - 1)) * plotW;
  const toY = cp => midY - (clampCp(cp) / maxCp) * (plotH / 2);

  const activeIdx = Math.max(0, Math.min(n - 1, viewPly));
  const ax = toX(activeIdx);
  const ay = toY(series[activeIdx]);
  const activeColor = series[activeIdx] < 0 ? '#C93A2E' : '#E8DCC3';

  // Smooth linear interpolated area + line
  let pathD = '';
  let areaD = '';
  if (n > 1) {
    const pts = series.map((cp, i) => [toX(i), toY(cp)]);
    pathD = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    areaD = `${pathD} L${pts[pts.length - 1][0].toFixed(1)},${midY.toFixed(1)} L${pts[0][0].toFixed(1)},${midY.toFixed(1)} Z`;
  }

  svgEl.innerHTML =
    `<line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="#2f2c27" stroke-width="1"/>` +
    `<line x1="${padL}" y1="${midY}" x2="${w - padR}" y2="${midY}" stroke="#4c473e" stroke-width="1" stroke-dasharray="3 3"/>` +
    `<line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="#2f2c27" stroke-width="1"/>` +
    `<text x="${padL - 6}" y="${padT + 3}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="#9e9585">+${(maxCp / 100).toFixed(0)}</text>` +
    `<text x="${padL - 6}" y="${midY + 3}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="#7d7567">0</text>` +
    `<text x="${padL - 6}" y="${h - padB + 3}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="#C93A2E">−${(maxCp / 100).toFixed(0)}</text>` +
    `<text x="${padL}" y="${h - 5}" text-anchor="start" font-family="ui-monospace, monospace" font-size="9.5" fill="#7d7567">0</text>` +
    (n > 1 ? `<text x="${w - padR}" y="${h - 5}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="#7d7567">Ply ${n - 1}</text>` : '') +
    (areaD ? `<path d="${areaD}" fill="rgba(232,220,195,0.08)"/>` : '') +
    (pathD ? `<path d="${pathD}" fill="none" stroke="#E8DCC3" stroke-width="1.6" stroke-linejoin="round"/>` : '') +
    `<line x1="${ax.toFixed(1)}" y1="${padT}" x2="${ax.toFixed(1)}" y2="${h - padB}" stroke="rgba(201,58,46,0.45)" stroke-width="1"/>` +
    series.map((cp, i) => {
      const cx = toX(i).toFixed(1);
      const cy = toY(cp).toFixed(1);
      const fill = cp < 0 ? '#C93A2E' : '#E8DCC3';
      return `<circle cx="${cx}" cy="${cy}" r="${i === activeIdx ? 3.8 : 1.9}" fill="${fill}"/>`;
    }).join('') +
    `<circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="6" fill="none" stroke="${activeColor}" stroke-width="1.1" opacity="0.6"/>`;
}

function renderCapturedTray(el, sideChar, countLost) {
  const pips = [];
  for (let i = 0; i < countLost; i++) {
    pips.push(`<span class="cap-pip cap-pip-${sideChar}" aria-hidden="true"></span>`);
  }
  el.innerHTML = pips.length
    ? pips.join('')
    : `<span class="tray-empty">—</span>`;
}

function renderBenchmarkPanel(state, dom) {
  const b = state.benchmark;
  const p = state.perft;
  dom.btnRunBench.disabled = b.running || p.running || state.searching;
  dom.btnRunBench.textContent = b.running ? (b.progressText || 'Running…') : 'Run browser benchmark';
  dom.btnRunPerft.disabled = p.running || b.running || state.searching;
  dom.btnRunPerft.textContent = p.running ? (p.progressText || 'Running…') : 'Run perft (D1–D7)';

  // Live TT status badge inside Bench view
  const ttS = state.ttStats;
  dom.benchTtBadge.textContent = state.ttClearedByBench
    ? `TT cleared · 0 / ${ttS.capacity.toLocaleString()}`
    : `TT live · ${ttS.occupied.toLocaleString()} / ${ttS.capacity.toLocaleString()}`;
  dom.benchTtBadge.classList.toggle('is-accent', Boolean(state.ttClearedByBench));

  if (!p.rows) {
    dom.perftBody.innerHTML = '<tr><td colspan="5" class="muted-cell">Not run yet — verifies exact legal move-generation counts (D1–D7).</td></tr>';
  } else {
    dom.perftBody.innerHTML = p.rows.map(r => {
      const timeStr = r.ms < 1 ? '<1 ms' : `${Math.round(r.ms)} ms`;
      return `<tr>` +
        `<td class="num-cell">D${r.depth}</td>` +
        `<td class="num-cell">${r.nodes.toLocaleString()}</td>` +
        `<td class="num-cell">${r.expected.toLocaleString()}</td>` +
        `<td class="num-cell muted-sub">${timeStr} (noisy)</td>` +
        `<td class="${r.pass ? 'pass-text' : 'accent-text'}">${r.pass ? 'Pass' : 'Fail'}</td>` +
        `</tr>`;
    }).join('');
  }

  if (!b.data) {
    dom.benchSummary.textContent = '1 warmup + median of 5 timed runs · cold 1,048,576-slot TT per run · client CPU dependent · clears TT on finish.';
    dom.benchBody.innerHTML = '<tr><td colspan="8" class="muted-cell">Not run yet — click Run browser benchmark to measure this browser.</td></tr>';
    dom.benchTtBody.innerHTML = '<tr><td colspan="8" class="muted-cell">Run benchmark to populate live browser TT counters.</td></tr>';
  } else {
    const d = b.data;
    const aggDelta = d.totalAbNodes > 0 ? ((d.totalNodes - d.totalAbNodes) * 100) / d.totalAbNodes : 0;
    const ratio = d.aggregateNps > 0 ? d.aggregateNps / NATIVE_REF_NPS.aggregate : 0;
    const ratioStr = ratio >= 1 ? `${ratio.toFixed(1)}× native` : `${(1 / ratio).toFixed(1)}× slower than native`;
    dom.benchSummary.textContent =
      `Browser JS worker: ${fmtNps(d.aggregateNps)} (${d.totalNodes.toLocaleString()} nodes / ${fmtMs(d.totalMs)}, ${ratioStr}) · ` +
      `PVS vs AB: ${fmtPct(aggDelta)} net · TT cleared after run.`;

    dom.benchBody.innerHTML = d.results.map(r => {
      const pvsDelta = r.abNodes > 0 ? ((r.nodes - r.abNodes) * 100) / r.abNodes : 0;
      const nodeDelta = r.nativeNodes != null ? r.nodes - r.nativeNodes : 0;
      const parityOk = r.nativeNodes != null && nodeDelta === 0;
      const nativeNps = NATIVE_REF_NPS[r.caseId];
      return `<tr>` +
        `<td>${r.name} (D${r.depth})</td>` +
        `<td class="num-cell">${r.nodes.toLocaleString()}</td>` +
        `<td class="num-cell">${r.abNodes.toLocaleString()}</td>` +
        `<td class="num-cell ${pvsDelta <= 0 ? 'pass-text' : 'accent-text'}">${fmtPct(pvsDelta)}</td>` +
        `<td class="num-cell ${parityOk ? 'pass-text' : 'accent-text'}">${parityOk ? 'Δ 0' : `Δ ${nodeDelta > 0 ? '+' : ''}${nodeDelta}`}</td>` +
        `<td class="num-cell">${fmtMs(r.ms)} <span class="muted-sub">(${Math.round(r.spreadPct || 0)}%)</span></td>` +
        `<td class="num-cell">${fmtNps(r.nps)}</td>` +
        `<td class="num-cell muted-sub">${fmtNps(nativeNps)}*</td>` +
        `</tr>`;
    }).join('');

    dom.benchTtBody.innerHTML = d.results.map(r => {
      const hitPct = r.ttProbes > 0 ? `${((r.ttOrderHits * 100) / r.ttProbes).toFixed(0)}%` : '0%';
      return `<tr>` +
        `<td>${r.name} (D${r.depth})</td>` +
        `<td class="num-cell">${r.ttProbes.toLocaleString()}</td>` +
        `<td class="num-cell">${r.ttOrderHits.toLocaleString()}</td>` +
        `<td class="num-cell">${hitPct}</td>` +
        `<td class="num-cell">${r.ttHits.toLocaleString()}</td>` +
        `<td class="num-cell">${r.ttCutoffs.toLocaleString()}</td>` +
        `<td class="num-cell">${r.cutoffs.toLocaleString()}</td>` +
        `<td class="num-cell">${r.ttOccupied.toLocaleString()}</td>` +
        `</tr>`;
    }).join('');
  }
}

export function render(state, dom) {
  const snap = getDisplaySnapshot(state);
  const { ply, bp, rp, kings, side, isReview, lastMove, bestMv, searchRows, searchContext, telemetry, scoreCp } = snap;

  // Single source of truth for game outcome
  const snapOutcome = checkGameOutcome(bp, rp, kings, side);
  const engineToMove = !isReview && !snapOutcome && !state.searching && side !== state.humanSide;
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

  // View switch (Arena vs Bench)
  const isBenchView = state.viewMode === 'benchmark';
  dom.workspaceArena.hidden = isBenchView;
  dom.benchmarkView.hidden = !isBenchView;
  dom.btnViewArena.classList.toggle('is-active', !isBenchView);
  dom.btnViewBench.classList.toggle('is-active', isBenchView);

  // Topbar controls
  dom.btnUndo.disabled = state.searching || state.history.length <= 1;
  dom.btnAnalyze.disabled = state.searching || Boolean(snapOutcome);
  dom.btnStop.hidden = !state.searching;
  dom.btnStop.disabled = !state.searching;
  dom.enginePopover.hidden = !state.engineMenuOpen;
  dom.btnEngineToggle.classList.toggle('is-open', state.engineMenuOpen);
  dom.btnEngineToggle.setAttribute('aria-expanded', state.engineMenuOpen ? 'true' : 'false');

  // Engine popover fields
  dom.depthSelect.value = String(state.depth);
  dom.timeSelect.value = String(state.thinkTimeMs);
  dom.btnSearchMode.textContent = state.usePvs ? 'Search: PVS' : 'Search: Alpha-Beta';
  dom.btnTtMode.textContent = state.persistTT ? 'TT: Keep in-game' : 'TT: Fresh per search';
  dom.btnSide.textContent = `Play as: ${state.humanSide === 0 ? 'Black' : 'Red'}`;
  dom.sideConfirmBar.hidden = !state.pendingSideSwitch;
  dom.btnEngineMove.hidden = !engineToMove;
  dom.btnEngineMove.disabled = state.searching || Boolean(snapOutcome);

  // Topbar status (concise single source)
  const sideLabel = side === 0 ? 'Black' : 'Red';
  let statusStr = `${sideLabel} to move`;
  if (snapOutcome) statusStr = snapOutcome;
  else if (state.searching) statusStr = state.searchMode === 'analyze' ? 'Analyzing…' : 'Thinking…';
  else if (isReview) statusStr = `Ply ${ply}/${state.history.length - 1}`;
  else if (state.illegalHint) statusStr = state.illegalHint;
  else if (engineToMove) statusStr = `${sideLabel} paused`;
  else if (mustCap && interactive) statusStr = `${sideLabel} · capture required`;
  dom.statusText.textContent = statusStr;
  dom.statusDot.className = 'status-dot ' + (
    state.searching || state.illegalHint || (mustCap && interactive) || engineToMove
      ? 'dot-accent'
      : side === 1
        ? 'dot-accent'
        : 'dot-bone'
  );

  // Hero board live state (including in-progress multi-jump)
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

  const lastMask = lastMove
    ? (((1 << lastMove.src) | (1 << lastMove.dst)) >>> 0)
    : 0;

  // Captured trays (top & bottom walnut trays aligned with board flip)
  const bLost = Math.max(0, state.initialCounts.b - popcnt(dispBp));
  const rLost = Math.max(0, state.initialCounts.r - popcnt(dispRp));
  if (!state.flipped) {
    dom.trayTopLabel.textContent = 'Red';
    renderCapturedTray(dom.trayTopPips, 'b', bLost); // Red captured Black discs
    dom.trayBotLabel.textContent = 'Black';
    renderCapturedTray(dom.trayBotPips, 'r', rLost); // Black captured Red discs
  } else {
    dom.trayTopLabel.textContent = 'Black';
    renderCapturedTray(dom.trayTopPips, 'r', rLost);
    dom.trayBotLabel.textContent = 'Red';
    renderCapturedTray(dom.trayBotPips, 'b', bLost);
  }

  // Diff-update 64 board squares (ONLY 1–32 numbering!)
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
    const isHovered = sq === state.hoverSq;

    const cls = [
      'sq',
      'sq-dark',
      isLast ? 'is-last' : '',
      isSelected ? 'is-selected' : '',
      isMustCapSrc ? 'is-cap-req' : '',
      isIllegalFlash ? 'is-illegal' : '',
      isHovered ? 'is-hover-sync' : '',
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
        html += `<div class="piece ${pSide}${isK ? ' piece-k' : ''}" data-sq="${sq}">${isK ? makeCrownSVG() : ''}</div>`;
      }
      if (hintType === 'quiet') html += `<span class="legal-ring legal-quiet" aria-hidden="true"></span>`;
      else if (hintType === 'cap') html += `<span class="legal-ring legal-cap" aria-hidden="true"></span>`;
      cell.innerHTML = html;
    }
  }

  // Path overlay SVG: multi-jump live, last capture line, or hovered PV move arrow
  let svgHtml = '';
  if (state.multiJumpState && state.multiJumpState.path.length > 0) {
    svgHtml += buildMoveLineSvg(
      { src: state.multiJumpState.origSrc, dst: state.multiJumpState.curSq, path: state.multiJumpState.path },
      state.flipped, '#E8DCC3', true, 0.9, 0.95
    );
  } else if (lastMove && lastMove.path && lastMove.path.length > 0) {
    svgHtml += buildMoveLineSvg(lastMove, state.flipped, '#E8DCC3', true, 0.72, 0.65);
  }
  if (state.hoverMove) {
    svgHtml += buildMoveLineSvg(state.hoverMove, state.flipped, '#C93A2E', false, 1.05, 0.95);
  }
  dom.pathSvg.innerHTML = svgHtml;

  // Dynamic horizontal eval bar (±2.00 base, expands smoothly if |score| > 2.00)
  const barRange = computeDynamicScaleCp([scoreCp]);
  const pct = Math.max(4, Math.min(96, 50 + (Math.max(-barRange, Math.min(barRange, scoreCp)) / barRange) * 46));
  dom.evalBarFill.style.width = `${pct.toFixed(1)}%`;
  dom.evalBarLeftLbl.textContent = `Black · ${(pct).toFixed(0)}%`;
  dom.evalBarScore.textContent = `${formatScoreCp(scoreCp)} (scale ±${(barRange / 100).toFixed(0)})`;
  dom.evalBarScore.classList.toggle('accent-text', scoreCp < 0);

  // Horizontal moves strip below board
  const pills = [];
  for (let i = 1; i < state.history.length; i++) {
    const e = state.history[i];
    const mNum = ((i - 1) >> 1) + 1;
    const prefix = (i % 2 === 1) ? `<span class="strip-num">${mNum}.</span>` : '';
    const act = i === ply ? ' is-active' : '';
    pills.push(`${prefix}<button type="button" class="strip-pill${act}" data-ply="${i}">${e.notation}</button>`);
  }
  dom.movesStrip.innerHTML = pills.length
    ? pills.join('')
    : `<span class="strip-empty">No moves played yet.</span>`;
  dom.btnRevPrev.disabled = ply <= 0;
  dom.btnRevNext.disabled = ply >= state.history.length - 1;
  dom.btnResumeHere.hidden = !isReview;
  dom.btnLatest.hidden = !isReview;

  // Right rail 3 tabs (Search | Position | Bits)
  for (const tab of ['search', 'position', 'bits']) {
    const active = state.railTab === tab;
    dom[`tabBtn_${tab}`].classList.toggle('is-active', active);
    dom[`tabBtn_${tab}`].setAttribute('aria-selected', active ? 'true' : 'false');
    dom[`tabPane_${tab}`].hidden = !active;
  }

  // --- SEARCH TAB ---
  const t = telemetry;
  const hasSearch = t.nodes > 0;
  const pvSourceRow = searchRows.length ? searchRows[searchRows.length - 1] : null;
  const pvMoves = pvSourceRow ? (pvSourceRow.pv || []) : [];
  const headlineMove = bestMv ? formatMoveNotation(bestMv) : (pvMoves[0] ? formatMoveNotation(pvMoves[0]) : (snapOutcome ? 'End' : '—'));
  const scoreTxt = formatScoreCp(scoreCp);
  const depthTxt = t.evalKind === 'static'
    ? 'Static'
    : t.evalKind === 'terminal'
      ? 'Mate'
      : `D${t.depth || state.depth}`;
  const settingsChanged = hasSearch && !isReview && !state.searching && (
    (t.evalKind === 'analysis' && t.targetDepth && t.targetDepth !== state.depth) ||
    (t.usePvs !== undefined && t.usePvs !== state.usePvs)
  );

  const moverLabel = side === 0 ? 'Red' : 'Black';
  const sideToMoveLabel = side === 0 ? 'Black' : 'Red';
  if (dom.heroBestLabel) {
    if (t.evalKind === 'search' && hasSearch) dom.heroBestLabel.textContent = `Last engine move (${moverLabel})`;
    else if (t.evalKind === 'analysis' && hasSearch) dom.heroBestLabel.textContent = `Best move (${sideToMoveLabel})`;
    else dom.heroBestLabel.textContent = 'Position eval';
  }
  dom.heroBestMove.textContent = headlineMove;
  dom.heroBestScore.textContent = scoreTxt;
  dom.heroBestScore.classList.toggle('accent-text', scoreCp < 0);
  dom.heroBestDepth.textContent = depthTxt;
  dom.heroBestCtx.textContent = settingsChanged
    ? `${searchContext} · stale settings`
    : (state.ttClearedByBench ? `${searchContext} · TT cleared` : searchContext);
  dom.heroBestCtx.classList.toggle('accent-text', Boolean(settingsChanged || state.ttClearedByBench));

  // PV chips (hoverable -> draws arrow on board!)
  if (pvMoves.length > 0) {
    const extCount = pvSourceRow?.pvExtCount ?? Math.max(0, pvMoves.length - (pvSourceRow?.depth || 0));
    const chips = pvMoves.map((mv, idx) => {
      const cls = idx === 0 ? 'pv-chip is-best' : 'pv-chip';
      return `<button type="button" class="${cls}" data-pv-idx="${idx}">${formatMoveNotation(mv)}</button>`;
    });
    if (pvSourceRow?.pvSource && pvSourceRow.pvSource !== 'PV') {
      chips.push(`<span class="pv-meta">${pvSourceRow.pvSource}</span>`);
    }
    if (extCount > 0) {
      chips.push(`<span class="pv-meta">+${extCount} forced ext</span>`);
    }
    dom.pvChips.innerHTML = chips.join('');
    dom.pvChips.dataset.count = String(pvMoves.length);
  } else {
    dom.pvChips.innerHTML = `<span class="pv-empty">${snapOutcome || (state.searching ? 'Searching…' : 'Click Analyze for PV line.')}</span>`;
    dom.pvChips.dataset.count = '0';
  }
  dom.currentPvMoves = pvMoves;

  // Four clean numbers
  const ttHitPct = hasSearch && t.ttProbes > 0 ? `${Math.round((t.ttOrderHits * 100) / t.ttProbes)}%` : '—';
  dom.statNodes.textContent = hasSearch ? t.nodes.toLocaleString() : '—';
  dom.statNps.textContent = hasSearch ? (t.subMs ? '<1 ms' : fmtNps(t.nps)) : '—';
  dom.statTime.textContent = hasSearch ? fmtMs(t.ms) : '—';
  dom.statTtHit.textContent = hasSearch ? `${ttHitPct}` : '—';

  // Collapsed Iterative Deepening disclosure rows
  if (searchRows.length === 0) {
    dom.idBody.innerHTML = '<tr><td colspan="5" class="muted-cell">No search recorded for this ply yet.</td></tr>';
  } else {
    const collapsed = collapseTTCachedRows(searchRows);
    dom.idBody.innerHTML = collapsed.map(row => {
      const tag = row.collapsed
        ? 'TT hit'
        : (row.pvExtCount > 0 ? `+${row.pvExtCount} ext` : (row.pvSource !== 'PV' ? row.pvSource : ''));
      const pvShort = (row.pv || []).slice(0, 4).map(formatMoveNotation).join(' ') + ((row.pv || []).length > 4 ? '…' : '');
      return `<tr class="${row.isLatest ? 'is-latest' : ''}">` +
        `<td class="num-cell">${row.label}</td>` +
        `<td class="num-cell ${row.score < 0 ? 'accent-text' : ''}">${formatScoreCp(row.score)}</td>` +
        `<td class="num-cell">${row.iterNodes.toLocaleString()}</td>` +
        `<td class="num-cell">${fmtMs(row.ms)}</td>` +
        `<td class="pv-td">${tag ? `<span class="pv-mini-tag">${tag}</span> ` : ''}${pvShort || '—'}</td>` +
        `</tr>`;
    }).join('');
  }

  // One-line truthful TT architecture summary
  const ttS = state.ttStats;
  const occPct = ttS.occupancyPct < 0.1 && ttS.occupied > 0 ? '<0.1' : ttS.occupancyPct.toFixed(1);
  dom.ttOneLine.textContent = state.ttClearedByBench
    ? `1M direct-mapped TT (always-replace, 19 MiB) · cleared by benchmark (0 occupied)`
    : `1M direct-mapped TT (always-replace, 19 MiB) · ${ttS.occupied.toLocaleString()} occupied (${occPct}%)`;
  dom.ttOneLine.classList.toggle('accent-text', Boolean(state.ttClearedByBench));

  // Eval history SVG (truncated to live state.history — zero future leak!)
  renderEvalHistory(dom.sparklineSvg, state.history, ply, dom.evalScaleLabel);

  // --- POSITION TAB ---
  dom.loadError.hidden = !state.loadError;
  dom.loadError.textContent = state.loadError || '';
  dom.loadInput.classList.toggle('is-invalid', Boolean(state.loadError));
  dom.posRuleNote.textContent = snapOutcome || (
    state.multiJumpState
      ? 'Multi-jump lock active — finish chain.'
      : mustCap && interactive
        ? 'Mandatory capture (non-maximum English Draughts).'
        : 'Handcrafted deterministic eval (no ML or neural nets).'
  );

  // --- BITS TAB (actual staggered 8x4 geometry + stacked layers + bidirectional hover) ---
  const hObj = computeHash(dispBp, dispRp, dispKings, side);
  dom.bbHex_b.textContent = toHex8(dispBp);
  dom.bbHex_r.textContent = toHex8(dispRp);
  dom.bbHex_k.textContent = toHex8(dispKings);
  dom.bbHex_l.textContent = toHex8(lastMask);
  dom.bbHex_z.textContent = `${hObj.hi.toString(16).padStart(8, '0')}${hObj.lo.toString(16).padStart(8, '0')}`;
  dom.bbJumpBadge.hidden = !state.multiJumpState;

  for (const l of ['all', 'b', 'r', 'k', 'last']) {
    dom[`bbLayer_${l}`].classList.toggle('is-active', state.bbLayer === l);
  }

  for (let vis = 0; vis < 64; vis++) {
    const vr = (vis / 8) | 0;
    const vc = vis % 8;
    const r = state.flipped ? (7 - vr) : vr;
    const c = state.flipped ? (7 - vc) : vc;
    const sq = rcToSq(r, c);
    const el = dom.bitCells[vis];
    if (sq < 0) {
      el.className = 'bit-sq bit-empty';
      el.dataset.sq = '-1';
      el.innerHTML = '';
      continue;
    }
    const m = (1 << sq) >>> 0;
    const hasB = (dispBp & m) !== 0;
    const hasR = (dispRp & m) !== 0;
    const isK = (dispKings & m) !== 0;
    const isL = (lastMask & m) !== 0;
    const layer = state.bbLayer;

    const showB = hasB && (layer === 'all' || layer === 'b');
    const showR = hasR && (layer === 'all' || layer === 'r');
    const showK = isK && (layer === 'all' || layer === 'k');
    const showL = isL && (layer === 'all' || layer === 'last');

    el.className = [
      'bit-sq',
      'bit-dark',
      showL ? 'bit-last' : '',
      sq === state.hoverSq ? 'is-hover-sync' : '',
    ].filter(Boolean).join(' ');
    el.dataset.sq = String(sq);
    el.title = `sq ${sq + 1} · bit ${sq}`;
    let inner = `<span class="bit-idx">${sq + 1}</span>`;
    if (showB) inner += `<span class="bit-dot bit-b${showK ? ' bit-k' : ''}"></span>`;
    else if (showR) inner += `<span class="bit-dot bit-r${showK ? ' bit-k' : ''}"></span>`;
    else if (showK) inner += `<span class="bit-dot bit-k-only"></span>`;
    el.innerHTML = inner;
  }

  dom.bitsHoverReadout.textContent = state.hoverSq >= 0
    ? `sq ${state.hoverSq + 1} · bit ${state.hoverSq} · mask ${toHex8((1 << state.hoverSq) >>> 0)}`
    : 'Hover a square on either board to inspect bit = square − 1.';

  // --- RAIL FOOTER (always actual live TT state) ---
  dom.railFooterTt.textContent = state.ttClearedByBench
    ? `TT cleared · 0 / 1M`
    : `TT ${ttS.occupied.toLocaleString()} / 1M`;
  dom.railFooterTt.classList.toggle('accent-text', Boolean(state.ttClearedByBench));
  dom.railFooterMeta.textContent = `${state.usePvs ? 'PVS' : 'AB'} · D${state.depth} · ${state.persistTT ? 'Keep TT' : 'Fresh TT'}`;

  // Benchmarks & perft view
  renderBenchmarkPanel(state, dom);

  dom.shortcutSheet.hidden = !state.showShortcuts;
}
