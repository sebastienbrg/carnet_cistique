import 'leaflet/dist/leaflet.css';
import './styles.css';

import {
  buildEnrichedCatalog,
  formatIsoFr,
  formatNextVersions,
  generateUpdatedWorkbookBytes,
  isoToExcelSerial,
  parseUserExcel,
} from './excelEngine';
import { geocodeFoundCistes, type GeocodedFoundCiste } from './geocoder';
import {
  loadStarredCistes,
  loadWorkbookSnapshot,
  saveStarredCistes,
  saveWorkbookSnapshot,
} from './storage';
import type {
  CacheurProfileData,
  CommunityGraphData,
  CommunesDb,
  DiffReport,
  EnrichedCiste,
  FoundCiste,
  FrancePulseData,
  RochelleCistesStatsData,
  TrackedData,
  TrackedZone,
  UserWorkbookSnapshot,
} from './types';
import {
  type AppContext,
  esc,
  fmtNum,
  type NavTabId,
  renderExportDropdownHtml,
  wireExportDropdown,
} from './uiHelpers';
import { renderCacheurView } from './views/cacheurView';
import {
  type ExplorerInitOpts,
  renderExplorerView,
} from './views/explorerView';
import { renderFrancePulseView } from './views/francePulseView';
import { renderHomeView } from './views/homeView';
import { renderNetworkGraphView } from './views/networkGraphView';
import { renderPersonalMapView } from './views/personalMapView';
import { renderRetrospectiveView } from './views/retrospectiveView';

const appRoot = document.getElementById('app')!;

function showToast(msg: string) {
  const existing = document.querySelector('.toast');
  existing?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 4200);
}

async function bootstrap() {
  appRoot.innerHTML = `
    <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; min-height:70vh; gap:12px;">
      <div style="font-size:44px;">🧭</div>
      <div style="font-size:18px; font-weight:700; color:var(--primary);">Chargement des Cartocistes de France…</div>
      <div style="font-size:14px; color:var(--text-muted);">Préparation des 35 zones suivies et des 97 départements</div>
    </div>
  `;

  try {
    const [
      trackedResp,
      pulseResp,
      cacheurResp,
      graphResp,
      rStatsResp,
      deptGeoResp,
      communesResp,
      savedSnap,
      savedStars,
    ] = await Promise.all([
      fetch('./data/zones_tracked.json'),
      fetch('./data/france_pulse.json'),
      fetch('./data/cacheur_profile.json'),
      fetch('./data/community_graph.json').catch(() => null),
      fetch('./data/rochelle_cistes_stats.json').catch(() => null),
      fetch('./data/departements.geojson'),
      fetch('./data/communes.json'),
      loadWorkbookSnapshot(),
      loadStarredCistes(),
    ]);

    if (
      !trackedResp.ok ||
      !pulseResp.ok ||
      !cacheurResp.ok ||
      !deptGeoResp.ok ||
      !communesResp.ok
    ) {
      throw new Error('Impossible de charger les fichiers de données Cartocistes.');
    }

    const trackedData = (await trackedResp.json()) as TrackedData;
    const pulseData = (await pulseResp.json()) as FrancePulseData;
    const cacheurData = (await cacheurResp.json()) as CacheurProfileData;
    const communityGraph =
      graphResp && graphResp.ok
        ? ((await graphResp.json()) as CommunityGraphData)
        : null;
    const rochelleStats =
      rStatsResp && rStatsResp.ok
        ? ((await rStatsResp.json()) as RochelleCistesStatsData)
        : null;
    const deptGeoJson = (await deptGeoResp.json()) as GeoJSON.FeatureCollection;
    const communesDb = (await communesResp.json()) as CommunesDb;

    startApp(
      trackedData,
      pulseData,
      cacheurData,
      communityGraph,
      rochelleStats,
      deptGeoJson,
      communesDb,
      savedSnap,
      savedStars
    );
  } catch (err) {
    appRoot.innerHTML = `
      <div class="main-container">
        <div class="card" style="border-color:var(--crimson);">
          <h2 style="color:var(--crimson); margin-top:0;">Erreur au chargement</h2>
          <p>${esc((err as Error).message)}</p>
        </div>
      </div>
    `;
  }
}

function startApp(
  trackedData: TrackedData,
  pulseData: FrancePulseData,
  cacheurData: CacheurProfileData,
  communityGraph: CommunityGraphData | null,
  rochelleStats: RochelleCistesStatsData | null,
  deptGeoJson: GeoJSON.FeatureCollection,
  communesDb: CommunesDb,
  initialSnap: UserWorkbookSnapshot | null,
  starred: Set<number>
) {
  let snapshot: UserWorkbookSnapshot | null = initialSnap;
  let activeTab: NavTabId = 'home';
  let pendingNavOpts: ExplorerInitOpts | undefined;
  let currentCleanup: (() => void) | null = null;
  let cleanupHeaderExport: (() => void) | null = null;

  const zonesByCustomId = new Map<string, TrackedZone>();
  for (const z of trackedData.zones) {
    if (z.customId !== null) {
      zonesByCustomId.set(String(z.customId), z);
    }
  }

  let allCistes: EnrichedCiste[] = [];
  let byNumero = new Map<number, EnrichedCiste>();
  let diff: DiffReport = {
    newCistes: [],
    forgottenCistes: [],
    baselineMaxNumero: 0,
    statusChanges: [],
    premsOpportunities: [],
    resolvedNaCount: 0,
  };
  let geocodedFinds: GeocodedFoundCiste[] = [];

  function recomputeDerived() {
    const built = buildEnrichedCatalog(
      trackedData,
      snapshot,
      cacheurData.pseudo
    );
    allCistes = built.allCistes;
    byNumero = built.byNumero;
    diff = built.diff;
    geocodedFinds = snapshot
      ? geocodeFoundCistes(
          snapshot.foundCistes,
          communesDb,
          zonesByCustomId,
          pulseData.departments
        )
      : [];
  }

  recomputeDerived();

  async function onImportFile(file: File) {
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseUserExcel(buf, file.name);
      snapshot = parsed;
      await saveWorkbookSnapshot(parsed);
      recomputeDerived();
      renderShell();
      showToast(
        `✅ Fichier "${parsed.fileName}" chargé (${fmtNum(parsed.foundCistes.length)} trouvailles) !`
      );
    } catch (err) {
      alert(`Erreur à la lecture du fichier Excel : ${(err as Error).message}`);
    }
  }

  function onExportExcel(incrementType: 'minor' | 'major' = 'minor') {
    if (!snapshot) {
      alert('Veuillez d\'abord charger votre fichier Excel.');
      return;
    }
    try {
      const { bytes, suggestedFileName } = generateUpdatedWorkbookBytes(
        snapshot,
        trackedData,
        incrementType
      );
      const blob = new Blob([bytes as unknown as BlobPart], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = suggestedFileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast(`💾 Classeur "${suggestedFileName}" généré et téléchargé !`);
    } catch (err) {
      alert(`Erreur lors de la génération Excel : ${(err as Error).message}`);
    }
  }

  function toggleStar(numero: number) {
    if (starred.has(numero)) starred.delete(numero);
    else starred.add(numero);
    void saveStarredCistes(starred);
    updateStarBadgeInNav();
  }

  function navigateTo(tab: NavTabId, opts?: ExplorerInitOpts) {
    activeTab = tab;
    pendingNavOpts = opts;
    renderShell();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openAddOrEditFindModal(
    existing?: FoundCiste,
    prefillNumero?: number
  ) {
    if (!snapshot) {
      alert(
        'Chargez d\'abord votre fichier Excel afin d\'y enregistrer vos nouvelles trouvailles.'
      );
      return;
    }

    const preCat = prefillNumero ? byNumero.get(prefillNumero) : undefined;
    const todayIso = new Date().toISOString().slice(0, 10);

    const initNum = existing?.numero ?? prefillNumero ?? '';
    const initNom = existing?.nom ?? preCat?.nom ?? '';
    const initDate = existing?.dateIso || todayIso;
    const initDept = existing?.dept ?? preCat?.dept ?? '38';
    const initCommune = existing?.commune ?? '';
    const initComment = existing?.commentaire ?? '';

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-card">
        <h3 style="margin:0 0 14px; font-size:18px; color:var(--primary);">
          ${existing ? `✏️ Modifier la ciste trouvée #${existing.numero}` : '➕ Enregistrer une ciste trouvée'}
        </h3>
        <form id="find-modal-form">
          <div style="display:grid; grid-template-columns: 1fr 1fr; gap:12px;">
            <div class="form-row">
              <label for="fm-num">Numéro de la ciste *</label>
              <input type="number" id="fm-num" class="input-control" required min="1" value="${esc(initNum)}" ${existing ? 'readonly' : ''} />
            </div>
            <div class="form-row">
              <label for="fm-date">Date de la trouvaille *</label>
              <input type="date" id="fm-date" class="input-control" required value="${esc(initDate)}" />
            </div>
          </div>

          <div class="form-row">
            <label for="fm-nom">Nom de la ciste *</label>
            <input type="text" id="fm-nom" class="input-control" required value="${esc(initNom)}" placeholder="Se remplit automatiquement si la ciste est dans vos zones" />
          </div>

          <div id="fm-zone-hint" style="font-size:13px; color:var(--primary); margin-bottom:10px; font-weight:600;"></div>

          <div style="display:grid; grid-template-columns: 120px 1fr; gap:12px;">
            <div class="form-row">
              <label for="fm-dept">Département</label>
              <input type="text" id="fm-dept" class="input-control" value="${esc(initDept)}" placeholder="ex: 38" />
            </div>
            <div class="form-row">
              <label for="fm-commune">Commune / Lieu précis</label>
              <input type="text" id="fm-commune" class="input-control" list="fm-communes-datalist" value="${esc(initCommune)}" placeholder="ex: Grenoble, St Martin d'Hères…" />
              <datalist id="fm-communes-datalist"></datalist>
            </div>
          </div>

          <div class="form-row">
            <label for="fm-comment">Commentaire personnel / Souvenir</label>
            <textarea id="fm-comment" class="input-control" rows="3" placeholder="Balade, météo, cachette, compagnons de sortie…">${esc(initComment)}</textarea>
          </div>

          <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:16px;">
            <button type="button" class="btn btn-outline" id="fm-cancel">Annuler</button>
            <button type="submit" class="btn btn-primary">💾 Enregistrer dans mon classeur</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(backdrop);

    const numInput = backdrop.querySelector('#fm-num') as HTMLInputElement;
    const nomInput = backdrop.querySelector('#fm-nom') as HTMLInputElement;
    const dateInput = backdrop.querySelector('#fm-date') as HTMLInputElement;
    const deptInput = backdrop.querySelector('#fm-dept') as HTMLInputElement;
    const commInput = backdrop.querySelector('#fm-commune') as HTMLInputElement;
    const commentInput = backdrop.querySelector('#fm-comment') as HTMLTextAreaElement;
    const zoneHint = backdrop.querySelector('#fm-zone-hint') as HTMLElement;
    const datalist = backdrop.querySelector('#fm-communes-datalist') as HTMLDataListElement;

    function refreshAutocomplete() {
      const d = deptInput.value.trim().padStart(2, '0');
      const dMap = communesDb[d] || {};
      const names = Object.values(dMap)
        .map((x) => x[2])
        .sort((a, b) => a.localeCompare(b, 'fr'));
      datalist.innerHTML = names
        .map((n) => `<option value="${esc(n)}"></option>`)
        .join('');
    }

    function onNumChange() {
      const n = parseInt(numInput.value, 10);
      if (!Number.isFinite(n)) return;
      const hit = byNumero.get(n);
      if (hit) {
        if (!existing && !nomInput.value.trim()) nomInput.value = hit.nom;
        else if (!existing) nomInput.value = hit.nom;
        deptInput.value = hit.dept;
        zoneHint.textContent = `🎯 Reconnue dans "${hit.sheetName}" — Indice : ${hit.localisation} (par ${hit.cacheur})`;
        refreshAutocomplete();
      } else {
        zoneHint.textContent = '';
      }
    }

    numInput.addEventListener('input', onNumChange);
    deptInput.addEventListener('change', refreshAutocomplete);
    refreshAutocomplete();
    if (initNum) onNumChange();

    backdrop.querySelector('#fm-cancel')?.addEventListener('click', () => {
      backdrop.remove();
    });
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.remove();
    });

    backdrop
      .querySelector('#find-modal-form')
      ?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!snapshot) return;
        const numero = parseInt(numInput.value, 10);
        if (!Number.isFinite(numero) || numero <= 0) return;
        const dateIso = dateInput.value;
        const hit = byNumero.get(numero);

        const updatedItem: FoundCiste = {
          numero,
          nom: nomInput.value.trim(),
          dateIso,
          excelDate: isoToExcelSerial(dateIso),
          cartociste: hit ? hit.localisation : existing?.cartociste ?? '',
          statusNote: existing?.statusNote || 'Active, En Ligne',
          dept: deptInput.value.trim(),
          commune: commInput.value.trim(),
          commentaire: commentInput.value.trim(),
          nCarto: hit ? hit.colH : existing?.nCarto ?? null,
        };

        if (existing) {
          const idx = snapshot.foundCistes.indexOf(existing);
          if (idx >= 0) {
            snapshot.foundCistes[idx] = updatedItem;
          }
        } else {
          const dupIdx = snapshot.foundCistes.findIndex(
            (f) => f.numero === numero
          );
          if (dupIdx >= 0) {
            snapshot.foundCistes[dupIdx] = updatedItem;
          } else {
            snapshot.foundCistes.push(updatedItem);
          }
        }

        // Remove from outing basket if it was starred
        if (starred.has(numero)) {
          starred.delete(numero);
          void saveStarredCistes(starred);
        }

        await saveWorkbookSnapshot(snapshot);
        recomputeDerived();
        backdrop.remove();
        renderShell();
        showToast(`✅ Ciste #${numero} enregistrée ! Pensez à exporter votre Excel quand vous aurez fini.`);
      });
  }

  function updateStarBadgeInNav() {
    const el = document.getElementById('nav-star-badge');
    if (el) {
      el.textContent = starred.size > 0 ? String(starred.size) : '';
      el.style.display = starred.size > 0 ? 'inline-flex' : 'none';
    }
  }

  function renderShell() {
    if (currentCleanup) {
      currentCleanup();
      currentCleanup = null;
    }
    if (cleanupHeaderExport) {
      cleanupHeaderExport();
      cleanupHeaderExport = null;
    }

    const syncFr = formatIsoFr(trackedData.syncedAt.slice(0, 10));
    const nextVersions = formatNextVersions(snapshot ? snapshot.versionNum : 27);

    appRoot.innerHTML = `
      <header class="app-header">
        <div class="header-inner">
          <div class="brand">
            <span class="brand-icon">🧭</span>
            <div>
              <h1>Carnet Cistique</h1>
              <div class="brand-sub">
                Cartocistes à jour du ${esc(syncFr)} • ${fmtNum(pulseData.totalFranceCistes)} cistes en France
              </div>
            </div>
          </div>

          <div class="header-actions">
            <div class="file-pill">
              ${
                snapshot
                  ? `📗 <strong>${esc(snapshot.fileName)}</strong> (${fmtNum(snapshot.foundCistes.length)})`
                  : '📂 Aucun fichier Excel chargé'
              }
            </div>
            ${
              snapshot
                ? `
              <button class="btn btn-white btn-sm" id="hdr-add-find">
                ➕ Trouvaille
              </button>
              ${renderExportDropdownHtml('hdr-export', '💾 Exporter Excel', nextVersions, 'btn btn-gold btn-sm')}
            `
                : ''
            }
          </div>
        </div>
      </header>

      <nav class="nav-bar">
        <div class="nav-inner">
          <button class="nav-tab ${activeTab === 'home' ? 'active' : ''}" data-tab="home">
            🏠 Mon Classeur &amp; Nouveautés
            ${
              snapshot && diff.newCistes.length > 0
                ? `<span class="badge badge-amber" title="${fmtNum(diff.newCistes.length)} nouvelles cistes (N° > #${fmtNum(diff.baselineMaxNumero)}) et ${fmtNum(diff.forgottenCistes.length)} oubliées">+${fmtNum(diff.newCistes.length)}</span>`
                : ''
            }
          </button>
          <button class="nav-tab ${activeTab === 'my-map' ? 'active' : ''}" data-tab="my-map">
            🗺️ Ma Carte &amp; Sorties
          </button>
          <button class="nav-tab ${activeTab === 'cacheur' ? 'active' : ''}" data-tab="cacheur">
            🎁 Mes Cistes Cachées
            <span class="badge badge-green">${fmtNum(cacheurData.totalHidden)}</span>
          </button>
          <button class="nav-tab ${activeTab === 'network' ? 'active' : ''}" data-tab="network">
            🕸️ Réseau Cisteurs
          </button>
          <button class="nav-tab ${activeTab === 'france-pulse' ? 'active' : ''}" data-tab="france-pulse">
            🔥 France : Densité &amp; Pulse
          </button>
          <button class="nav-tab ${activeTab === 'retro' ? 'active' : ''}" data-tab="retro">
            ✨ Rétrospective
          </button>
          <button class="nav-tab ${activeTab === 'explorer' ? 'active' : ''}" data-tab="explorer">
            🧭 Explorateur &amp; Panier
            <span class="badge badge-amber" id="nav-star-badge" style="display:${
              starred.size > 0 ? 'inline-flex' : 'none'
            }">${starred.size}</span>
          </button>
        </div>
      </nav>

      <main class="main-container" id="view-container"></main>
    `;

    document.getElementById('hdr-add-find')?.addEventListener('click', () => {
      openAddOrEditFindModal();
    });
    cleanupHeaderExport = wireExportDropdown(appRoot, 'hdr-export', onExportExcel);

    appRoot.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = (btn as HTMLElement).dataset.tab as NavTabId;
        if (target !== activeTab) {
          activeTab = target;
          pendingNavOpts = undefined;
          renderShell();
        }
      });
    });

    const ctx: AppContext = {
      trackedData,
      pulseData,
      cacheurData,
      communityGraph,
      rochelleStats,
      deptGeoJson,
      communesDb,
      snapshot,
      allCistes,
      byNumero,
      zonesByCustomId,
      diff,
      geocodedFinds,
      starred,
      toggleStar,
      onImportFile,
      onExportExcel,
      openAddOrEditFindModal,
      navigateTo,
    };

    const viewContainer = document.getElementById('view-container')!;
    if (activeTab === 'home') {
      renderHomeView(viewContainer, ctx);
    } else if (activeTab === 'my-map') {
      currentCleanup = renderPersonalMapView(viewContainer, ctx);
    } else if (activeTab === 'cacheur') {
      currentCleanup = renderCacheurView(viewContainer, ctx);
    } else if (activeTab === 'network') {
      currentCleanup = renderNetworkGraphView(viewContainer, ctx);
    } else if (activeTab === 'france-pulse') {
      currentCleanup = renderFrancePulseView(viewContainer, ctx);
    } else if (activeTab === 'retro') {
      currentCleanup = renderRetrospectiveView(viewContainer, ctx);
    } else if (activeTab === 'explorer') {
      renderExplorerView(viewContainer, ctx, pendingNavOpts);
      pendingNavOpts = undefined;
    }
  }

  renderShell();
}

void bootstrap();
