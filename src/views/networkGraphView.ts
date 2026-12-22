import type { GraphPlayerNode } from '../types';
import { type AppContext, esc, fmtNum } from '../uiHelpers';

type GraphRelationMode = 'finds' | 'studying' | 'cofinders';

interface SimNode {
  playerIdx: number;
  player: GraphPlayerNode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  score: number;
  pinned: boolean;
}

interface SimEdge {
  sourceSimIdx: number;
  targetSimIdx: number;
  weight: number;
  secondaryWeight: number;
  isBidirectionalPair: boolean;
  extraLabel: string;
}

const DEPT_COLORS: Record<string, { fill: string; name: string }> = {
  '38': { fill: '#16a34a', name: 'Isère (38)' },
  '73': { fill: '#2563eb', name: 'Savoie (73)' },
  '74': { fill: '#0891b2', name: 'Hte-Savoie (74)' },
  '01': { fill: '#0d9488', name: 'Ain (01)' },
  '26': { fill: '#7c3aed', name: 'Drôme (26)' },
  '17': { fill: '#ea580c', name: 'Charente-Mar. / Ré (17)' },
  '24': { fill: '#be123c', name: 'Dordogne (24)' },
  '64': { fill: '#db2777', name: 'Pyr.-Atl. (64)' },
  '29': { fill: '#0284c7', name: 'Finistère (29)' },
};

function getNodeColor(p: GraphPlayerNode, ownLow: string): string {
  if (p.id === ownLow) return '#eab308';
  return DEPT_COLORS[p.mainDept]?.fill || '#64748b';
}

export function renderNetworkGraphView(
  container: HTMLElement,
  ctx: AppContext
): () => void {
  const graph = ctx.communityGraph;
  if (!graph || graph.players.length === 0) {
    container.innerHTML = `
      <div class="card" style="text-align:center; padding:40px 20px;">
        <div style="font-size:42px; margin-bottom:10px;">🕸️</div>
        <h2 style="margin:0 0 8px; color:var(--primary);">Graphe de la Communauté Cistique</h2>
        <p style="color:var(--text-muted); max-width:540px; margin:0 auto;">
          Les données d'interactions Cacheurs ↔ Trouveurs sont en cours de génération.
        </p>
      </div>
    `;
    return () => {};
  }

  const ownLow = graph.focusPseudo.trim().toLowerCase();
  const ownIdx = Math.max(
    0,
    graph.players.findIndex((p) => p.id === ownLow)
  );

  let relationMode: GraphRelationMode = 'finds';
  let focusPlayerIdx: number | 'ALL' = ownIdx;
  let deptFilter = 'ALL';
  let maxNodes = 45;
  let minWeight = 3;
  let selectedPlayerIdx = ownIdx;
  let animFrameId: number | null = null;

  // Build adjacency helper maps on the full graph for instant sidebar inspection
  const availableDepts = [
    '38',
    '73',
    '74',
    '01',
    '26',
    '17',
    '24',
    '64',
    '29',
  ];

  container.innerHTML = `
    <div class="card no-print" style="padding: 14px 18px; margin-bottom: 14px;">
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; margin-bottom:12px;">
        <div>
          <strong style="font-size:17px; color:var(--primary);">🕸️ Réseau Cacheurs ↔ Trouveurs &amp; Compagnons</strong>
          <span style="font-size:12.5px; color:var(--text-muted); margin-left:8px;">
            Basé sur ${fmtNum(graph.fetchedCistes)} / ${fmtNum(graph.totalTargetCistes)} cistes régionales analysées
          </span>
        </div>

        <div class="pill-group">
          <button class="pill-btn active" data-rmode="finds">🎯 Cacheurs ↔ Trouveurs</button>
          <button class="pill-btn" data-rmode="studying">🧐 Énigmes à l'étude (Intéressés)</button>
          <button class="pill-btn" data-rmode="cofinders">👯 Compagnons (Même ciste, même jour)</button>
        </div>
      </div>

      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:10px;">
        <div>
          <label style="font-size:12px; font-weight:700; color:var(--text-muted); margin-right:5px;">Focus :</label>
          <select id="ng-focus" class="input-control" style="padding:6px 10px; font-weight:600;">
            <option value="ALL">🌍 Vue Globale Communauté</option>
            ${graph.players
              .slice(0, 180)
              .map(
                (p, idx) =>
                  `<option value="${idx}" ${
                    focusPlayerIdx === idx ? 'selected' : ''
                  }>🎯 Autour de ${esc(p.label)} (${p.mainDept})</option>`
              )
              .join('')}
          </select>
        </div>

        <div>
          <label style="font-size:12px; font-weight:700; color:var(--text-muted); margin-right:5px;">Région :</label>
          <select id="ng-dept" class="input-control" style="padding:6px 10px;">
            <option value="ALL">Toutes nos régions</option>
            ${availableDepts
              .map(
                (d) =>
                  `<option value="${d}">${esc(DEPT_COLORS[d]?.name || `Dép. ${d}`)}</option>`
              )
              .join('')}
          </select>
        </div>

        <div>
          <label style="font-size:12px; font-weight:700; color:var(--text-muted); margin-right:5px;">Cisteurs :</label>
          <select id="ng-maxnodes" class="input-control" style="padding:6px 10px;">
            <option value="25">Top 25 proches</option>
            <option value="45" selected>Top 45 cisteurs</option>
            <option value="75">Top 75 cisteurs</option>
            <option value="110">Top 110 cisteurs</option>
          </select>
        </div>

        <div>
          <label style="font-size:12px; font-weight:700; color:var(--text-muted); margin-right:5px;">Lien min. :</label>
          <select id="ng-minweight" class="input-control" style="padding:6px 10px;">
            <option value="1">≥ 1 ciste</option>
            <option value="3" selected>≥ 3 cistes</option>
            <option value="8">≥ 8 cistes</option>
            <option value="15">≥ 15 cistes</option>
            <option value="30">≥ 30 cistes</option>
          </select>
        </div>

        <button class="btn btn-outline btn-sm" id="ng-reset-rochelle">
          ⭐ Revenir sur ${esc(graph.focusPseudo)}
        </button>
      </div>
    </div>

    <div class="map-split">
      <div>
        <div style="position:relative; background:#fff; border:1px solid var(--border); border-radius:var(--radius); overflow:hidden; box-shadow:var(--shadow);">
          <canvas id="network-canvas" style="display:block; width:100%; height:630px; cursor:grab;"></canvas>

          <!-- Floating Zoom Controls -->
          <div style="position:absolute; top:12px; right:12px; display:flex; flex-direction:column; gap:6px;">
            <button class="btn btn-outline btn-sm" id="ng-zoom-in" title="Zoomer" style="padding:5px 10px; font-size:16px;">＋</button>
            <button class="btn btn-outline btn-sm" id="ng-zoom-out" title="Dézoomer" style="padding:5px 10px; font-size:16px;">－</button>
            <button class="btn btn-outline btn-sm" id="ng-zoom-fit" title="Recadrer" style="padding:5px 9px; font-size:13px;">⟲</button>
          </div>

          <!-- Legend Footer Overlay -->
          <div style="position:absolute; bottom:10px; left:12px; right:12px; background:rgba(255,255,255,0.92); border:1px solid var(--border); border-radius:8px; padding:7px 11px; font-size:12px; display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px; pointer-events:none;">
            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
              <span><span class="legend-swatch" style="background:#eab308; border-radius:50%; width:12px; height:12px;"></span> <strong>${esc(graph.focusPseudo)}</strong></span>
              <span><span class="legend-swatch" style="background:#16a34a; border-radius:50%; width:11px; height:11px;"></span> 38 Isère</span>
              <span><span class="legend-swatch" style="background:#2563eb; border-radius:50%; width:11px; height:11px;"></span> 73 Savoie</span>
              <span><span class="legend-swatch" style="background:#0891b2; border-radius:50%; width:11px; height:11px;"></span> 74 / 01</span>
              <span><span class="legend-swatch" style="background:#7c3aed; border-radius:50%; width:11px; height:11px;"></span> 26 Drôme</span>
              <span><span class="legend-swatch" style="background:#ea580c; border-radius:50%; width:11px; height:11px;"></span> 17 Île de Ré</span>
            </div>
            <div style="color:var(--text-muted);">
              💡 Glissez un nœud • Cliquez pour inspecter • Double-cliquez pour centrer
            </div>
          </div>
        </div>
      </div>

      <!-- Right-Hand Player Social Profile -->
      <div class="card" id="ng-inspector" style="margin-bottom:0;"></div>
    </div>
  `;

  const canvas = container.querySelector('#network-canvas') as HTMLCanvasElement;
  const ctx2d = canvas.getContext('2d')!;

  let simNodes: SimNode[] = [];
  let simEdges: SimEdge[] = [];
  let hoveredSimIdx: number | null = null;
  let draggedSimIdx: number | null = null;
  let isPanning = false;
  let dragMoved = false;
  let panStartX = 0;
  let panStartY = 0;
  let camX = 0;
  let camY = 0;
  let camScale = 1;
  let simAlpha = 0;

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(300, Math.floor(rect.width * dpr));
    canvas.height = Math.max(300, Math.floor(rect.height * dpr));
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function rebuildSubgraph() {
    if (!graph) return;
    resizeCanvas();
    const rect = canvas.getBoundingClientRect();
    const W = rect.width || 800;
    const H = rect.height || 630;
    camX = 0;
    camY = 0;
    camScale = 1;

    // 1. Collect candidate raw edges matching relationMode + deptFilter + minWeight
    interface RawCandEdge {
      u: number;
      v: number;
      w: number;
      w2: number;
      extra: string;
    }
    const candEdges: RawCandEdge[] = [];

    if (relationMode === 'cofinders') {
      for (const [p1, p2, cnt, lastDt, topDept] of graph.coFinderEdges) {
        if (deptFilter !== 'ALL' && topDept !== deptFilter) continue;
        if (cnt < minWeight) continue;
        candEdges.push({
          u: p1,
          v: p2,
          w: cnt,
          w2: 0,
          extra: lastDt,
        });
      }
    } else {
      for (const [hIdx, fIdx, fCnt, iCnt, topDept] of graph.hiderFinderEdges) {
        if (deptFilter !== 'ALL' && topDept !== deptFilter) continue;
        const w = relationMode === 'finds' ? fCnt : iCnt;
        if (w < minWeight) continue;
        candEdges.push({
          u: hIdx,
          v: fIdx,
          w,
          w2: relationMode === 'finds' ? iCnt : fCnt,
          extra: topDept,
        });
      }
    }

    // 2. Select top maxNodes players based on focus mode
    const chosenPlayerIndices = new Set<number>();
    const connectionStrength = new Map<number, number>();

    if (focusPlayerIdx !== 'ALL') {
      chosenPlayerIndices.add(focusPlayerIdx);
      for (const e of candEdges) {
        if (e.u === focusPlayerIdx) {
          connectionStrength.set(
            e.v,
            (connectionStrength.get(e.v) || 0) + e.w
          );
        } else if (e.v === focusPlayerIdx) {
          connectionStrength.set(
            e.u,
            (connectionStrength.get(e.u) || 0) + e.w
          );
        }
      }
      const neighbors = Array.from(connectionStrength.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, maxNodes - 1);
      for (const [nIdx] of neighbors) {
        chosenPlayerIndices.add(nIdx);
      }
    } else {
      for (const e of candEdges) {
        connectionStrength.set(e.u, (connectionStrength.get(e.u) || 0) + e.w);
        connectionStrength.set(e.v, (connectionStrength.get(e.v) || 0) + e.w);
      }
      const topGlobal = Array.from(connectionStrength.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, maxNodes);
      for (const [pIdx] of topGlobal) {
        chosenPlayerIndices.add(pIdx);
      }
      if (deptFilter === 'ALL' || graph.players[ownIdx]?.byDept[deptFilter]) {
        chosenPlayerIndices.add(ownIdx);
      }
    }

    // Build SimNodes
    const pIdxToSimIdx = new Map<number, number>();
    const chosenArr = Array.from(chosenPlayerIndices);
    const maxScore = Math.max(
      1,
      ...chosenArr.map((idx) => connectionStrength.get(idx) || 10)
    );

    simNodes = chosenArr.map((pIdx, i) => {
      const p = graph.players[pIdx];
      const isFocus = focusPlayerIdx !== 'ALL' && pIdx === focusPlayerIdx;
      const isOwn = pIdx === ownIdx;
      const sc = connectionStrength.get(pIdx) || 5;
      const r = isFocus
        ? 22
        : isOwn
        ? 19
        : Math.max(8, Math.min(18, 7 + Math.sqrt(sc / maxScore) * 12));

      const angle = (i / Math.max(1, chosenArr.length)) * Math.PI * 2;
      const dist = isFocus ? 0 : 120 + (i % 3) * 65;
      pIdxToSimIdx.set(pIdx, i);

      return {
        playerIdx: pIdx,
        player: p,
        x: W / 2 + Math.cos(angle) * dist,
        y: H / 2 + Math.sin(angle) * dist,
        vx: 0,
        vy: 0,
        radius: r,
        score: sc,
        pinned: isFocus,
      };
    });

    // Build SimEdges among chosen nodes (keep strongest edges so layout stays clean)
    const filteredEdges = candEdges.filter(
      (e) => pIdxToSimIdx.has(e.u) && pIdxToSimIdx.has(e.v)
    );
    const pairCheck = new Set(filteredEdges.map((e) => `${e.u}->${e.v}`));

    simEdges = filteredEdges.map((e) => ({
      sourceSimIdx: pIdxToSimIdx.get(e.u)!,
      targetSimIdx: pIdxToSimIdx.get(e.v)!,
      weight: e.w,
      secondaryWeight: e.w2,
      isBidirectionalPair:
        relationMode !== 'cofinders' && pairCheck.has(`${e.v}->${e.u}`),
      extraLabel: e.extra,
    }));

    // Pre-settle physics synchronously for 170 ticks so initial render is stable & neat!
    for (let step = 0; step < 170; step++) {
      stepPhysics(W, H, 1 - step / 185);
    }
    simAlpha = 0.15;
    requestTick();
    renderInspector();
  }

  function stepPhysics(W: number, H: number, alpha: number) {
    const n = simNodes.length;
    if (n <= 1) return;
    const cx = W / 2;
    const cy = H / 2;
    const repulsionK = 4600;

    // 1. Node-node Coulomb repulsion
    for (let i = 0; i < n; i++) {
      const ni = simNodes[i];
      for (let j = i + 1; j < n; j++) {
        const nj = simNodes[j];
        let dx = ni.x - nj.x;
        let dy = ni.y - nj.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) {
          dx = (Math.random() - 0.5) * 2;
          dy = (Math.random() - 0.5) * 2;
          d2 = 4;
        }
        const d = Math.sqrt(d2);
        const minGap = ni.radius + nj.radius + 26;
        const force =
          (repulsionK / d2 + (d < minGap ? (minGap - d) * 0.45 : 0)) * alpha;
        const fx = (dx / d) * force;
        const fy = (dy / d) * force;
        if (!ni.pinned) {
          ni.vx += fx;
          ni.vy += fy;
        }
        if (!nj.pinned) {
          nj.vx -= fx;
          nj.vy -= fy;
        }
      }
    }

    // 2. Edge spring attraction
    const maxW = Math.max(1, ...simEdges.map((e) => e.weight));
    for (const e of simEdges) {
      const s = simNodes[e.sourceSimIdx];
      const t = simNodes[e.targetSimIdx];
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const d = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const idealLen = 185 - Math.sqrt(e.weight / maxW) * 80;
      const k = 0.032 * alpha * (0.6 + Math.sqrt(e.weight / maxW));
      const f = (d - idealLen) * k;
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      if (!s.pinned) {
        s.vx += fx;
        s.vy += fy;
      }
      if (!t.pinned) {
        t.vx -= fx;
        t.vy -= fy;
      }
    }

    // 3. Gentle centering gravity + department angular clustering hint
    for (const node of simNodes) {
      if (node.pinned) continue;
      node.vx += (cx - node.x) * 0.012 * alpha;
      node.vy += (cy - node.y) * 0.012 * alpha;
      node.vx *= 0.78;
      node.vy *= 0.78;
      node.x += Math.max(-18, Math.min(18, node.vx));
      node.y += Math.max(-18, Math.min(18, node.vy));
    }
  }

  function screenToWorld(sx: number, sy: number): [number, number] {
    const rect = canvas.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    return [
      (sx - cx - camX) / camScale + cx,
      (sy - cy - camY) / camScale + cy,
    ];
  }

  function drawCanvas() {
    const rect = canvas.getBoundingClientRect();
    const W = rect.width || 800;
    const H = rect.height || 630;

    ctx2d.clearRect(0, 0, W, H);
    ctx2d.save();
    ctx2d.translate(W / 2 + camX, H / 2 + camY);
    ctx2d.scale(camScale, camScale);
    ctx2d.translate(-W / 2, -H / 2);

    const activeFocusSimIdx =
      hoveredSimIdx !== null
        ? hoveredSimIdx
        : simNodes.findIndex((n) => n.playerIdx === selectedPlayerIdx);

    // Track neighbors of activeFocusSimIdx for spotlight highlighting
    const connectedSimSet = new Set<number>();
    if (activeFocusSimIdx >= 0) {
      connectedSimSet.add(activeFocusSimIdx);
      for (const e of simEdges) {
        if (e.sourceSimIdx === activeFocusSimIdx)
          connectedSimSet.add(e.targetSimIdx);
        if (e.targetSimIdx === activeFocusSimIdx)
          connectedSimSet.add(e.sourceSimIdx);
      }
    }

    const maxEdgeW = Math.max(1, ...simEdges.map((e) => e.weight));

    // 1. Draw Edges
    for (const e of simEdges) {
      const s = simNodes[e.sourceSimIdx];
      const t = simNodes[e.targetSimIdx];
      const isHighlighted =
        activeFocusSimIdx >= 0 &&
        (e.sourceSimIdx === activeFocusSimIdx ||
          e.targetSimIdx === activeFocusSimIdx);

      const alpha =
        activeFocusSimIdx < 0 ? 0.34 : isHighlighted ? 0.88 : 0.06;

      const lineW =
        1.1 + Math.sqrt(e.weight / maxEdgeW) * (isHighlighted ? 4.8 : 3.4);

      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const nx = -dy / dist;
      const ny = dx / dist;
      const curveOffset = e.isBidirectionalPair ? 16 : 0;
      const ctrlX = (s.x + t.x) / 2 + nx * curveOffset;
      const ctrlY = (s.y + t.y) / 2 + ny * curveOffset;

      ctx2d.beginPath();
      if (relationMode === 'studying') {
        ctx2d.setLineDash([5, 4]);
      } else {
        ctx2d.setLineDash([]);
      }

      if (isHighlighted) {
        if (relationMode === 'cofinders') {
          ctx2d.strokeStyle = `rgba(217, 119, 6, ${alpha})`;
        } else if (e.sourceSimIdx === activeFocusSimIdx) {
          // Outgoing from selected Hider -> Finder (people finding their cistes!)
          ctx2d.strokeStyle = `rgba(22, 163, 74, ${alpha})`;
        } else {
          // Incoming to selected Finder <- Hider (hiders they found!)
          ctx2d.strokeStyle = `rgba(37, 99, 235, ${alpha})`;
        }
      } else {
        ctx2d.strokeStyle = `rgba(100, 116, 139, ${alpha})`;
      }

      ctx2d.lineWidth = lineW;
      ctx2d.moveTo(s.x, s.y);
      if (curveOffset !== 0) {
        ctx2d.quadraticCurveTo(ctrlX, ctrlY, t.x, t.y);
      } else {
        ctx2d.lineTo(t.x, t.y);
      }
      ctx2d.stroke();
      ctx2d.setLineDash([]);

      // Draw directional arrowhead for Hider -> Finder
      if (relationMode !== 'cofinders' && (isHighlighted || simEdges.length <= 90)) {
        const tipDist = t.radius + 3;
        const fromX = curveOffset !== 0 ? ctrlX : s.x;
        const fromY = curveOffset !== 0 ? ctrlY : s.y;
        const adx = t.x - fromX;
        const ady = t.y - fromY;
        const ad = Math.max(1, Math.sqrt(adx * adx + ady * ady));
        const tipX = t.x - (adx / ad) * tipDist;
        const tipY = t.y - (ady / ad) * tipDist;
        const angle = Math.atan2(ady, adx);
        const arrowLen = isHighlighted ? 8 : 5.5;

        ctx2d.beginPath();
        ctx2d.fillStyle = ctx2d.strokeStyle;
        ctx2d.moveTo(tipX, tipY);
        ctx2d.lineTo(
          tipX - arrowLen * Math.cos(angle - 0.42),
          tipY - arrowLen * Math.sin(angle - 0.42)
        );
        ctx2d.lineTo(
          tipX - arrowLen * Math.cos(angle + 0.42),
          tipY - arrowLen * Math.sin(angle + 0.42)
        );
        ctx2d.closePath();
        ctx2d.fill();
      }

      // Draw weight pill on highlighted edges!
      if (isHighlighted && e.weight >= 2) {
        const midX = curveOffset !== 0 ? (s.x + 2 * ctrlX + t.x) / 4 : (s.x + t.x) / 2;
        const midY = curveOffset !== 0 ? (s.y + 2 * ctrlY + t.y) / 4 : (s.y + t.y) / 2;
        const txt = String(e.weight);
        ctx2d.font = '700 10.5px "Segoe UI", system-ui, sans-serif';
        const tw = ctx2d.measureText(txt).width;
        ctx2d.fillStyle = 'rgba(255,255,255,0.92)';
        ctx2d.fillRect(midX - tw / 2 - 3, midY - 7, tw + 6, 14);
        ctx2d.fillStyle = '#1f2922';
        ctx2d.textAlign = 'center';
        ctx2d.textBaseline = 'middle';
        ctx2d.fillText(txt, midX, midY);
      }
    }

    // 2. Draw Nodes & Labels
    for (let i = 0; i < simNodes.length; i++) {
      const n = simNodes[i];
      const isSelected = n.playerIdx === selectedPlayerIdx;
      const isHovered = i === hoveredSimIdx;
      const isOwn = n.playerIdx === ownIdx;
      const isDimmed =
        activeFocusSimIdx >= 0 && !connectedSimSet.has(i);

      ctx2d.globalAlpha = isDimmed ? 0.18 : 1;

      if (isSelected || isHovered || isOwn) {
        ctx2d.beginPath();
        ctx2d.arc(n.x, n.y, n.radius + 5, 0, Math.PI * 2);
        ctx2d.fillStyle = isOwn
          ? 'rgba(234, 179, 8, 0.28)'
          : 'rgba(30, 86, 63, 0.22)';
        ctx2d.fill();
      }

      ctx2d.beginPath();
      ctx2d.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
      ctx2d.fillStyle = getNodeColor(n.player, ownLow);
      ctx2d.fill();
      ctx2d.lineWidth = isSelected || isHovered ? 2.8 : 1.6;
      ctx2d.strokeStyle = isSelected ? '#111827' : '#ffffff';
      ctx2d.stroke();

      // Label
      const fontSize = isOwn || isSelected ? 13 : 11.5;
      ctx2d.font = `${isOwn || isSelected ? '700' : '600'} ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      const lbl = n.player.label;
      const tw = ctx2d.measureText(lbl).width;
      const ly = n.y + n.radius + 11;

      ctx2d.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx2d.fillRect(n.x - tw / 2 - 3, ly - 7, tw + 6, 14);
      ctx2d.fillStyle = '#1f2922';
      ctx2d.textAlign = 'center';
      ctx2d.textBaseline = 'middle';
      ctx2d.fillText(lbl, n.x, ly);
    }

    ctx2d.globalAlpha = 1;
    ctx2d.restore();
  }

  function requestTick() {
    if (animFrameId !== null) return;
    animFrameId = window.requestAnimationFrame(() => {
      animFrameId = null;
      const rect = canvas.getBoundingClientRect();
      if (simAlpha > 0.008 || draggedSimIdx !== null) {
        stepPhysics(
          rect.width || 800,
          rect.height || 630,
          Math.max(0.05, simAlpha)
        );
        if (draggedSimIdx === null) {
          simAlpha *= 0.92;
        }
        drawCanvas();
        requestTick();
      } else {
        drawCanvas();
      }
    });
  }

  function hitTestNode(sx: number, sy: number): number | null {
    const [wx, wy] = screenToWorld(sx, sy);
    for (let i = simNodes.length - 1; i >= 0; i--) {
      const n = simNodes[i];
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= (n.radius + 5) * (n.radius + 5)) {
        return i;
      }
    }
    return null;
  }

  // Canvas pointer events
  canvas.addEventListener('mousedown', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;
    const hit = hitTestNode(sx, sy);
    dragMoved = false;
    if (hit !== null) {
      draggedSimIdx = hit;
      simNodes[hit].pinned = true;
      canvas.style.cursor = 'grabbing';
    } else {
      isPanning = true;
      panStartX = ev.clientX - camX;
      panStartY = ev.clientY - camY;
      canvas.style.cursor = 'grabbing';
    }
  });

  window.addEventListener('mousemove', onWindowMouseMove);
  window.addEventListener('mouseup', onWindowMouseUp);

  function onWindowMouseMove(ev: MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;

    if (draggedSimIdx !== null) {
      dragMoved = true;
      const [wx, wy] = screenToWorld(sx, sy);
      simNodes[draggedSimIdx].x = wx;
      simNodes[draggedSimIdx].y = wy;
      simAlpha = 0.25;
      requestTick();
      return;
    }

    if (isPanning) {
      dragMoved = true;
      camX = ev.clientX - panStartX;
      camY = ev.clientY - panStartY;
      drawCanvas();
      return;
    }

    if (
      sx >= 0 &&
      sy >= 0 &&
      sx <= rect.width &&
      sy <= rect.height
    ) {
      const hit = hitTestNode(sx, sy);
      if (hit !== hoveredSimIdx) {
        hoveredSimIdx = hit;
        canvas.style.cursor = hit !== null ? 'pointer' : 'grab';
        drawCanvas();
      }
    }
  }

  function onWindowMouseUp() {
    if (draggedSimIdx !== null) {
      const clickedNode = simNodes[draggedSimIdx];
      const isFocusAnchor =
        focusPlayerIdx !== 'ALL' && clickedNode.playerIdx === focusPlayerIdx;
      if (!dragMoved) {
        selectedPlayerIdx = clickedNode.playerIdx;
        renderInspector();
      }
      if (!isFocusAnchor && !dragMoved) {
        clickedNode.pinned = false;
      }
      draggedSimIdx = null;
      canvas.style.cursor = 'grab';
      drawCanvas();
    }
    if (isPanning) {
      isPanning = false;
      canvas.style.cursor = 'grab';
    }
  }

  canvas.addEventListener('dblclick', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const hit = hitTestNode(ev.clientX - rect.left, ev.clientY - rect.top);
    if (hit !== null) {
      const pIdx = simNodes[hit].playerIdx;
      focusPlayerIdx = pIdx;
      selectedPlayerIdx = pIdx;
      const sel = container.querySelector('#ng-focus') as HTMLSelectElement | null;
      if (sel) sel.value = String(pIdx);
      rebuildSubgraph();
    }
  });

  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.14 : 0.88;
      camScale = Math.max(0.35, Math.min(3.5, camScale * factor));
      drawCanvas();
    },
    { passive: false }
  );

  function renderInspector() {
    if (!graph) return;
    const inspEl = container.querySelector('#ng-inspector') as HTMLElement;
    const p = graph.players[selectedPlayerIdx];
    if (!p) return;

    // Compute relationships of selectedPlayerIdx across the FULL regional graph
    const myFinders: { idx: number; label: string; finds: number; intOnly: number }[] = [];
    const myHiders: { idx: number; label: string; finds: number; intOnly: number }[] = [];
    const outMap = new Map<number, number>();
    const inMap = new Map<number, number>();

    for (const [hIdx, fIdx, fCnt, iCnt, topDept] of graph.hiderFinderEdges) {
      if (deptFilter !== 'ALL' && topDept !== deptFilter) continue;
      if (hIdx === selectedPlayerIdx && (fCnt > 0 || iCnt > 0)) {
        myFinders.push({
          idx: fIdx,
          label: graph.players[fIdx].label,
          finds: fCnt,
          intOnly: iCnt,
        });
        if (fCnt > 0) outMap.set(fIdx, fCnt);
      }
      if (fIdx === selectedPlayerIdx && (fCnt > 0 || iCnt > 0)) {
        myHiders.push({
          idx: hIdx,
          label: graph.players[hIdx].label,
          finds: fCnt,
          intOnly: iCnt,
        });
        if (fCnt > 0) inMap.set(hIdx, fCnt);
      }
    }

    myFinders.sort((a, b) => b.finds - a.finds || b.intOnly - a.intOnly);
    myHiders.sort((a, b) => b.finds - a.finds || b.intOnly - a.intOnly);

    // Top reciprocal partners (min/sum of bidirectional finds)
    const mutuals: { idx: number; label: string; theyFoundMine: number; iFoundTheirs: number }[] = [];
    for (const [otherIdx, theyFoundMine] of outMap.entries()) {
      const iFoundTheirs = inMap.get(otherIdx) || 0;
      if (theyFoundMine > 0 && iFoundTheirs > 0) {
        mutuals.push({
          idx: otherIdx,
          label: graph.players[otherIdx].label,
          theyFoundMine,
          iFoundTheirs,
        });
      }
    }
    mutuals.sort(
      (a, b) =>
        Math.min(b.theyFoundMine, b.iFoundTheirs) * 2 +
        b.theyFoundMine +
        b.iFoundTheirs -
        (Math.min(a.theyFoundMine, a.iFoundTheirs) * 2 +
          a.theyFoundMine +
          a.iFoundTheirs)
    );

    // Same-day co-finders
    const buddies: { idx: number; label: string; cnt: number; lastDt: string }[] = [];
    for (const [p1, p2, cnt, lastDt, topDept] of graph.coFinderEdges) {
      if (deptFilter !== 'ALL' && topDept !== deptFilter) continue;
      if (p1 === selectedPlayerIdx) {
        buddies.push({
          idx: p2,
          label: graph.players[p2].label,
          cnt,
          lastDt,
        });
      } else if (p2 === selectedPlayerIdx) {
        buddies.push({
          idx: p1,
          label: graph.players[p1].label,
          cnt,
          lastDt,
        });
      }
    }
    buddies.sort((a, b) => b.cnt - a.cnt);

    const solveRate =
      p.interested > 0 ? Math.round((p.found / p.interested) * 100) : 0;

    inspEl.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:10px;">
        <div>
          <div style="font-size:12px; font-weight:700; color:var(--text-muted); text-transform:uppercase;">
            Profil Réseau Régional
          </div>
          <h3 style="margin:2px 0 0; font-size:20px; color:var(--primary);">
            ${esc(p.label)}
            <span class="badge badge-green" style="vertical-align:middle; margin-left:4px;">Dép. ${esc(p.mainDept)}</span>
          </h3>
        </div>
        ${
          focusPlayerIdx !== selectedPlayerIdx
            ? `<button class="btn btn-primary btn-sm" id="btn-center-selected">🎯 Centrer le graphe</button>`
            : `<span class="badge badge-amber">Au centre</span>`
        }
      </div>

      <div style="display:grid; grid-template-columns:repeat(2, 1fr); gap:8px; margin-bottom:14px;">
        <div style="background:var(--bg-subtle); padding:8px 10px; border-radius:8px;">
          <div style="font-size:17px; font-weight:800; color:var(--primary);">${fmtNum(p.hidden)}</div>
          <div style="font-size:11.5px; color:var(--text-muted);">Cistes cachées (région)</div>
        </div>
        <div style="background:var(--bg-subtle); padding:8px 10px; border-radius:8px;">
          <div style="font-size:17px; font-weight:800; color:#15803d;">${fmtNum(p.found)}</div>
          <div style="font-size:11.5px; color:var(--text-muted);">Trouvées (${solveRate}% des ${fmtNum(p.interested)} ouvertes)</div>
        </div>
        <div style="background:var(--bg-subtle); padding:8px 10px; border-radius:8px;">
          <div style="font-size:17px; font-weight:800; color:var(--amber);">⚡ ${fmtNum(p.prems)}</div>
          <div style="font-size:11.5px; color:var(--text-muted);">Prem's décrochés (1er trouveur)</div>
        </div>
        <div style="background:var(--bg-subtle); padding:8px 10px; border-radius:8px;">
          <div style="font-size:17px; font-weight:800; color:var(--blue);">${fmtNum(mutuals.length)}</div>
          <div style="font-size:11.5px; color:var(--text-muted);">Duos réciproques (Cacheur ↔ Trouveur)</div>
        </div>
      </div>

      <div style="max-height: 415px; overflow-y: auto; padding-right: 4px; display:flex; flex-direction:column; gap:12px;">
        ${
          mutuals.length > 0
            ? `
          <div>
            <div style="font-size:12.5px; font-weight:700; color:var(--text-muted); margin-bottom:5px;">
              🔄 ÉCHANGES RÉCIPROQUES (${esc(p.label)} ↔ Autre)
            </div>
            ${mutuals
              .slice(0, 6)
              .map(
                (m) => `
              <div data-jump-p="${m.idx}" style="display:flex; justify-content:space-between; font-size:13px; padding:5px 8px; border-radius:6px; background:var(--bg-subtle); margin-bottom:4px; cursor:pointer;">
                <strong>${esc(m.label)}</strong>
                <span>🟢 ${m.theyFoundMine} reçues • 🔵 ${m.iFoundTheirs} trouvées</span>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }

        ${
          myFinders.length > 0
            ? `
          <div>
            <div style="font-size:12.5px; font-weight:700; color:var(--text-muted); margin-bottom:5px;">
              🟢 SES TROUVEURS LES PLUS FIDÈLES (sur les cistes de ${esc(p.label)})
            </div>
            ${myFinders
              .slice(0, 6)
              .map(
                (f) => `
              <div data-jump-p="${f.idx}" style="display:flex; justify-content:space-between; font-size:13px; padding:5px 8px; border-radius:6px; background:#f0fdf4; margin-bottom:4px; cursor:pointer;">
                <strong>${esc(f.label)}</strong>
                <span><strong>${f.finds}</strong> trouvées${f.intOnly > 0 ? ` (+${f.intOnly} à l'étude)` : ''}</span>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }

        ${
          myHiders.length > 0
            ? `
          <div>
            <div style="font-size:12.5px; font-weight:700; color:var(--text-muted); margin-bottom:5px;">
              🔵 SES CACHEURS FAVORIS (trouvés par ${esc(p.label)})
            </div>
            ${myHiders
              .slice(0, 6)
              .map(
                (h) => `
              <div data-jump-p="${h.idx}" style="display:flex; justify-content:space-between; font-size:13px; padding:5px 8px; border-radius:6px; background:#eff6ff; margin-bottom:4px; cursor:pointer;">
                <strong>${esc(h.label)}</strong>
                <span><strong>${h.finds}</strong> trouvées${h.intOnly > 0 ? ` (+${h.intOnly} à l'étude)` : ''}</span>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }

        ${
          buddies.length > 0
            ? `
          <div>
            <div style="font-size:12.5px; font-weight:700; color:var(--text-muted); margin-bottom:5px;">
              👯 COMPAGNONS DE SORTIE (même ciste le même jour)
            </div>
            ${buddies
              .slice(0, 6)
              .map(
                (b) => `
              <div data-jump-p="${b.idx}" style="display:flex; justify-content:space-between; font-size:13px; padding:5px 8px; border-radius:6px; background:#fefce8; margin-bottom:4px; cursor:pointer;">
                <strong>${esc(b.label)}</strong>
                <span><strong>${b.cnt}</strong> cistes ensemble (dern. ${esc(b.lastDt)})</span>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }
      </div>
    `;

    inspEl.querySelector('#btn-center-selected')?.addEventListener('click', () => {
      focusPlayerIdx = selectedPlayerIdx;
      const sel = container.querySelector('#ng-focus') as HTMLSelectElement | null;
      if (sel) sel.value = String(selectedPlayerIdx);
      rebuildSubgraph();
    });

    inspEl.querySelectorAll('[data-jump-p]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number((el as HTMLElement).dataset.jumpP);
        selectedPlayerIdx = idx;
        // If idx isn't in current visible simNodes, center on them so they appear!
        if (!simNodes.some((n) => n.playerIdx === idx)) {
          focusPlayerIdx = idx;
          const sel = container.querySelector('#ng-focus') as HTMLSelectElement | null;
          if (sel) sel.value = String(idx);
          rebuildSubgraph();
        } else {
          drawCanvas();
          renderInspector();
        }
      });
    });
  }

  // Wire toolbar controls
  container.querySelectorAll('[data-rmode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      relationMode = (btn as HTMLElement).dataset.rmode as GraphRelationMode;
      container.querySelectorAll('[data-rmode]').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      rebuildSubgraph();
    });
  });

  const focusSel = container.querySelector('#ng-focus') as HTMLSelectElement;
  focusSel.addEventListener('change', () => {
    if (focusSel.value === 'ALL') {
      focusPlayerIdx = 'ALL';
    } else {
      focusPlayerIdx = Number(focusSel.value);
      selectedPlayerIdx = focusPlayerIdx;
    }
    rebuildSubgraph();
  });

  const deptSel = container.querySelector('#ng-dept') as HTMLSelectElement;
  deptSel.addEventListener('change', () => {
    deptFilter = deptSel.value;
    rebuildSubgraph();
  });

  const maxNodesSel = container.querySelector('#ng-maxnodes') as HTMLSelectElement;
  maxNodesSel.addEventListener('change', () => {
    maxNodes = Number(maxNodesSel.value) || 45;
    rebuildSubgraph();
  });

  const minWeightSel = container.querySelector('#ng-minweight') as HTMLSelectElement;
  minWeightSel.addEventListener('change', () => {
    minWeight = Number(minWeightSel.value) || 3;
    rebuildSubgraph();
  });

  container.querySelector('#ng-reset-rochelle')?.addEventListener('click', () => {
    focusPlayerIdx = ownIdx;
    selectedPlayerIdx = ownIdx;
    deptFilter = 'ALL';
    focusSel.value = String(ownIdx);
    deptSel.value = 'ALL';
    rebuildSubgraph();
  });

  container.querySelector('#ng-zoom-in')?.addEventListener('click', () => {
    camScale = Math.min(3.5, camScale * 1.25);
    drawCanvas();
  });
  container.querySelector('#ng-zoom-out')?.addEventListener('click', () => {
    camScale = Math.max(0.35, camScale * 0.8);
    drawCanvas();
  });
  container.querySelector('#ng-zoom-fit')?.addEventListener('click', () => {
    camX = 0;
    camY = 0;
    camScale = 1;
    drawCanvas();
  });

  const onResize = () => {
    resizeCanvas();
    drawCanvas();
  };
  window.addEventListener('resize', onResize);

  // Initial layout
  setTimeout(() => rebuildSubgraph(), 20);

  return () => {
    if (animFrameId !== null) window.cancelAnimationFrame(animFrameId);
    window.removeEventListener('mousemove', onWindowMouseMove);
    window.removeEventListener('mouseup', onWindowMouseUp);
    window.removeEventListener('resize', onResize);
  };
}
