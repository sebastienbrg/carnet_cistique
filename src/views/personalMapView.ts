import L from 'leaflet';
import { formatIsoFr } from '../excelEngine';
import {
  type AppContext,
  cisteNetUrl,
  esc,
  fmtNum,
  forgottenBadgeHtml,
  formatLastFinderHtml,
  isOwnHiddenCiste,
  newBadgeHtml,
  ownBadgeHtml,
  premsBadgeHtml,
} from '../uiHelpers';

export function renderPersonalMapView(
  container: HTMLElement,
  ctx: AppContext
): () => void {
  let selectedZoneSheet = '1-agglo grenobloise';
  let yearFilter = 'ALL';
  let showFindsLayer = true;
  let showZonesLayer = true;
  let sideMode: 'todo' | 'found' = 'todo';
  let sideSearch = '';

  const years = Array.from(
    new Set(
      ctx.geocodedFinds
        .map((g) => g.ciste.dateIso.slice(0, 4))
        .filter((y) => /^\d{4}$/.test(y))
    )
  ).sort((a, b) => b.localeCompare(a));

  container.innerHTML = `
    <div class="card no-print" style="padding: 12px 16px; margin-bottom: 14px;">
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
        <div style="display:flex; flex-wrap:wrap; align-items:center; gap:14px;">
          <strong style="color:var(--primary);">🗺️ Ma Carte Cistique</strong>
          <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer; font-size:14px;">
            <input type="checkbox" id="chk-zones" checked />
            🎯 Zones Cartocistes (35)
          </label>
          <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer; font-size:14px;">
            <input type="checkbox" id="chk-finds" checked />
            🟢 Mes trouvailles (${fmtNum(ctx.geocodedFinds.length)})
          </label>
          ${
            years.length > 0
              ? `
            <select id="map-year-filter" class="input-control" style="padding:5px 10px;">
              <option value="ALL">Toutes les années (${years[years.length - 1]}–${years[0]})</option>
              ${years.map((y) => `<option value="${y}">Trouvées en ${y}</option>`).join('')}
            </select>
          `
              : ''
          }
        </div>
        <div class="pill-group" title="Cadrage de la carte">
          <button class="pill-btn active" id="btn-fit-alps">🏔️ Vue Alpes / Rhône-Alpes</button>
          <button class="pill-btn" id="btn-fit-france">🇫🇷 Vue France entière</button>
        </div>
      </div>
    </div>

    <div class="map-split">
      <div>
        <div id="personal-leaflet-map" class="map-box"></div>
        <div style="margin-top:8px; font-size:12.5px; color:var(--text-muted); display:flex; flex-wrap:wrap; gap:14px;">
          <span>💡 Cliquez sur un <strong>cercle de zone</strong> pour lister ses cistes à chercher, ou sur un <strong>point vert</strong> pour relire votre souvenir.</span>
        </div>
      </div>

      <div class="card" style="margin-bottom: 0;">
        <div style="margin-bottom: 10px;">
          <label style="font-size:12.5px; font-weight:700; color:var(--text-muted); display:block; margin-bottom:4px;">
            ZONE SÉLECTIONNÉE
          </label>
          <select id="side-zone-select" class="input-control" style="width:100%; font-weight:600;">
            ${ctx.trackedData.zones
              .map(
                (z) =>
                  `<option value="${esc(z.sheetName)}" ${
                    z.sheetName === selectedZoneSheet ? 'selected' : ''
                  }>${esc(z.sheetName)} (${esc(z.dept)})</option>`
              )
              .join('')}
          </select>
        </div>

        <div id="side-zone-summary" style="margin-bottom:10px; font-size:13.5px;"></div>

        <div class="pill-group" style="margin-bottom:10px;">
          <button class="pill-btn active" id="btn-side-todo">🎯 À chercher</button>
          <button class="pill-btn" id="btn-side-found">✅ Déjà trouvées</button>
        </div>

        <input
          type="search"
          id="side-search"
          class="input-control"
          style="width:100%; margin-bottom:10px;"
          placeholder="Filtrer dans cette zone (nom, lieu, cacheur)…"
        />

        <div id="side-cistes-list" class="sidebar-list"></div>
      </div>
    </div>
  `;

  const mapEl = container.querySelector('#personal-leaflet-map') as HTMLElement;
  const canvasRenderer = L.canvas({ padding: 0.4 });
  const map = L.map(mapEl, {
    preferCanvas: true,
    renderer: canvasRenderer,
  }).setView([45.32, 5.82], 9);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap',
    maxZoom: 18,
  }).addTo(map);

  const findsLayer = L.layerGroup().addTo(map);
  const zonesLayer = L.layerGroup().addTo(map);

  const foundSet = new Set(
    ctx.snapshot ? ctx.snapshot.foundCistes.map((f) => f.numero) : []
  );

  function renderMapLayers() {
    findsLayer.clearLayers();
    zonesLayer.clearLayers();

    if (showFindsLayer && ctx.geocodedFinds.length > 0) {
      for (const g of ctx.geocodedFinds) {
        if (yearFilter !== 'ALL' && !g.ciste.dateIso.startsWith(yearFilter)) {
          continue;
        }
        const marker = L.circleMarker([g.lat, g.lon], {
          renderer: canvasRenderer,
          radius: 4.5,
          color: '#0f3928',
          weight: 1,
          fillColor: '#16a34a',
          fillOpacity: 0.82,
        });
        marker.bindPopup(`
          <div style="min-width:200px; font-size:13.5px;">
            <div style="font-weight:700; margin-bottom:3px;">
              <a href="${cisteNetUrl(g.ciste.numero)}" target="_blank" rel="noopener">#${g.ciste.numero}</a> — ${esc(g.ciste.nom)}
            </div>
            <div>📅 Trouvée le : <strong>${esc(formatIsoFr(g.ciste.dateIso))}</strong></div>
            <div>📍 Lieu : <strong>${esc(g.placeLabel)}</strong> ${g.ciste.dept ? `(${esc(g.ciste.dept)})` : ''}</div>
            ${g.ciste.commentaire ? `<div style="margin-top:5px; padding:5px 7px; background:#f5f2e8; border-radius:6px;">💬 ${esc(g.ciste.commentaire)}</div>` : ''}
          </div>
        `);
        findsLayer.addLayer(marker);
      }
    }

    if (showZonesLayer) {
      const ownLow = ctx.cacheurData.pseudo.trim().toLowerCase();
      for (const z of ctx.trackedData.zones) {
        if (z.isUnlocalized) continue;
        let activeTotal = 0;
        let activeFound = 0;
        for (const c of z.cistes) {
          if (c[3].trim().toLowerCase() === ownLow) continue; // Exclude own hidden cistes
          if (c[5] === 'A') {
            activeTotal++;
            if (foundSet.has(c[0])) activeFound++;
          }
        }
        const pct =
          activeTotal > 0 ? Math.round((activeFound / activeTotal) * 100) : 0;
        const isSelected = z.sheetName === selectedZoneSheet;

        const fill = !ctx.snapshot
          ? '#1d5d8f'
          : pct >= 75
          ? '#15803d'
          : pct >= 40
          ? '#d97706'
          : '#c2410c';

        const radius = Math.max(11, Math.min(24, 8 + Math.sqrt(activeTotal) * 0.55));
        const circle = L.circleMarker([z.lat, z.lon], {
          renderer: canvasRenderer,
          radius: isSelected ? radius + 3 : radius,
          color: isSelected ? '#111827' : '#ffffff',
          weight: isSelected ? 3 : 2,
          fillColor: fill,
          fillOpacity: 0.78,
        });

        circle.bindTooltip(
          `<strong>#${z.customId} — ${esc(z.label)}</strong><br/>` +
            (ctx.snapshot
              ? `${activeFound} / ${activeTotal} actives trouvées (${pct}%) • <strong>${activeTotal - activeFound} à chercher</strong>`
              : `${activeTotal} cistes actives (${z.cistes.length} total)`),
          { direction: 'top' }
        );

        circle.on('click', () => {
          selectedZoneSheet = z.sheetName;
          const sel = container.querySelector('#side-zone-select') as HTMLSelectElement | null;
          if (sel) sel.value = selectedZoneSheet;
          setCameraActive('none');
          isProgrammaticMove = true;
          map.flyTo([z.lat, z.lon], Math.max(map.getZoom(), 10), {
            duration: 0.45,
          });
          renderMapLayers();
          renderSidebar();
        });

        zonesLayer.addLayer(circle);
      }
    }
  }

  function renderSidebar() {
    const zone = ctx.trackedData.zones.find(
      (z) => z.sheetName === selectedZoneSheet
    );
    const summaryEl = container.querySelector('#side-zone-summary') as HTMLElement;
    const listEl = container.querySelector('#side-cistes-list') as HTMLElement;
    const btnTodo = container.querySelector('#btn-side-todo');
    const btnFound = container.querySelector('#btn-side-found');

    btnTodo?.classList.toggle('active', sideMode === 'todo');
    btnFound?.classList.toggle('active', sideMode === 'found');

    if (!zone) return;

    const zoneCistes = ctx.allCistes.filter(
      (c) => c.sheetName === zone.sheetName
    );
    const searchableActive = zoneCistes.filter(
      (c) => c.statut === 'A' && !c.isOwnHidden
    );
    const ownActiveCount = zoneCistes.filter(
      (c) => c.statut === 'A' && c.isOwnHidden
    ).length;
    const activeTotal = searchableActive.length;
    const activeFound = searchableActive.filter((c) => c.isFound).length;
    const todoCount = activeTotal - activeFound;

    summaryEl.innerHTML = `
      <div style="padding:8px 10px; background:var(--bg-subtle); border-radius:8px;">
        <div><strong>${esc(zone.label)}</strong> (Dép. ${esc(zone.dept)})</div>
        <div style="color:var(--text-muted); font-size:13px;">
          ${
            ctx.snapshot
              ? `<strong>${fmtNum(todoCount)}</strong> actives à chercher • <strong>${fmtNum(activeFound)}</strong> / ${fmtNum(activeTotal)} trouvées`
              : `<strong>${fmtNum(activeTotal)}</strong> actives à chercher`
          }
          ${ownActiveCount > 0 ? ` • <span title="Exclues des cistes à chercher">🎁 ${fmtNum(ownActiveCount)} posées par ${esc(ctx.cacheurData.pseudo)}</span>` : ''}
        </div>
      </div>
    `;

    const q = sideSearch.trim().toLowerCase();
    const filtered = zoneCistes
      .filter((c) => {
        if (sideMode === 'todo') {
          if (c.statut !== 'A' || c.isFound || c.isOwnHidden) return false;
        } else {
          if (!c.isFound) return false;
        }
        if (q) {
          const hay = `${c.numero} ${c.nom} ${c.localisation} ${c.cacheur}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.numero - a.numero);

    const shown = filtered.slice(0, 120);
    if (shown.length === 0) {
      listEl.innerHTML = `<div style="padding:18px; text-align:center; color:var(--text-muted);">Aucune ciste dans cet onglet pour cette zone.</div>`;
      return;
    }

    listEl.innerHTML = shown
      .map((c) => {
        const isStar = ctx.starred.has(c.numero);
        const isOwn = isOwnHiddenCiste(c.cacheur, ctx.cacheurData.pseudo);
        return `
          <div class="ciste-mini-card" style="${
            isOwn
              ? 'background:#fef9c3; border-color:#eab308;'
              : c.isFound
              ? 'background:#ecfdf5; border-color:#86efac;'
              : ''
          }">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px;">
              <div>
                <a href="${cisteNetUrl(c.numero)}" target="_blank" rel="noopener"><strong>#${c.numero}</strong></a>
                — <strong>${esc(c.nom)}</strong>
                ${isOwn ? `<span style="margin-left:4px;">${ownBadgeHtml()}</span>` : ''}
                ${c.isNewSinceImport ? `<span style="margin-left:4px;">${newBadgeHtml(ctx.diff.baselineMaxNumero)}</span>` : ''}
                ${c.isForgottenSinceImport ? `<span style="margin-left:4px;">${forgottenBadgeHtml(ctx.diff.baselineMaxNumero)}</span>` : ''}
                ${c.isPrems && !isOwn ? `<span style="margin-left:4px;">${premsBadgeHtml()}</span>` : ''}
              </div>
              <button class="star-btn" data-star="${c.numero}" title="Panier de sortie">${isStar ? '⭐' : '☆'}</button>
            </div>
            <div style="font-size:12.5px; color:var(--text-muted); margin-top:3px;">
              📍 ${esc(c.localisation)} • 👤 ${esc(c.cacheur)} • Dernier trouveur : ${formatLastFinderHtml(c.trouveeLe)}
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-star]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx.toggleStar(Number((btn as HTMLElement).dataset.star));
        renderSidebar();
      });
    });
  }

  // Wire UI Controls
  (container.querySelector('#chk-zones') as HTMLInputElement)?.addEventListener(
    'change',
    (e) => {
      showZonesLayer = (e.target as HTMLInputElement).checked;
      renderMapLayers();
    }
  );
  (container.querySelector('#chk-finds') as HTMLInputElement)?.addEventListener(
    'change',
    (e) => {
      showFindsLayer = (e.target as HTMLInputElement).checked;
      renderMapLayers();
    }
  );
  (container.querySelector('#map-year-filter') as HTMLSelectElement)?.addEventListener(
    'change',
    (e) => {
      yearFilter = (e.target as HTMLSelectElement).value;
      renderMapLayers();
    }
  );

  const btnAlps = container.querySelector('#btn-fit-alps') as HTMLElement | null;
  const btnFrance = container.querySelector('#btn-fit-france') as HTMLElement | null;
  let isProgrammaticMove = false;

  function setCameraActive(which: 'alps' | 'france' | 'none') {
    btnAlps?.classList.toggle('active', which === 'alps');
    btnFrance?.classList.toggle('active', which === 'france');
  }

  map.on('moveend', () => {
    isProgrammaticMove = false;
  });
  map.on('dragstart', () => {
    setCameraActive('none');
  });
  map.on('zoomstart', () => {
    if (!isProgrammaticMove) {
      setCameraActive('none');
    }
  });

  btnAlps?.addEventListener('click', () => {
    setCameraActive('alps');
    isProgrammaticMove = true;
    map.flyTo([45.36, 5.85], 9, { duration: 0.45 });
  });
  btnFrance?.addEventListener('click', () => {
    setCameraActive('france');
    isProgrammaticMove = true;
    map.flyTo([46.6, 2.4], 6, { duration: 0.45 });
  });

  const sideSelect = container.querySelector('#side-zone-select') as HTMLSelectElement;
  sideSelect.addEventListener('change', () => {
    selectedZoneSheet = sideSelect.value;
    const z = ctx.trackedData.zones.find(
      (x) => x.sheetName === selectedZoneSheet
    );
    if (z && !z.isUnlocalized) {
      setCameraActive('none');
      isProgrammaticMove = true;
      map.flyTo([z.lat, z.lon], 10, { duration: 0.45 });
    }
    renderMapLayers();
    renderSidebar();
  });

  container.querySelector('#btn-side-todo')?.addEventListener('click', () => {
    sideMode = 'todo';
    renderSidebar();
  });
  container.querySelector('#btn-side-found')?.addEventListener('click', () => {
    sideMode = 'found';
    renderSidebar();
  });

  const sideSearchEl = container.querySelector('#side-search') as HTMLInputElement;
  sideSearchEl.addEventListener('input', () => {
    sideSearch = sideSearchEl.value;
    renderSidebar();
  });

  renderMapLayers();
  renderSidebar();
  setTimeout(() => map.invalidateSize(), 60);

  return () => {
    map.remove();
  };
}
