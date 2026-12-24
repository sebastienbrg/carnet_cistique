import L from 'leaflet';
import type { HiddenCisteEntry } from '../types';
import {
  type AppContext,
  cisteNetUrl,
  esc,
  fmtNum,
  formatLastFinderHtml,
  makeTablesSortable,
  statusBadgeHtml,
} from '../uiHelpers';

type CacheurListMode =
  | 'recent-visits'
  | 'awaiting-prems'
  | 'most-popular'
  | 'toughest'
  | 'sleeping'
  | 'maintenance'
  | 'all';

interface EnrichedHidden extends HiddenCisteEntry {
  exactHiddenDate: string;
  exactCreatedYear: number;
  interestedCount: number;
  findersCount: number;
  solvePct: number | null;
  premsWinner: string;
  pendingPreview: string[];
  visitIso: string; // YYYY-MM-DD or ''
  daysSinceVisit: number | null;
  recencyBucket:
    | 'prems'
    | 'lt90d'
    | 'lt1y'
    | '1to3y'
    | '3to5y'
    | 'gt5y'
    | 'inactive';
  seriesKey: string | null;
  jitterLat: number;
  jitterLon: number;
}

interface DetectedSeries {
  title: string;
  dept: string;
  zoneName: string;
  cistes: EnrichedHidden[];
  activeCount: number;
  lastVisitIso: string;
  lastVisitDisplay: string;
  yearSpan: string;
}

function parseFrDateToIso(d: string): string {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec((d || '').trim());
  if (!m) return '';
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function extractSeriesBaseTitle(nom: string): string | null {
  let s = nom.replace(/\u00a0/g, ' ').trim();
  // Match common ciste series patterns: "Title 1/6", "Title Bonus 5/4", "Title (12)", "Title n°163", "Title - 3", "Title 1"
  const patterns = [
    /^(.+?)\s+(?:bonus\s*)?\d+\s*\/\s*\d+.*$/i,
    /^(.+?)\s*\(\s*(?:bonus|\d+)\s*\)\s*$/i,
    /^(.+?)\s+n[°o]\s*\d+.*$/i,
    /^(.+?)\s*[-–:]\s*\d+\s*$/i,
    /^(.+?)\s+#?\d+\s*$/i,
  ];
  for (const rx of patterns) {
    const m = rx.exec(s);
    if (m && m[1].trim().length >= 4) {
      return m[1].replace(/[-–:\s]+$/, '').trim();
    }
  }
  return null;
}

function applyMicroSpiral(
  lat: number,
  lon: number,
  seedIdx: number
): [number, number] {
  if (seedIdx <= 0) return [lat, lon];
  const angle = seedIdx * 2.39996323;
  const r = Math.min(0.022, 0.0022 * Math.sqrt(seedIdx));
  return [lat + r * Math.sin(angle) * 0.72, lon + r * Math.cos(angle)];
}

export function renderCacheurView(
  container: HTMLElement,
  ctx: AppContext
): () => void {
  const profile = ctx.cacheurData;
  const nowMs = Date.now();

  // Enrich & micro-spiral hidden cistes
  const coordCounts = new Map<string, number>();
  const rawBaseGroups = new Map<string, HiddenCisteEntry[]>();
  for (const c of profile.cistes) {
    const base = extractSeriesBaseTitle(c.nom);
    if (base) {
      const key = `${c.dept}::${base.toLowerCase()}`;
      const arr = rawBaseGroups.get(key) || [];
      arr.push(c);
      rawBaseGroups.set(key, arr);
    }
  }
  // Keep only series with >= 3 cistes
  const validSeriesTitles = new Map<string, string>();
  for (const [key, arr] of rawBaseGroups.entries()) {
    if (arr.length >= 3) {
      const cleanTitle = extractSeriesBaseTitle(arr[0].nom) || arr[0].nom;
      validSeriesTitles.set(key, cleanTitle);
    }
  }

  const enriched: EnrichedHidden[] = profile.cistes.map((c) => {
    const visitIso = parseFrDateToIso(c.trouveeLe);
    let daysSinceVisit: number | null = null;
    if (visitIso) {
      const ms = Date.parse(`${visitIso}T12:00:00Z`);
      if (!isNaN(ms)) {
        daysSinceVisit = Math.max(0, Math.round((nowMs - ms) / 86400000));
      }
    }

    let recencyBucket: EnrichedHidden['recencyBucket'] = 'inactive';
    if (c.statut !== 'A') {
      recencyBucket = 'inactive';
    } else if (!visitIso || daysSinceVisit === null) {
      recencyBucket = 'prems';
    } else if (daysSinceVisit <= 90) {
      recencyBucket = 'lt90d';
    } else if (daysSinceVisit <= 365) {
      recencyBucket = 'lt1y';
    } else if (daysSinceVisit <= 365 * 3) {
      recencyBucket = '1to3y';
    } else if (daysSinceVisit <= 365 * 5) {
      recencyBucket = '3to5y';
    } else {
      recencyBucket = 'gt5y';
    }

    const base = extractSeriesBaseTitle(c.nom);
    const sKey = base ? `${c.dept}::${base.toLowerCase()}` : '';
    const seriesKey = validSeriesTitles.get(sKey) || null;

    const cKey = `${c.lat.toFixed(3)},${c.lon.toFixed(3)}`;
    const idx = coordCounts.get(cKey) || 0;
    coordCounts.set(cKey, idx + 1);
    const [jitterLat, jitterLon] = applyMicroSpiral(c.lat, c.lon, idx);

    const rStat = ctx.rochelleStats?.cistes[String(c.numero)];
    const exactHiddenDate = rStat?.hiddenDate || c.createdQuarter;
    const hm = /(\d{4})$/.exec(exactHiddenDate);
    const exactCreatedYear = hm ? Number(hm[1]) : c.createdYear;
    const interestedCount = rStat?.interestedCount ?? 0;
    const findersCount = rStat?.findersCount ?? 0;
    const solvePct =
      interestedCount > 0
        ? Math.round((findersCount / interestedCount) * 100)
        : null;
    const premsWinner = rStat?.prems ? `${rStat.prems[0]} (${rStat.prems[1]})` : '';
    const pendingPreview = rStat?.pendingPreview || [];

    return {
      ...c,
      exactHiddenDate,
      exactCreatedYear,
      interestedCount,
      findersCount,
      solvePct,
      premsWinner,
      pendingPreview,
      visitIso,
      daysSinceVisit,
      recencyBucket,
      seriesKey,
      jitterLat,
      jitterLon,
    };
  });

  // Build detected series cards
  const seriesMap = new Map<string, EnrichedHidden[]>();
  for (const c of enriched) {
    if (c.seriesKey) {
      const k = `${c.dept}::${c.seriesKey}`;
      const list = seriesMap.get(k) || [];
      list.push(c);
      seriesMap.set(k, list);
    }
  }
  const detectedSeries: DetectedSeries[] = Array.from(seriesMap.values())
    .map((list) => {
      list.sort((a, b) => a.numero - b.numero);
      const activeCount = list.filter((x) => x.statut === 'A').length;
      let lastVisitIso = '';
      let lastVisitDisplay = 'Jamais trouvée';
      for (const x of list) {
        if (x.visitIso && x.visitIso > lastVisitIso) {
          lastVisitIso = x.visitIso;
          lastVisitDisplay = x.trouveeLe;
        }
      }
      const minY = Math.min(...list.map((x) => x.exactCreatedYear));
      const maxY = Math.max(...list.map((x) => x.exactCreatedYear));
      return {
        title: list[0].seriesKey!,
        dept: list[0].dept,
        zoneName: list[0].zoneName,
        cistes: list,
        activeCount,
        lastVisitIso,
        lastVisitDisplay,
        yearSpan: minY === maxY ? String(minY) : `${minY}–${maxY}`,
      };
    })
    .sort((a, b) => b.cistes[0].numero - a.cistes[0].numero);

  // Summary metrics
  const totalHidden = enriched.length;
  const activeList = enriched.filter((c) => c.statut === 'A');
  const disappearedList = enriched.filter((c) => c.statut !== 'A');
  const survivalPct =
    totalHidden > 0
      ? ((activeList.length / totalHidden) * 100).toFixed(1).replace('.', ',')
      : '0';
  const awaitingPrems = activeList.filter((c) => c.recencyBucket === 'prems');
  const visited90d = enriched.filter(
    (c) => c.daysSinceVisit !== null && c.daysSinceVisit <= 90
  );
  const visited365d = enriched.filter(
    (c) => c.daysSinceVisit !== null && c.daysSinceVisit <= 365
  );
  const sleepingList = activeList.filter(
    (c) => c.recencyBucket === '3to5y' || c.recencyBucket === 'gt5y'
  );

  const natPercentile =
    profile.nationalRank && profile.totalNationalCacheurs > 0
      ? Math.max(
          0.1,
          Math.round(
            (profile.nationalRank / profile.totalNationalCacheurs) * 1000
          ) / 10
        )
          .toString()
          .replace('.', ',')
      : null;

  // Creations by exact official hidden year!
  const byCreatedYear = new Map<number, number>();
  let totalFindsReceived = 0;
  let totalRegistrationsReceived = 0;
  for (const c of enriched) {
    byCreatedYear.set(
      c.exactCreatedYear,
      (byCreatedYear.get(c.exactCreatedYear) || 0) + 1
    );
    totalFindsReceived += c.findersCount;
    totalRegistrationsReceived += c.interestedCount;
  }
  const createdYears = Array.from(byCreatedYear.keys()).sort((a, b) => a - b);
  const maxCreatedYearVal = Math.max(1, ...Array.from(byCreatedYear.values()));

  // Recency distribution across active cistes
  const recencyBars: {
    id: EnrichedHidden['recencyBucket'];
    label: string;
    short: string;
    color: string;
    count: number;
  }[] = [
    {
      id: 'prems',
      label: 'En attente de leur 1er trouveur (Prem\'s)',
      short: 'Prem\'s !',
      color: '#eab308',
      count: activeList.filter((c) => c.recencyBucket === 'prems').length,
    },
    {
      id: 'lt90d',
      label: 'Visitées ces 3 derniers mois',
      short: '< 3 mois',
      color: '#16a34a',
      count: activeList.filter((c) => c.recencyBucket === 'lt90d').length,
    },
    {
      id: 'lt1y',
      label: 'Visitées entre 3 et 12 mois',
      short: '3–12 mois',
      color: '#22c55e',
      count: activeList.filter((c) => c.recencyBucket === 'lt1y').length,
    },
    {
      id: '1to3y',
      label: 'Dernière visite il y a 1 à 3 ans',
      short: '1–3 ans',
      color: '#0d9488',
      count: activeList.filter((c) => c.recencyBucket === '1to3y').length,
    },
    {
      id: '3to5y',
      label: 'Belles endormies (3 à 5 ans sans visite)',
      short: '3–5 ans',
      color: '#7c3aed',
      count: activeList.filter((c) => c.recencyBucket === '3to5y').length,
    },
    {
      id: 'gt5y',
      label: 'Grandes endormies (+ de 5 ans sans visite)',
      short: '+5 ans',
      color: '#6d28d9',
      count: activeList.filter((c) => c.recencyBucket === 'gt5y').length,
    },
  ];
  const maxRecencyVal = Math.max(1, ...recencyBars.map((b) => b.count));

  // Interactive filter state
  let listMode: CacheurListMode = 'recent-visits';
  let filterDept = 'ALL';
  let filterYear: number | null = null;
  let filterSeries: string | null = null;
  let filterBucket: EnrichedHidden['recencyBucket'] | null = null;
  let searchQuery = '';
  let activeMapCleanup: (() => void) | null = null;

  function getFilteredList(): EnrichedHidden[] {
    const q = searchQuery.trim().toLowerCase();
    const out = enriched.filter((c) => {
      if (filterDept !== 'ALL' && c.dept !== filterDept) return false;
      if (filterYear !== null && c.exactCreatedYear !== filterYear) return false;
      if (filterSeries !== null && c.seriesKey !== filterSeries) return false;
      if (filterBucket !== null && c.recencyBucket !== filterBucket)
        return false;

      if (filterBucket === null && filterSeries === null && filterYear === null) {
        if (listMode === 'awaiting-prems' && c.recencyBucket !== 'prems')
          return false;
        if (listMode === 'toughest' && (c.statut !== 'A' || c.interestedCount < 8))
          return false;
        if (
          listMode === 'sleeping' &&
          c.recencyBucket !== '3to5y' &&
          c.recencyBucket !== 'gt5y'
        )
          return false;
        if (listMode === 'maintenance' && c.statut === 'A') return false;
      }

      if (q) {
        const hay =
          `${c.numero} ${c.nom} ${c.localisation} ${c.zoneName} ${c.dept} ${c.premsWinner}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (listMode === 'recent-visits') {
      out.sort((a, b) => {
        if (a.visitIso !== b.visitIso) {
          return (b.visitIso || '0000').localeCompare(a.visitIso || '0000');
        }
        return b.numero - a.numero;
      });
    } else if (listMode === 'most-popular') {
      out.sort(
        (a, b) =>
          b.findersCount - a.findersCount ||
          b.interestedCount - a.interestedCount
      );
    } else if (listMode === 'toughest') {
      out.sort(
        (a, b) =>
          (a.solvePct ?? 100) - (b.solvePct ?? 100) ||
          b.interestedCount - a.interestedCount
      );
    } else if (listMode === 'sleeping') {
      out.sort((a, b) =>
        (a.visitIso || '9999').localeCompare(b.visitIso || '9999')
      );
    } else {
      out.sort((a, b) => b.numero - a.numero);
    }
    return out;
  }

  function markerColor(c: EnrichedHidden): string {
    if (c.statut !== 'A') return '#dc2626';
    if (c.recencyBucket === 'prems') return '#eab308';
    if (c.recencyBucket === 'lt90d' || c.recencyBucket === 'lt1y')
      return '#16a34a';
    if (c.recencyBucket === '1to3y') return '#0284c7';
    return '#7c3aed';
  }

  function draw() {
    if (activeMapCleanup) {
      activeMapCleanup();
      activeMapCleanup = null;
    }

    const filtered = getFilteredList();
    const hasCustomChip =
      filterYear !== null ||
      filterSeries !== null ||
      filterBucket !== null ||
      filterDept !== 'ALL';

    container.innerHTML = `
      <!-- Hero Banner: L'Oeuvre de Cacheuse de rochelle -->
      <div class="card" style="background: linear-gradient(135deg, #1e563f 0%, #143d2c 100%); color: #fff; border: none;">
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:16px;">
          <div>
            <div style="font-size:13px; text-transform:uppercase; letter-spacing:0.06em; opacity:0.88; font-weight:700;">
              🎁 Espace Cacheuse • Pseudo officiel
            </div>
            <h2 style="margin:4px 0 6px; font-size:24px;">
              Les Cistes cachées par <span style="color:#fde047;">${esc(profile.pseudo)}</span>
            </h2>
            <div style="font-size:14.5px; opacity:0.94;">
              <strong>${fmtNum(totalHidden)}</strong> cistes posées dans <strong>${profile.deptRankings.length}</strong> départements
              ${
                profile.nationalRank
                  ? ` • 🏆 <strong>#${fmtNum(profile.nationalRank)}e</strong> cacheuse de toute la France sur ${fmtNum(profile.totalNationalCacheurs)} (<strong>Top ${natPercentile}% national !</strong>)`
                  : ''
              }
            </div>
          </div>

          <div style="display:flex; flex-wrap:wrap; gap:8px;">
            ${profile.deptRankings
              .map(
                (dr) => `
              <div data-dept-pill="${esc(dr.dept)}" style="background:rgba(255,255,255,0.14); border:1px solid rgba(255,255,255,0.28); border-radius:10px; padding:7px 12px; cursor:pointer;" title="Cliquez pour filtrer sur ${esc(dr.deptName)}">
                <div style="font-weight:800; font-size:15px;">${esc(dr.deptName)} (${esc(dr.dept)}) : ${fmtNum(dr.hiddenCount)}</div>
                <div style="font-size:12px; opacity:0.9;">
                  ${dr.rank && dr.rank <= 10 ? '🏅 ' : ''}Rang <strong>#${dr.rank}</strong> / ${fmtNum(dr.totalCacheursInDept)} cacheurs
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>

      <!-- KPI Cards -->
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">💚 Longévité &amp; Santé des boîtes</div>
          <div class="kpi-value">${survivalPct} %</div>
          <div class="kpi-sub">
            <strong>${fmtNum(activeList.length)}</strong> actives sur ${fmtNum(totalHidden)} (moyenne France : ${String(profile.nationalSurvivalPct).replace('.', ',')} %)
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">🔥 Trouvées sur les 12 derniers mois</div>
          <div class="kpi-value" style="color:#15803d;">${fmtNum(visited365d.length)}</div>
          <div class="kpi-sub">Dont <strong>${fmtNum(visited90d.length)}</strong> visitées ces 90 derniers jours !</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">🌟 Attendent leur "Prem's"</div>
          <div class="kpi-value" style="color:var(--amber);">${fmtNum(awaitingPrems.length)}</div>
          <div class="kpi-sub">Boîtes actives encore jamais dénichées</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">😴 Belles endormies (+3 ans)</div>
          <div class="kpi-value" style="color:#7c3aed;">${fmtNum(sleepingList.length)}</div>
          <div class="kpi-sub">Actives sans visite récente (${fmtNum(disappearedList.length)} disparues au total)</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">👣 Trouvailles offertes aux chercheurs</div>
          <div class="kpi-value" style="color:var(--blue);">${totalFindsReceived > 0 ? fmtNum(totalFindsReceived) : fmtNum(detectedSeries.length)}</div>
          <div class="kpi-sub">
            ${
              totalFindsReceived > 0
                ? `Sur ${fmtNum(totalRegistrationsReceived)} inscriptions à vos énigmes !`
                : `${fmtNum(detectedSeries.length)} séries & circuits créés`
            }
          </div>
        </div>
      </div>

      ${
        ctx.rochelleStats
          ? `
      <!-- Top Fans, Prem's Champions & Active Riddle Solvers -->
      <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; margin-bottom: 18px;">
        <div class="card" style="margin-bottom:0;">
          <h3 class="card-title" style="margin-bottom:10px;">💚 Vos plus fidèles Trouveurs</h3>
          <div style="display:flex; flex-wrap:wrap; gap:6px;">
            ${ctx.rochelleStats.topFans
              .slice(0, 10)
              .map(
                ([name, cnt], idx) =>
                  `<span class="badge badge-green" style="font-size:12.5px; padding:4px 9px;">${idx + 1}. ${esc(name)} (${fmtNum(cnt)})</span>`
              )
              .join('')}
          </div>
        </div>

        <div class="card" style="margin-bottom:0;">
          <h3 class="card-title" style="margin-bottom:10px;">⚡ Champions du "Prem's" sur vos boîtes</h3>
          <div style="display:flex; flex-wrap:wrap; gap:6px;">
            ${ctx.rochelleStats.topPremsHunters
              .slice(0, 10)
              .map(
                ([name, cnt], idx) =>
                  `<span class="badge badge-amber" style="font-size:12.5px; padding:4px 9px;">${idx + 1}. ${esc(name)} (${fmtNum(cnt)} Prem's)</span>`
              )
              .join('')}
          </div>
        </div>

        <div class="card" style="margin-bottom:0;">
          <h3 class="card-title" style="margin-bottom:10px;">🧐 Énigmes ouvertes à décrypter</h3>
          <div style="display:flex; flex-wrap:wrap; gap:6px;">
            ${ctx.rochelleStats.topPendingSeekers
              .slice(0, 10)
              .map(
                ([name, cnt]) =>
                  `<span class="badge badge-blue" style="font-size:12.5px; padding:4px 9px;">${esc(name)} (${fmtNum(cnt)} en étude)</span>`
              )
              .join('')}
          </div>
        </div>
      </div>
      `
          : ''
      }

      <!-- Map + Charts Row -->
      <div class="map-split" style="margin-bottom: 18px;">
        <div class="card" style="margin-bottom:0;">
          <div class="card-header">
            <h3 class="card-title">🗺️ Carte des ${fmtNum(filtered.length)} cistes affichées</h3>
            <div class="pill-group">
              <button class="pill-btn active" id="cam-isere">🏔️ Isère / Savoie</button>
              <button class="pill-btn" id="cam-idr">🌊 Île de Ré (17)</button>
              <button class="pill-btn" id="cam-all">🇫🇷 Tout voir</button>
            </div>
          </div>
          <div id="cacheur-leaflet-map" class="map-box" style="height: 460px;"></div>
          <div style="display:flex; flex-wrap:wrap; gap:12px; margin-top:10px; font-size:12.5px; color:var(--text-muted);">
            <span><span class="legend-swatch" style="background:#eab308"></span> Attente Prem's</span>
            <span><span class="legend-swatch" style="background:#16a34a"></span> Visitée &lt; 1 an</span>
            <span><span class="legend-swatch" style="background:#0284c7"></span> Visitée 1–3 ans</span>
            <span><span class="legend-swatch" style="background:#7c3aed"></span> Endormie (+3 ans)</span>
            <span><span class="legend-swatch" style="background:#dc2626"></span> Disparue</span>
          </div>
        </div>

        <div style="display:flex; flex-direction:column; gap:16px;">
          <div class="card" style="margin-bottom:0;">
            <div class="card-header">
              <h3 class="card-title">📅 Cistes posées par année</h3>
              <span style="font-size:12px; color:var(--text-muted);">Cliquez une année</span>
            </div>
            <div class="bar-chart">
              ${createdYears
                .map((y) => {
                  const cnt = byCreatedYear.get(y) || 0;
                  const hPx = Math.max(
                    4,
                    Math.round((cnt / maxCreatedYearVal) * 112)
                  );
                  return `
                    <div class="bar-col ${filterYear === y ? 'selected' : ''}" data-pick-year="${y}" title="${y} : ${cnt} cistes posées">
                      <div class="bar-val">${cnt}</div>
                      <div class="bar-fill" style="height:${hPx}px;"></div>
                      <div class="bar-lbl">${String(y).slice(2)}'</div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>

          <div class="card" style="margin-bottom:0;">
            <div class="card-header">
              <h3 class="card-title">🕒 Fraîcheur des visites (parc actif)</h3>
              <span style="font-size:12px; color:var(--text-muted);">Cliquez une tranche</span>
            </div>
            <div class="bar-chart">
              ${recencyBars
                .map((b) => {
                  const hPx = Math.max(
                    4,
                    Math.round((b.count / maxRecencyVal) * 112)
                  );
                  const isSel = filterBucket === b.id;
                  return `
                    <div class="bar-col ${isSel ? 'selected' : ''}" data-pick-bucket="${b.id}" title="${esc(b.label)} : ${b.count}">
                      <div class="bar-val">${b.count}</div>
                      <div class="bar-fill" style="height:${hPx}px; background:${isSel ? '#d97706' : b.color};"></div>
                      <div class="bar-lbl">${esc(b.short)}</div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        </div>
      </div>

      <!-- Series Showcase -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">📚 Les Grandes Séries &amp; Circuits de ${esc(profile.pseudo)} (${detectedSeries.length})</h3>
          <span style="font-size:13px; color:var(--text-muted);">Cliquez sur une série pour afficher ses boîtes</span>
        </div>
        <div class="zones-grid" style="max-height: 270px; overflow-y: auto; padding-right: 4px;">
          ${detectedSeries
            .map((s) => {
              const allOk = s.activeCount === s.cistes.length;
              const isSel = filterSeries === s.title;
              return `
                <div class="zone-item" data-pick-series="${esc(s.title)}" style="${
                  isSel
                    ? 'border-color:var(--primary); background:var(--primary-light);'
                    : ''
                }">
                  <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px;">
                    <div style="font-weight:700; font-size:14px;">${esc(s.title)}</div>
                    <span class="badge ${allOk ? 'badge-green' : 'badge-amber'}">${s.activeCount}/${s.cistes.length}</span>
                  </div>
                  <div style="font-size:12.5px; color:var(--text-muted); margin-top:5px;">
                    📍 ${esc(s.zoneName)} (${esc(s.dept)}) • 📅 ${esc(s.yearSpan)}
                  </div>
                  <div style="font-size:12px; color:var(--primary); margin-top:3px; font-weight:600;">
                    Dernière visite : ${esc(s.lastVisitDisplay)}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <!-- Complete Table & Visits Journal -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">📬 Journal des Visites &amp; Liste de mes Cistes (${fmtNum(filtered.length)})</h3>
          ${
            hasCustomChip
              ? `<button class="btn btn-outline btn-sm" id="btn-reset-cacheur-filters">✖ Réinitialiser les filtres actifs</button>`
              : ''
          }
        </div>

        <div class="pill-group" style="margin-bottom:12px;">
          <button class="pill-btn ${listMode === 'recent-visits' && !hasCustomChip ? 'active' : ''}" data-lmode="recent-visits">
            🔥 Dernières visites reçues
          </button>
          <button class="pill-btn ${listMode === 'awaiting-prems' && !hasCustomChip ? 'active' : ''}" data-lmode="awaiting-prems">
            🌟 En attente de Prem's (${awaitingPrems.length})
          </button>
          <button class="pill-btn ${listMode === 'most-popular' && !hasCustomChip ? 'active' : ''}" data-lmode="most-popular">
            🏆 Les plus trouvées
          </button>
          <button class="pill-btn ${listMode === 'toughest' && !hasCustomChip ? 'active' : ''}" data-lmode="toughest">
            🧩 Énigmes les plus coriaces
          </button>
          <button class="pill-btn ${listMode === 'sleeping' && !hasCustomChip ? 'active' : ''}" data-lmode="sleeping">
            😴 Belles endormies +3 ans (${sleepingList.length})
          </button>
          <button class="pill-btn ${listMode === 'maintenance' && !hasCustomChip ? 'active' : ''}" data-lmode="maintenance">
            🩺 Disparues / SAV (${disappearedList.length})
          </button>
          <button class="pill-btn ${listMode === 'all' && !hasCustomChip ? 'active' : ''}" data-lmode="all">
            📚 Toutes par N° (${totalHidden})
          </button>
        </div>

        <div class="filter-bar">
          <input
            type="search"
            id="cacheur-search"
            class="input-control"
            style="flex:1; min-width:220px;"
            placeholder="Rechercher parmi mes cistes (N°, titre, lieu, zone)…"
            value="${esc(searchQuery)}"
          />
          <select id="cacheur-dept-sel" class="input-control">
            <option value="ALL">Tous mes départements (${profile.deptRankings.length})</option>
            ${profile.deptRankings
              .map(
                (dr) =>
                  `<option value="${esc(dr.dept)}" ${filterDept === dr.dept ? 'selected' : ''}>${esc(dr.deptName)} (${esc(dr.dept)}) — ${dr.hiddenCount}</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>N°</th>
                <th>Nom de la ciste</th>
                <th>Dép. &amp; Zone</th>
                <th>Localisation</th>
                <th>Posée le</th>
                <th title="Nombre de trouveurs / Nombre de chercheurs inscrits sur l'énigme">Trouveurs / Inscrits</th>
                <th>Prem's</th>
                <th title="Date de la dernière visite enregistrée sur cistes.net">Dernier trouveur</th>
                <th>Statut</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="9" style="text-align:center; padding:22px; color:var(--text-muted);">Aucune ciste ne correspond à ce filtre.</td></tr>`
                  : filtered
                      .map((c) => {
                        let recencyTag = '';
                        if (c.recencyBucket === 'prems') {
                          recencyTag =
                            '<span class="badge badge-amber" style="margin-left:6px;">Attend son Prem\'s !</span>';
                        } else if (c.daysSinceVisit !== null && c.daysSinceVisit <= 30) {
                          recencyTag =
                            '<span class="badge badge-green" style="margin-left:6px;">🔥 Ce mois-ci !</span>';
                        } else if (c.daysSinceVisit !== null && c.daysSinceVisit > 365 * 4 && c.statut === 'A') {
                          const yrs = Math.floor(c.daysSinceVisit / 365);
                          recencyTag = `<span class="badge" style="background:#ede9fe; color:#5b21b6; margin-left:6px;">😴 ${yrs} ans</span>`;
                        }
                        const pendingTip =
                          c.pendingPreview.length > 0
                            ? `Derniers chercheurs inscrits sur la piste : ${c.pendingPreview.join(', ')}`
                            : '';
                        return `
                          <tr>
                            <td>
                              <a href="${cisteNetUrl(c.numero)}" target="_blank" rel="noopener">
                                <strong>#${c.numero}</strong>
                              </a>
                            </td>
                            <td><strong>${esc(c.nom)}</strong></td>
                            <td><span class="badge badge-green">${esc(c.dept)}</span> ${esc(c.zoneName)}</td>
                            <td>${esc(c.localisation)}</td>
                            <td style="white-space:nowrap;">${esc(c.exactHiddenDate)}</td>
                            <td title="${esc(pendingTip)}" data-sort-val="${c.findersCount}">
                              <strong>${c.findersCount}</strong> / ${c.interestedCount}
                              ${
                                c.solvePct !== null
                                  ? `<span style="font-size:12px; color:var(--text-muted);">(${c.solvePct}%)</span>`
                                  : ''
                              }
                            </td>
                            <td style="font-size:12.5px;">${c.premsWinner ? esc(c.premsWinner) : '—'}</td>
                            <td data-sort-val="${esc(c.trouveeLe || '')}">
                              <strong>${formatLastFinderHtml(c.trouveeLe)}</strong>
                              ${recencyTag}
                            </td>
                            <td>${statusBadgeHtml(c.statut)}</td>
                          </tr>
                        `;
                      })
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    // Initialize Map
    makeTablesSortable(container);
    const mapBox = container.querySelector('#cacheur-leaflet-map') as HTMLElement;
    const canvasRenderer = L.canvas({ padding: 0.4 });
    const map = L.map(mapBox, {
      preferCanvas: true,
      renderer: canvasRenderer,
    }).setView([45.32, 5.78], 8);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 18,
    }).addTo(map);

    const markersGroup = L.layerGroup().addTo(map);
    const pts: [number, number][] = [];

    for (const c of filtered) {
      pts.push([c.jitterLat, c.jitterLon]);
      const col = markerColor(c);
      const cm = L.circleMarker([c.jitterLat, c.jitterLon], {
        renderer: canvasRenderer,
        radius: c.recencyBucket === 'prems' ? 7 : 5.5,
        color: '#ffffff',
        weight: 1.4,
        fillColor: col,
        fillOpacity: 0.9,
      });
      cm.bindPopup(`
        <div style="min-width:210px; font-size:13.5px;">
          <div style="font-weight:700; margin-bottom:4px;">
            <a href="${cisteNetUrl(c.numero)}" target="_blank" rel="noopener">#${c.numero}</a> — ${esc(c.nom)}
          </div>
          <div>📍 <strong>${esc(c.localisation)}</strong> (${esc(c.zoneName)}, ${esc(c.dept)})</div>
          <div>📅 Posée vers : <strong>${esc(c.createdQuarter)}</strong></div>
          <div>👣 Dernière visite : <strong>${esc(c.trouveeLe)}</strong></div>
          <div style="margin-top:5px;">${statusBadgeHtml(c.statut)}</div>
        </div>
      `);
      markersGroup.addLayer(cm);
    }

    const btnCamIsere = container.querySelector('#cam-isere') as HTMLElement | null;
    const btnCamIdr = container.querySelector('#cam-idr') as HTMLElement | null;
    const btnCamAll = container.querySelector('#cam-all') as HTMLElement | null;
    let isProgMove = false;

    function setCamActive(which: 'isere' | 'idr' | 'all' | 'none') {
      btnCamIsere?.classList.toggle('active', which === 'isere');
      btnCamIdr?.classList.toggle('active', which === 'idr');
      btnCamAll?.classList.toggle('active', which === 'all');
    }

    map.on('moveend', () => {
      isProgMove = false;
    });
    map.on('dragstart', () => setCamActive('none'));
    map.on('zoomstart', () => {
      if (!isProgMove) setCamActive('none');
    });

    setTimeout(() => {
      map.invalidateSize();
      if (pts.length > 0 && hasCustomChip) {
        setCamActive('all');
        isProgMove = true;
        const b = L.latLngBounds(pts);
        if (b.isValid()) map.fitBounds(b.pad(0.15), { maxZoom: 12 });
      }
    }, 60);

    btnCamIsere?.addEventListener('click', () => {
      setCamActive('isere');
      isProgMove = true;
      map.flyTo([45.28, 5.78], 9, { duration: 0.45 });
    });
    btnCamIdr?.addEventListener('click', () => {
      setCamActive('idr');
      isProgMove = true;
      map.flyTo([46.2, -1.42], 11, { duration: 0.45 });
    });
    btnCamAll?.addEventListener('click', () => {
      setCamActive('all');
      isProgMove = true;
      if (pts.length > 0) {
        map.fitBounds(L.latLngBounds(pts).pad(0.1), { maxZoom: 11 });
      } else {
        map.flyTo([46.4, 2.5], 6, { duration: 0.45 });
      }
    });

    // Wire filter interactions
    container.querySelectorAll('[data-dept-pill]').forEach((el) => {
      el.addEventListener('click', () => {
        const d = (el as HTMLElement).dataset.deptPill || 'ALL';
        filterDept = filterDept === d ? 'ALL' : d;
        draw();
      });
    });

    container.querySelectorAll('[data-pick-year]').forEach((el) => {
      el.addEventListener('click', () => {
        const y = Number((el as HTMLElement).dataset.pickYear);
        filterYear = filterYear === y ? null : y;
        draw();
      });
    });

    container.querySelectorAll('[data-pick-bucket]').forEach((el) => {
      el.addEventListener('click', () => {
        const b = (el as HTMLElement).dataset
          .pickBucket as EnrichedHidden['recencyBucket'];
        filterBucket = filterBucket === b ? null : b;
        draw();
      });
    });

    container.querySelectorAll('[data-pick-series]').forEach((el) => {
      el.addEventListener('click', () => {
        const s = (el as HTMLElement).dataset.pickSeries || '';
        filterSeries = filterSeries === s ? null : s;
        listMode = 'all';
        draw();
      });
    });

    container.querySelectorAll('[data-lmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        listMode = (btn as HTMLElement).dataset.lmode as CacheurListMode;
        filterYear = null;
        filterSeries = null;
        filterBucket = null;
        draw();
      });
    });

    container
      .querySelector('#btn-reset-cacheur-filters')
      ?.addEventListener('click', () => {
        filterDept = 'ALL';
        filterYear = null;
        filterSeries = null;
        filterBucket = null;
        searchQuery = '';
        draw();
      });

    const deptSel = container.querySelector(
      '#cacheur-dept-sel'
    ) as HTMLSelectElement;
    deptSel.addEventListener('change', () => {
      filterDept = deptSel.value;
      draw();
    });

    const searchInput = container.querySelector(
      '#cacheur-search'
    ) as HTMLInputElement;
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      const pos = searchInput.selectionStart ?? searchQuery.length;
      draw();
      const next = container.querySelector(
        '#cacheur-search'
      ) as HTMLInputElement | null;
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    activeMapCleanup = () => {
      map.remove();
    };
  }

  draw();
  return () => {
    if (activeMapCleanup) activeMapCleanup();
  };
}
