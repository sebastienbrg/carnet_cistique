import L from 'leaflet';
import { type AppContext, esc, fmtNum } from '../uiHelpers';
import type { DeptPulseEntry } from '../types';

type MapMode = 'pulse' | 'density';
type PulseWindow = 'rolling4' | 'quarter' | 'cumulative';
type DensityMetric = 'total' | 'active' | 'survival';

function heatColor(ratio: number): string {
  const t = Math.max(0, Math.min(1, ratio));
  if (t <= 0.01) return '#fdfaf2';
  if (t < 0.15) return '#fde68a';
  if (t < 0.32) return '#fbbf24';
  if (t < 0.5) return '#f97316';
  if (t < 0.7) return '#ea580c';
  if (t < 0.86) return '#dc2626';
  return '#881337';
}

function densityColor(ratio: number): string {
  const t = Math.max(0, Math.min(1, ratio));
  if (t <= 0.02) return '#f3f7f4';
  if (t < 0.18) return '#cce5d8';
  if (t < 0.36) return '#88c4a6';
  if (t < 0.55) return '#479b74';
  if (t < 0.75) return '#23704e';
  return '#11422c';
}

export function renderFrancePulseView(
  container: HTMLElement,
  ctx: AppContext
): () => void {
  const { pulseData, deptGeoJson } = ctx;
  const quarters = pulseData.quarters;
  const numQ = quarters.length;

  let mode: MapMode = 'pulse';
  let pulseWindow: PulseWindow = 'rolling4';
  let densityMetric: DensityMetric = 'total';
  let currentQ = Math.max(0, numQ - 1);
  let isPlaying = false;
  let speedMs = 260;
  let showSubzoneBubbles = true;
  let showMyFindsOverlay = Boolean(ctx.snapshot);
  let selectedDeptCode = '38';
  let timerId: number | null = null;

  // Precompute national total per quarter for the timeline sparkline
  const nationalPerQ = new Array<number>(numQ).fill(0);
  for (const d of Object.values(pulseData.departments)) {
    for (let i = 0; i < numQ; i++) {
      nationalPerQ[i] += d.qCreated[i] || 0;
    }
  }
  const maxNationalQ = Math.max(1, ...nationalPerQ);

  // Precompute found ciste quarter index for optional personal overlay
  const qIndexMap = new Map<string, number>();
  quarters.forEach((q, idx) => qIndexMap.set(q, idx));
  const datedPersonalGeo = ctx.geocodedFinds
    .map((g) => {
      const m = /^(\d{4})-(\d{2})/.exec(g.ciste.dateIso);
      if (!m) return null;
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const qStr = `${y}-Q${Math.floor((mo - 1) / 3) + 1}`;
      const qi = qIndexMap.get(qStr);
      return qi !== undefined ? { g, qi } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  function getDeptWindowVal(d: DeptPulseEntry, qi: number): number {
    if (pulseWindow === 'quarter') {
      return d.qCreated[qi] || 0;
    }
    if (pulseWindow === 'rolling4') {
      let sum = 0;
      for (let k = Math.max(0, qi - 3); k <= qi; k++) {
        sum += d.qCreated[k] || 0;
      }
      return sum;
    }
    let sum = 0;
    for (let k = 0; k <= qi; k++) {
      sum += d.qCreated[k] || 0;
    }
    return sum;
  }

  function getSubzoneWindowVal(qArr: number[], qi: number): number {
    if (pulseWindow === 'quarter') return qArr[qi] || 0;
    if (pulseWindow === 'rolling4') {
      let s = 0;
      for (let k = Math.max(0, qi - 3); k <= qi; k++) s += qArr[k] || 0;
      return s;
    }
    let s = 0;
    for (let k = 0; k <= qi; k++) s += qArr[k] || 0;
    return s;
  }

  container.innerHTML = `
    <div class="pulse-controls no-print">
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;">
        <div class="pill-group">
          <button class="pill-btn active" id="mode-pulse">🔥 Pulse Temporel (Timelapse 2002 → 2026)</button>
          <button class="pill-btn" id="mode-density">📊 Densité des Cistes en France (${fmtNum(pulseData.totalFranceCistes)})</button>
        </div>

        <div id="pulse-options-bar" style="display:flex; flex-wrap:wrap; align-items:center; gap:10px;">
          <select id="sel-pulse-window" class="input-control" style="padding:5px 10px;">
            <option value="rolling4" selected>Vague glissante sur 1 an (4 trim.)</option>
            <option value="quarter">Créations du trimestre seul</option>
            <option value="cumulative">Cumul historique depuis 2002</option>
          </select>
          <label style="display:inline-flex; align-items:center; gap:5px; font-size:13.5px; cursor:pointer;">
            <input type="checkbox" id="chk-subzones" checked />
            🔴 Bulles sous-zones (${fmtNum(pulseData.subzones.length)})
          </label>
          ${
            ctx.snapshot
              ? `
            <label style="display:inline-flex; align-items:center; gap:5px; font-size:13.5px; cursor:pointer;">
              <input type="checkbox" id="chk-my-overlay" checked />
              ✨ Nos trouvailles en direct
            </label>
          `
              : ''
          }
        </div>

        <div id="density-options-bar" style="display:none; flex-wrap:wrap; align-items:center; gap:10px;">
          <label style="font-size:13.5px; font-weight:600;">Métrique :</label>
          <select id="sel-density-metric" class="input-control" style="padding:5px 10px;">
            <option value="total" selected>Total des cistes cachées</option>
            <option value="active">Cistes actuellement Actives</option>
            <option value="survival">Taux de survie (% encore actives)</option>
          </select>
        </div>
      </div>

      <!-- Timelapse Player Bar -->
      <div id="timelapse-player">
        <div class="scrubber-row">
          <button class="btn btn-primary" id="btn-play-pulse" style="min-width:130px;">
            ▶ Lancer (2002→)
          </button>
          <select id="sel-speed" class="input-control" style="padding:6px 9px;" title="Vitesse de lecture">
            <option value="750">Vitesse 0,5× (Lent)</option>
            <option value="420">Vitesse 1× (Normal)</option>
            <option value="220" selected>Vitesse 2× (Rapide)</option>
            <option value="110">Vitesse 4× (Très rapide)</option>
            <option value="55">Vitesse 8× (Éclair)</option>
          </select>
          <input
            type="range"
            id="q-slider"
            class="scrubber-slider"
            min="0"
            max="${numQ - 1}"
            value="${currentQ}"
          />
          <div class="quarter-readout" id="q-readout">${esc(quarters[currentQ])}</div>
        </div>

        <!-- National Creation Sparkline -->
        <div id="national-sparkline" style="display:flex; align-items:flex-end; height:42px; gap:1px; margin-top:8px; cursor:pointer;" title="Cliquez sur une barre pour aller à cette période">
          ${nationalPerQ
            .map((val, idx) => {
              const h = Math.max(3, Math.round((val / maxNationalQ) * 40));
              return `<div data-qidx="${idx}" style="flex:1; height:${h}px; background:${
                idx === currentQ ? '#dc2626' : '#e5dec9'
              }; border-radius:2px 2px 0 0;" title="${quarters[idx]} : ${fmtNum(val)} nouvelles cistes en France"></div>`;
            })
            .join('')}
        </div>

        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; margin-top:8px; gap:8px;">
          <div id="pulse-live-caption" style="font-size:13.5px; font-weight:600; color:var(--text);"></div>
          <div class="legend-scale">
            <span>Peu de nouveautés</span>
            <span class="legend-swatch" style="background:#fdfaf2"></span>
            <span class="legend-swatch" style="background:#fde68a"></span>
            <span class="legend-swatch" style="background:#f97316"></span>
            <span class="legend-swatch" style="background:#dc2626"></span>
            <span class="legend-swatch" style="background:#881337"></span>
            <span>Forte éclosion de cistes 🔥</span>
          </div>
        </div>
      </div>
    </div>

    <div class="map-split">
      <div>
        <div id="france-leaflet-map" class="map-box"></div>
      </div>

      <div>
        <div class="card" id="dept-detail-card"></div>
        <div class="card" id="top-depts-card" style="margin-bottom:0;"></div>
      </div>
    </div>
  `;

  const mapEl = container.querySelector('#france-leaflet-map') as HTMLElement;
  const canvasRenderer = L.canvas({ padding: 0.4 });
  const map = L.map(mapEl, {
    preferCanvas: true,
    renderer: canvasRenderer,
  }).setView([46.55, 2.45], 6);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap',
    maxZoom: 18,
  }).addTo(map);

  // Build department polygons once and keep references for 60 FPS style updates
  const deptLayers = new Map<string, L.Path>();
  const geoLayer = L.geoJSON(deptGeoJson, {
    style: () => ({
      color: '#6b7280',
      weight: 1.1,
      fillColor: '#fdfaf2',
      fillOpacity: 0.82,
    }),
    onEachFeature: (feature, layer) => {
      const code = String(feature.properties?.code || '');
      const nom = String(feature.properties?.nom || code);
      deptLayers.set(code, layer as L.Path);
      layer.on('click', () => {
        selectedDeptCode = code;
        updateVisuals();
      });
      layer.bindTooltip(`<strong>${esc(nom)} (${esc(code)})</strong>`, {
        sticky: true,
      });
    },
  }).addTo(map);

  // Build subzone circleMarkers once for 60 FPS updates
  const subzoneLayerGroup = L.layerGroup().addTo(map);
  const subzoneMarkers = pulseData.subzones.map((sz) => {
    const cm = L.circleMarker([sz.lat, sz.lon], {
      renderer: canvasRenderer,
      radius: 4,
      color: '#7f1d1d',
      weight: 0.6,
      fillColor: '#dc2626',
      fillOpacity: 0.7,
    });
    cm.bindTooltip(`<strong>${esc(sz.name)}</strong> (Dép. ${esc(sz.dept)})`);
    cm.on('click', () => {
      selectedDeptCode = sz.dept;
      updateVisuals();
    });
    subzoneLayerGroup.addLayer(cm);
    return { sz, cm };
  });

  const personalOverlayGroup = L.layerGroup().addTo(map);

  // Reference scales so heat colors remain consistent while animating across 2002->2026!
  let refRollingMax = 1;
  let refQuarterMax = 1;
  let refCumMax = 1;
  for (const d of Object.values(pulseData.departments)) {
    refCumMax = Math.max(refCumMax, d.total);
    for (let i = 0; i < numQ; i++) {
      refQuarterMax = Math.max(refQuarterMax, d.qCreated[i] || 0);
      let r4 = 0;
      for (let k = Math.max(0, i - 3); k <= i; k++) r4 += d.qCreated[k] || 0;
      refRollingMax = Math.max(refRollingMax, r4);
    }
  }
  // Use ~65th-85th visual ceiling (sqrt scale) so dynamic range pops clearly across all regions
  const scaleRolling = Math.max(20, refRollingMax * 0.55);
  const scaleQuarter = Math.max(10, refQuarterMax * 0.5);
  const scaleTotal = Math.max(100, refCumMax * 0.7);
  const scaleActive = Math.max(
    80,
    Math.max(1, ...Object.values(pulseData.departments).map((d) => d.active)) * 0.7
  );

  function updateVisuals() {
    const qReadout = container.querySelector('#q-readout') as HTMLElement | null;
    const qSlider = container.querySelector('#q-slider') as HTMLInputElement | null;
    if (qReadout) qReadout.textContent = quarters[currentQ];
    if (qSlider) qSlider.value = String(currentQ);

    // Highlight sparkline bar
    const bars = container.querySelectorAll('#national-sparkline > div');
    bars.forEach((b, idx) => {
      (b as HTMLElement).style.background =
        idx === currentQ
          ? '#dc2626'
          : idx < currentQ
          ? '#f59e0b'
          : '#e5dec9';
    });

    // Update department polygon colors in-place
    let franceWindowSum = 0;
    const ranking: { d: DeptPulseEntry; val: number }[] = [];

    for (const [code, layer] of deptLayers.entries()) {
      const d = pulseData.departments[code];
      const isSel = code === selectedDeptCode;
      if (!d) {
        layer.setStyle({
          fillColor: '#f3f4f6',
          fillOpacity: 0.5,
          weight: isSel ? 2.5 : 1,
          color: isSel ? '#111827' : '#9ca3af',
        });
        continue;
      }

      if (mode === 'pulse') {
        const val = getDeptWindowVal(d, currentQ);
        franceWindowSum += val;
        ranking.push({ d, val });
        const denom =
          pulseWindow === 'quarter'
            ? scaleQuarter
            : pulseWindow === 'rolling4'
            ? scaleRolling
            : scaleTotal;
        const ratio = Math.sqrt(val / denom);
        layer.setStyle({
          fillColor: heatColor(ratio),
          fillOpacity: 0.84,
          weight: isSel ? 2.8 : 1.1,
          color: isSel ? '#111827' : '#78716c',
        });
        layer.setTooltipContent(
          `<strong>${esc(d.name)} (${esc(code)})</strong><br/>` +
            `${
              pulseWindow === 'cumulative'
                ? 'Cumul à cette date'
                : pulseWindow === 'rolling4'
                ? 'Nouvelles sur 12 mois'
                : 'Nouvelles ce trimestre'
            } : <strong>+${fmtNum(val)}</strong> cistes`
        );
      } else {
        let val = d.total;
        let ratio = 0;
        let label = '';
        if (densityMetric === 'total') {
          val = d.total;
          ratio = Math.sqrt(d.total / scaleTotal);
          label = `${fmtNum(d.total)} cistes au total (${fmtNum(d.active)} actives)`;
        } else if (densityMetric === 'active') {
          val = d.active;
          ratio = Math.sqrt(d.active / scaleActive);
          label = `${fmtNum(d.active)} cistes actives`;
        } else {
          val = d.total > 0 ? Math.round((d.active / d.total) * 100) : 0;
          ratio = Math.max(0, (val - 35) / 60);
          label = `${val}% toujours actives (${fmtNum(d.active)} / ${fmtNum(d.total)})`;
        }
        ranking.push({ d, val });
        layer.setStyle({
          fillColor: densityColor(ratio),
          fillOpacity: 0.85,
          weight: isSel ? 2.8 : 1.1,
          color: isSel ? '#111827' : '#6b7280',
        });
        layer.setTooltipContent(
          `<strong>${esc(d.name)} (${esc(code)})</strong><br/>${label}`
        );
      }
    }

    // Update subzone pulse bubbles
    if (mode === 'pulse' && showSubzoneBubbles) {
      if (!map.hasLayer(subzoneLayerGroup)) map.addLayer(subzoneLayerGroup);
      for (const { sz, cm } of subzoneMarkers) {
        const val = getSubzoneWindowVal(sz.qCreated, currentQ);
        if (val <= 0) {
          cm.setRadius(0);
          cm.setStyle({ opacity: 0, fillOpacity: 0 });
        } else {
          const r =
            pulseWindow === 'cumulative'
              ? Math.min(14, 2 + Math.sqrt(val) * 0.35)
              : Math.min(18, 2.5 + Math.sqrt(val) * 1.15);
          cm.setRadius(r);
          cm.setStyle({
            opacity: 0.85,
            fillOpacity: 0.65,
            fillColor: val > 18 ? '#991b1b' : val > 6 ? '#dc2626' : '#f97316',
          });
          cm.setTooltipContent(
            `<strong>${esc(sz.name)}</strong> (Dép. ${esc(sz.dept)}) : <strong>+${fmtNum(val)}</strong> cistes`
          );
        }
      }
    } else {
      if (map.hasLayer(subzoneLayerGroup)) map.removeLayer(subzoneLayerGroup);
    }

    // Update personal finds overlay up to currentQ
    personalOverlayGroup.clearLayers();
    let myFindsCountAtQ = 0;
    if (mode === 'pulse' && showMyFindsOverlay && datedPersonalGeo.length > 0) {
      for (const item of datedPersonalGeo) {
        if (item.qi <= currentQ) {
          myFindsCountAtQ++;
          const isRecentBurst = item.qi >= currentQ - 1;
          const m = L.circleMarker([item.g.lat, item.g.lon], {
            renderer: canvasRenderer,
            radius: isRecentBurst ? 5.5 : 3,
            color: isRecentBurst ? '#fef08a' : '#064e3b',
            weight: isRecentBurst ? 1.8 : 0.6,
            fillColor: isRecentBurst ? '#22c55e' : '#10b981',
            fillOpacity: isRecentBurst ? 0.95 : 0.65,
          });
          personalOverlayGroup.addLayer(m);
        }
      }
    }

    // Live caption
    const captionEl = container.querySelector('#pulse-live-caption');
    if (captionEl && mode === 'pulse') {
      const wLabel =
        pulseWindow === 'rolling4'
          ? 'créées sur les 12 derniers mois'
          : pulseWindow === 'quarter'
          ? 'créées durant ce trimestre'
          : 'créées au total en France à cette date';
      captionEl.innerHTML =
        `🇫🇷 <strong>${esc(quarters[currentQ])}</strong> : <strong>+${fmtNum(franceWindowSum)}</strong> cistes ${wLabel}` +
        (showMyFindsOverlay && ctx.snapshot
          ? ` • 🟢 Nos trouvailles cumulées : <strong>${fmtNum(myFindsCountAtQ)}</strong>`
          : '');
    }

    renderSideCards(ranking);
  }

  function renderSideCards(ranking: { d: DeptPulseEntry; val: number }[]) {
    const detailEl = container.querySelector('#dept-detail-card') as HTMLElement;
    const topEl = container.querySelector('#top-depts-card') as HTMLElement;

    const sel = pulseData.departments[selectedDeptCode];
    if (sel) {
      const survivalPct =
        sel.total > 0 ? Math.round((sel.active / sel.total) * 100) : 0;
      const maxDQ = Math.max(1, ...sel.qCreated);
      detailEl.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:baseline;">
          <h3 class="card-title">📍 ${esc(sel.name)} (${esc(sel.dept)})</h3>
          <a href="https://cartos.cistes.net/cartocistes/cartographie${esc(sel.dept)}/" target="_blank" rel="noopener" style="font-size:13px;">Cartociste ↗</a>
        </div>
        <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin:12px 0;">
          <div style="background:var(--bg-subtle); padding:8px; border-radius:8px; text-align:center;">
            <div style="font-size:18px; font-weight:800; color:var(--primary);">${fmtNum(sel.total)}</div>
            <div style="font-size:11.5px; color:var(--text-muted);">Total créées</div>
          </div>
          <div style="background:var(--bg-subtle); padding:8px; border-radius:8px; text-align:center;">
            <div style="font-size:18px; font-weight:800; color:#15803d;">${fmtNum(sel.active)}</div>
            <div style="font-size:11.5px; color:var(--text-muted);">Actives (${survivalPct}%)</div>
          </div>
          <div style="background:var(--bg-subtle); padding:8px; border-radius:8px; text-align:center;">
            <div style="font-size:18px; font-weight:800; color:var(--crimson);">+${fmtNum(getDeptWindowVal(sel, currentQ))}</div>
            <div style="font-size:11.5px; color:var(--text-muted);">En ${esc(quarters[currentQ])}</div>
          </div>
        </div>
        <div style="font-size:12.5px; font-weight:700; color:var(--text-muted); margin-bottom:4px;">
          HISTORIQUE DES CRÉATIONS (2002 → 2026)
        </div>
        <div style="display:flex; align-items:flex-end; height:44px; gap:1px; margin-bottom:12px;">
          ${sel.qCreated
            .map((v, i) => {
              const h = Math.max(2, Math.round((v / maxDQ) * 42));
              return `<div style="flex:1; height:${h}px; background:${
                i === currentQ ? '#dc2626' : '#88c4a6'
              };" title="${quarters[i]} : +${v}"></div>`;
            })
            .join('')}
        </div>
        <div style="font-size:12.5px; font-weight:700; color:var(--text-muted); margin-bottom:5px;">
          TOP CACHEURS DU DÉPARTEMENT
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">
          ${sel.topCacheurs
            .map(
              ([name, cnt]) =>
                `<span class="badge badge-green">${esc(name)} (${fmtNum(cnt)})</span>`
            )
            .join('')}
        </div>
      `;
    }

    ranking.sort((a, b) => b.val - a.val);
    const top10 = ranking.slice(0, 10);
    topEl.innerHTML = `
      <h3 class="card-title" style="margin-bottom:10px;">
        ${
          mode === 'pulse'
            ? `🔥 Top 10 Départements en ébullition (${esc(quarters[currentQ])})`
            : '🏆 Top 10 Départements de France'
        }
      </h3>
      <div style="display:flex; flex-direction:column; gap:6px;">
        ${top10
          .map(
            ({ d, val }, i) => `
          <div data-pick-dept="${esc(d.dept)}" style="display:flex; justify-content:space-between; align-items:center; padding:6px 9px; border-radius:7px; background:${
            d.dept === selectedDeptCode ? 'var(--primary-light)' : 'var(--bg-subtle)'
          }; cursor:pointer; font-size:13.5px;">
            <span><strong>${i + 1}.</strong> ${esc(d.name)} (${esc(d.dept)})</span>
            <strong>${mode === 'pulse' ? `+${fmtNum(val)}` : densityMetric === 'survival' ? `${val}%` : fmtNum(val)}</strong>
          </div>
        `
          )
          .join('')}
      </div>
    `;

    topEl.querySelectorAll('[data-pick-dept]').forEach((el) => {
      el.addEventListener('click', () => {
        selectedDeptCode = (el as HTMLElement).dataset.pickDept || '38';
        updateVisuals();
      });
    });
  }

  function stopPlayback() {
    isPlaying = false;
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    const btn = container.querySelector('#btn-play-pulse');
    if (btn) btn.textContent = '▶ Lancer le Timelapse';
  }

  function startPlayback() {
    stopPlayback();
    if (currentQ >= numQ - 1) {
      currentQ = 0;
    }
    isPlaying = true;
    const btn = container.querySelector('#btn-play-pulse');
    if (btn) btn.textContent = '⏸ Pause';
    timerId = window.setInterval(() => {
      if (currentQ < numQ - 1) {
        currentQ++;
        updateVisuals();
      } else {
        stopPlayback();
      }
    }, speedMs);
  }

  // Wire controls
  const btnModePulse = container.querySelector('#mode-pulse') as HTMLElement;
  const btnModeDensity = container.querySelector('#mode-density') as HTMLElement;
  const pulseOpts = container.querySelector('#pulse-options-bar') as HTMLElement;
  const densityOpts = container.querySelector('#density-options-bar') as HTMLElement;
  const playerBox = container.querySelector('#timelapse-player') as HTMLElement;

  btnModePulse.addEventListener('click', () => {
    mode = 'pulse';
    btnModePulse.classList.add('active');
    btnModeDensity.classList.remove('active');
    pulseOpts.style.display = 'flex';
    densityOpts.style.display = 'none';
    playerBox.style.display = 'block';
    updateVisuals();
  });

  btnModeDensity.addEventListener('click', () => {
    stopPlayback();
    mode = 'density';
    btnModeDensity.classList.add('active');
    btnModePulse.classList.remove('active');
    pulseOpts.style.display = 'none';
    densityOpts.style.display = 'flex';
    playerBox.style.display = 'none';
    updateVisuals();
  });

  container.querySelector('#btn-play-pulse')?.addEventListener('click', () => {
    if (isPlaying) stopPlayback();
    else startPlayback();
  });

  (container.querySelector('#sel-speed') as HTMLSelectElement).addEventListener(
    'change',
    (e) => {
      speedMs = Number((e.target as HTMLSelectElement).value) || 220;
      if (isPlaying) startPlayback();
    }
  );

  (container.querySelector('#q-slider') as HTMLInputElement).addEventListener(
    'input',
    (e) => {
      stopPlayback();
      currentQ = Number((e.target as HTMLInputElement).value);
      updateVisuals();
    }
  );

  container.querySelectorAll('[data-qidx]').forEach((bar) => {
    bar.addEventListener('click', () => {
      stopPlayback();
      currentQ = Number((bar as HTMLElement).dataset.qidx);
      updateVisuals();
    });
  });

  (
    container.querySelector('#sel-pulse-window') as HTMLSelectElement
  ).addEventListener('change', (e) => {
    pulseWindow = (e.target as HTMLSelectElement).value as PulseWindow;
    updateVisuals();
  });

  (
    container.querySelector('#chk-subzones') as HTMLInputElement
  ).addEventListener('change', (e) => {
    showSubzoneBubbles = (e.target as HTMLInputElement).checked;
    updateVisuals();
  });

  (
    container.querySelector('#chk-my-overlay') as HTMLInputElement | null
  )?.addEventListener('change', (e) => {
    showMyFindsOverlay = (e.target as HTMLInputElement).checked;
    updateVisuals();
  });

  (
    container.querySelector('#sel-density-metric') as HTMLSelectElement
  ).addEventListener('change', (e) => {
    densityMetric = (e.target as HTMLSelectElement).value as DensityMetric;
    updateVisuals();
  });

  updateVisuals();
  setTimeout(() => {
    map.invalidateSize();
    if (geoLayer.getBounds().isValid()) {
      map.fitBounds([
        [41.2, -4.9],
        [51.2, 9.7],
      ]);
    }
  }, 60);

  return () => {
    stopPlayback();
    map.remove();
  };
}
