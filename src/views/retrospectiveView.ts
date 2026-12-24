import L from 'leaflet';
import { formatIsoFr } from '../excelEngine';
import {
  type AppContext,
  cisteNetUrl,
  esc,
  fmtNum,
  makeTablesSortable,
} from '../uiHelpers';
import type { FoundCiste } from '../types';

const MONTH_NAMES_SHORT = [
  'Jan',
  'Fév',
  'Mar',
  'Avr',
  'Mai',
  'Juin',
  'Juil',
  'Août',
  'Sep',
  'Oct',
  'Nov',
  'Déc',
];

export function renderRetrospectiveView(
  container: HTMLElement,
  ctx: AppContext
): () => void {
  let activeCleanupMap: (() => void) | null = null;
  let selectedYear = 'ALL';

  function cleanupMap() {
    if (activeCleanupMap) {
      activeCleanupMap();
      activeCleanupMap = null;
    }
  }

  if (!ctx.snapshot || ctx.snapshot.foundCistes.length === 0) {
    container.innerHTML = `
      <div class="card" style="text-align:center; padding: 40px 20px;">
        <div style="font-size:44px; margin-bottom:10px;">✨</div>
        <h2 style="margin:0 0 8px; color:var(--primary);">Mode Rétrospective — Notre Odyssée Cistique</h2>
        <p style="max-width:560px; margin:0 auto 18px; color:var(--text-muted);">
          Chargez votre fichier Excel (onglet <strong>Mon Classeur</strong>) pour revivre toute votre histoire cistique : records en une journée, évolution année par année, animation sur la carte, cacheurs fétiches et cistes millésimées !
        </p>
        <button class="btn btn-primary" id="btn-go-load">📂 Aller charger mon fichier Excel</button>
      </div>
    `;
    container.querySelector('#btn-go-load')?.addEventListener('click', () => {
      ctx.navigateTo('home');
    });
    return cleanupMap;
  }

  const allFindsChrono = [...ctx.snapshot.foundCistes].sort((a, b) =>
    (a.dateIso || '9999').localeCompare(b.dateIso || '9999')
  );

  // Count remaining active unfound cistes per cacheur across tracked zones
  const remainingByCacheur = new Map<string, number>();
  for (const c of ctx.allCistes) {
    if (c.statut === 'A' && !c.isFound && !c.isOwnHidden && c.cacheur) {
      remainingByCacheur.set(
        c.cacheur,
        (remainingByCacheur.get(c.cacheur) || 0) + 1
      );
    }
  }

  // Years list
  const byYearCount = new Map<string, number>();
  for (const fc of allFindsChrono) {
    const y = fc.dateIso.slice(0, 4);
    if (/^\d{4}$/.test(y)) {
      byYearCount.set(y, (byYearCount.get(y) || 0) + 1);
    }
  }
  const sortedYearsAsc = Array.from(byYearCount.keys()).sort();
  const maxYearVal = Math.max(1, ...Array.from(byYearCount.values()));

  function draw() {
    cleanupMap();

    const periodFinds =
      selectedYear === 'ALL'
        ? allFindsChrono
        : allFindsChrono.filter((f) => f.dateIso.startsWith(selectedYear));

    // Unique days, communes, depts
    const byDay = new Map<string, FoundCiste[]>();
    const byMonth = new Array<number>(12).fill(0);
    const byYearMonth = new Map<string, number>();
    const byCommune = new Map<string, number>();
    const byDept = new Set<string>();
    const byCacheur = new Map<string, number>();

    for (const fc of periodFinds) {
      if (fc.dateIso) {
        const list = byDay.get(fc.dateIso) || [];
        list.push(fc);
        byDay.set(fc.dateIso, list);

        const mo = parseInt(fc.dateIso.slice(5, 7), 10);
        if (mo >= 1 && mo <= 12) byMonth[mo - 1]++;

        const ym = fc.dateIso.slice(0, 7);
        byYearMonth.set(ym, (byYearMonth.get(ym) || 0) + 1);
      }
      if (fc.dept) byDept.add(fc.dept);
      if (fc.commune) {
        const label = fc.dept ? `${fc.commune} (${fc.dept})` : fc.commune;
        byCommune.set(label, (byCommune.get(label) || 0) + 1);
      }
      const cat = ctx.byNumero.get(fc.numero);
      if (cat && cat.cacheur) {
        byCacheur.set(cat.cacheur, (byCacheur.get(cat.cacheur) || 0) + 1);
      }
    }

    // Best single day
    let bestDayIso = '';
    let bestDayFinds: FoundCiste[] = [];
    for (const [dIso, list] of byDay.entries()) {
      if (list.length > bestDayFinds.length) {
        bestDayIso = dIso;
        bestDayFinds = list;
      }
    }

    // Best month
    let bestYm = '';
    let bestYmCount = 0;
    for (const [ym, cnt] of byYearMonth.entries()) {
      if (cnt > bestYmCount) {
        bestYm = ym;
        bestYmCount = cnt;
      }
    }

    const maxMonthVal = Math.max(1, ...byMonth);
    const topCommunes = Array.from(byCommune.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);
    const topCacheurs = Array.from(byCacheur.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);

    // Vintage / oldest cistes found in period (lowest numero)
    const vintageCistes = [...periodFinds]
      .sort((a, b) => a.numero - b.numero)
      .slice(0, 8);

    // Milestones (all-time or within period)
    const milestoneTargets =
      selectedYear === 'ALL'
        ? [1, 100, 500, 1000, 2000, 3000, 4000, 5000, periodFinds.length]
        : [1, 50, 100, 250, 500, periodFinds.length];
    const uniqueMilestones = Array.from(
      new Set(milestoneTargets.filter((m) => m >= 1 && m <= periodFinds.length))
    ).sort((a, b) => a - b);

    const periodTitle =
      selectedYear === 'ALL'
        ? `Toute l'aventure (${sortedYearsAsc[0] || ''} – ${
            sortedYearsAsc[sortedYearsAsc.length - 1] || ''
          })`
        : `Année ${selectedYear}`;

    container.innerHTML = `
      <!-- Year Selector Pill Bar -->
      <div class="card no-print" style="padding: 14px 18px;">
        <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
          <div style="font-weight:800; font-size:17px; color:var(--primary);">
            ✨ Notre Odyssée Cistique — ${esc(periodTitle)}
          </div>
          <div class="pill-group">
            <button class="pill-btn ${selectedYear === 'ALL' ? 'active' : ''}" data-yr="ALL">
              🏆 Toute l'histoire
            </button>
            ${[...sortedYearsAsc]
              .reverse()
              .map(
                (y) =>
                  `<button class="pill-btn ${selectedYear === y ? 'active' : ''}" data-yr="${y}">${y}</button>`
              )
              .join('')}
          </div>
        </div>
      </div>

      <!-- Hero KPIs -->
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">🎉 Cistes dénichées</div>
          <div class="kpi-value">${fmtNum(periodFinds.length)}</div>
          <div class="kpi-sub">Sur <strong>${fmtNum(byDay.size)}</strong> journées de sortie</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">🗺️ Territoires explorés</div>
          <div class="kpi-value">${fmtNum(byCommune.size)}</div>
          <div class="kpi-sub">Communes à travers <strong>${fmtNum(byDept.size)}</strong> départements</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">🏆 Record en une journée</div>
          <div class="kpi-value" style="color:var(--amber);">${fmtNum(bestDayFinds.length)} cistes</div>
          <div class="kpi-sub">
            Le <strong>${esc(formatIsoFr(bestDayIso))}</strong>
            ${bestDayFinds[0]?.commune ? `(${esc(bestDayFinds[0].commune)})` : ''}
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">🔥 Mois le plus prolifique</div>
          <div class="kpi-value" style="color:var(--crimson);">${fmtNum(bestYmCount)}</div>
          <div class="kpi-sub">${
            bestYm
              ? `${MONTH_NAMES_SHORT[Number(bestYm.slice(5, 7)) - 1] || ''} ${bestYm.slice(0, 4)}`
              : '—'
          }</div>
        </div>
      </div>

      <!-- Animated Journey Replay Map -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">🎬 Rejouer notre parcours sur la carte (${esc(periodTitle)})</h3>
          <div id="replay-readout" style="font-size:14px; font-weight:700; color:var(--primary);"></div>
        </div>
        <div style="display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin-bottom:12px;">
          <button class="btn btn-primary" id="btn-replay-play">▶ Rejouer l'aventure</button>
          <select id="replay-speed" class="input-control" style="padding:6px 10px;" title="Vitesse de lecture de l'animation">
            <option value="0.25">Vitesse 0,25× (Très lent — détaillé)</option>
            <option value="0.5">Vitesse 0,5× (Lent)</option>
            <option value="1" selected>Vitesse 1× (Normal)</option>
            <option value="2">Vitesse 2× (Rapide)</option>
            <option value="4">Vitesse 4× (Très rapide)</option>
            <option value="8">Vitesse 8× (Éclair)</option>
          </select>
          <input type="range" id="replay-slider" class="scrubber-slider" min="1" max="100" value="100" />
        </div>
        <div id="retro-replay-map" class="map-box" style="height: 440px;"></div>
      </div>

      <!-- Timeline & Seasonality Charts -->
      <div class="two-col">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">📈 Évolution année par année</h3>
            <span style="font-size:12.5px; color:var(--text-muted);">Cliquez sur une année pour filtrer</span>
          </div>
          <div class="bar-chart">
            ${sortedYearsAsc
              .map((y) => {
                const v = byYearCount.get(y) || 0;
                const hPx = Math.max(4, Math.round((v / maxYearVal) * 124));
                return `
                  <div class="bar-col ${selectedYear === y ? 'selected' : ''}" data-yr="${y}" title="${y} : ${fmtNum(v)} cistes trouvées">
                    <div class="bar-val">${fmtNum(v)}</div>
                    <div class="bar-fill" style="height:${hPx}px;"></div>
                    <div class="bar-lbl">${y.slice(2)}'</div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">☀️ Saisonnalité de nos sorties (${esc(selectedYear === 'ALL' ? 'Toutes années' : selectedYear)})</h3>
          </div>
          <div class="bar-chart">
            ${byMonth
              .map((v, idx) => {
                const hPx = Math.max(3, Math.round((v / maxMonthVal) * 124));
                return `
                  <div class="bar-col" style="cursor:default;" title="${MONTH_NAMES_SHORT[idx]} : ${fmtNum(v)} cistes">
                    <div class="bar-val">${v > 0 ? fmtNum(v) : ''}</div>
                    <div class="bar-fill" style="height:${hPx}px; background:#2e7d5b;"></div>
                    <div class="bar-lbl">${MONTH_NAMES_SHORT[idx]}</div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>

      <!-- Hall of Fame: Top Cacheurs & Top Communes -->
      <div class="two-col">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">🎩 Nos Cacheurs fétiches</h3>
            <span style="font-size:12.5px; color:var(--text-muted);">Dans nos 35 zones suivies</span>
          </div>
          ${
            topCacheurs.length === 0
              ? `<p style="color:var(--text-muted);">Aucun cacheur identifié sur cette période.</p>`
              : `
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Cacheur</th>
                    <th>Trouvées</th>
                    <th>Reste à chercher</th>
                  </tr>
                </thead>
                <tbody>
                  ${topCacheurs
                    .map(([name, cnt], idx) => {
                      const rem = remainingByCacheur.get(name) || 0;
                      return `
                        <tr>
                          <td><strong>${idx + 1}.</strong> ${esc(name)}</td>
                          <td><span class="badge badge-green">${fmtNum(cnt)}</span></td>
                          <td data-sort-val="${rem}">
                            ${
                              rem > 0
                                ? `<button class="btn btn-outline btn-sm" data-goto-cacheur="${esc(name)}">🎯 Voir ses ${fmtNum(rem)} actives →</button>`
                                : '<span style="color:var(--text-muted); font-size:13px;">100% trouvées ! 🎉</span>'
                            }
                          </td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          `
          }
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">🏡 Nos Communes &amp; Lieux les plus explorés</h3>
          </div>
          ${
            topCommunes.length === 0
              ? `<p style="color:var(--text-muted);">Aucune commune renseignée sur cette période.</p>`
              : `
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Commune / Lieu</th>
                    <th>Cistes trouvées</th>
                  </tr>
                </thead>
                <tbody>
                  ${topCommunes
                    .map(
                      ([name, cnt], idx) => `
                    <tr>
                      <td><strong>${idx + 1}.</strong> ${esc(name)}</td>
                      <td><strong>${fmtNum(cnt)}</strong></td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `
          }
        </div>
      </div>

      <!-- Milestones & Vintage Cistes -->
      <div class="two-col">
        <div class="card">
          <h3 class="card-title" style="margin-bottom:12px;">🏅 Les grands jalons (${esc(periodTitle)})</h3>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Cap</th>
                  <th>Ciste</th>
                  <th>Date</th>
                  <th>Lieu</th>
                </tr>
              </thead>
              <tbody>
                ${uniqueMilestones
                  .map((m) => {
                    const fc = periodFinds[m - 1];
                    return `
                      <tr>
                        <td data-sort-val="${m}"><span class="badge badge-amber">${m === 1 ? '1ère' : `${fmtNum(m)}e`}</span></td>
                        <td><a href="${cisteNetUrl(fc.numero)}" target="_blank" rel="noopener"><strong>#${fc.numero}</strong></a> — ${esc(fc.nom)}</td>
                        <td>${esc(formatIsoFr(fc.dateIso))}</td>
                        <td>${esc(fc.commune || fc.dept || '—')}</td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <h3 class="card-title" style="margin-bottom:12px;">🏺 Les Doyennes ("Cistes Millésimées" aux plus petits N°)</h3>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>N°</th>
                  <th>Nom</th>
                  <th>Trouvée le</th>
                  <th>Lieu</th>
                </tr>
              </thead>
              <tbody>
                ${vintageCistes
                  .map(
                    (fc) => `
                  <tr>
                    <td><a href="${cisteNetUrl(fc.numero)}" target="_blank" rel="noopener"><strong>#${fc.numero}</strong></a></td>
                    <td>${esc(fc.nom)}</td>
                    <td>${esc(formatIsoFr(fc.dateIso))}</td>
                    <td>${esc(fc.commune || fc.dept || '—')}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    // Wire year pills & chart bars
    makeTablesSortable(container);
    container.querySelectorAll('[data-yr]').forEach((el) => {
      el.addEventListener('click', () => {
        const y = (el as HTMLElement).dataset.yr || 'ALL';
        selectedYear = selectedYear === y && y !== 'ALL' ? 'ALL' : y;
        draw();
      });
    });

    container.querySelectorAll('[data-goto-cacheur]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cName = (btn as HTMLElement).dataset.gotoCacheur || '';
        ctx.navigateTo('explorer', {
          cacheurFilter: cName,
          presetMode: 'todo',
        });
      });
    });

    // Setup Replay Map
    const periodGeo = ctx.geocodedFinds
      .filter(
        (g) =>
          selectedYear === 'ALL' || g.ciste.dateIso.startsWith(selectedYear)
      )
      .sort((a, b) =>
        (a.ciste.dateIso || '9999').localeCompare(b.ciste.dateIso || '9999')
      );

    const mapBox = container.querySelector('#retro-replay-map') as HTMLElement;
    const canvasRenderer = L.canvas({ padding: 0.4 });
    const map = L.map(mapBox, {
      preferCanvas: true,
      renderer: canvasRenderer,
    }).setView([45.45, 5.7], 7);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 17,
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    const slider = container.querySelector('#replay-slider') as HTMLInputElement;
    const playBtn = container.querySelector('#btn-replay-play') as HTMLButtonElement;
    const speedSel = container.querySelector('#replay-speed') as HTMLSelectElement;
    const readout = container.querySelector('#replay-readout') as HTMLElement;

    const totalPts = Math.max(1, periodGeo.length);
    slider.max = String(totalPts);
    slider.value = String(totalPts);

    let currentCount = totalPts;
    let replayTimer: number | null = null;
    let speedMultiplier = 1;

    function renderReplayStep() {
      layerGroup.clearLayers();
      const limit = Math.min(currentCount, periodGeo.length);
      const tailThreshold = Math.max(0, limit - Math.max(8, Math.round(totalPts * 0.02)));

      for (let i = 0; i < limit; i++) {
        const g = periodGeo[i];
        const isFresh = i >= tailThreshold && limit < periodGeo.length;
        const cm = L.circleMarker([g.lat, g.lon], {
          renderer: canvasRenderer,
          radius: isFresh ? 6.5 : 4,
          color: isFresh ? '#92400e' : '#0f3928',
          weight: isFresh ? 2 : 0.8,
          fillColor: isFresh ? '#facc15' : '#16a34a',
          fillOpacity: isFresh ? 0.95 : 0.78,
        });
        layerGroup.addLayer(cm);
      }

      if (limit > 0) {
        const last = periodGeo[limit - 1];
        readout.textContent = `${fmtNum(limit)} / ${fmtNum(periodGeo.length)} • ${formatIsoFr(last.ciste.dateIso)} — ${last.placeLabel} (#${last.ciste.numero})`;
      } else {
        readout.textContent = 'Aucune coordonnée sur cette sélection';
      }
      slider.value = String(limit);
    }

    function stopReplay() {
      if (replayTimer !== null) {
        window.clearInterval(replayTimer);
        replayTimer = null;
      }
      playBtn.textContent = '▶ Rejouer l\'aventure';
    }

    function startReplayLoop() {
      if (replayTimer !== null) {
        window.clearInterval(replayTimer);
        replayTimer = null;
      }
      playBtn.textContent = '⏸ Pause';
      // Base 1x duration ~ 14 seconds (~165 ticks at 85ms), scaled by speedMultiplier
      const baseTicks = 165 / speedMultiplier;
      const step = Math.max(1, Math.round(periodGeo.length / baseTicks));
      const intervalMs = speedMultiplier < 1 ? Math.round(85 / Math.max(0.5, speedMultiplier)) : 80;

      replayTimer = window.setInterval(() => {
        if (currentCount < periodGeo.length) {
          currentCount = Math.min(periodGeo.length, currentCount + step);
          renderReplayStep();
        } else {
          stopReplay();
        }
      }, intervalMs);
    }

    playBtn.addEventListener('click', () => {
      if (replayTimer !== null) {
        stopReplay();
        return;
      }
      if (currentCount >= periodGeo.length) {
        currentCount = 1;
      }
      startReplayLoop();
    });

    speedSel.addEventListener('change', () => {
      speedMultiplier = Number(speedSel.value) || 1;
      if (replayTimer !== null) {
        startReplayLoop();
      }
    });

    slider.addEventListener('input', () => {
      stopReplay();
      currentCount = Number(slider.value);
      renderReplayStep();
    });

    renderReplayStep();
    setTimeout(() => {
      map.invalidateSize();
      if (periodGeo.length > 0) {
        const bounds = L.latLngBounds(periodGeo.map((g) => [g.lat, g.lon]));
        if (bounds.isValid()) {
          map.fitBounds(bounds.pad(0.08), { maxZoom: 11 });
        }
      }
    }, 60);

    activeCleanupMap = () => {
      stopReplay();
      map.remove();
    };
  }

  draw();
  return cleanupMap;
}
