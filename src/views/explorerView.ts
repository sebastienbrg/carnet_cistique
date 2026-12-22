import { formatIsoFr } from '../excelEngine';
import type { EnrichedCiste, FoundCiste } from '../types';
import {
  type AppContext,
  cisteNetUrl,
  esc,
  fmtNum,
  formatLastFinderHtml,
  isOwnHiddenCiste,
  statusBadgeHtml,
} from '../uiHelpers';

export interface ExplorerInitOpts {
  zoneFilter?: string;
  cacheurFilter?: string;
  presetMode?: string;
}

const OUTSIDE_ZONE_LABEL = 'Hors zones suivies (Vacances / Autres dép.)';

interface ExplorerItem extends EnrichedCiste {
  isOutsideTrackedZones?: boolean;
  myFind?: FoundCiste;
}

export function renderExplorerView(
  container: HTMLElement,
  ctx: AppContext,
  initOpts?: ExplorerInitOpts
): void {
  let mode = initOpts?.presetMode || (ctx.snapshot ? 'todo' : 'active');
  let zoneFilter = initOpts?.zoneFilter || 'ALL';
  let deptFilter = 'ALL';
  let searchQuery = initOpts?.cacheurFilter || '';
  let page = 0;
  const pageSize = 100;

  function buildCombinedItems(): {
    catalogItems: ExplorerItem[];
    outsideFoundItems: ExplorerItem[];
    totalUniqueFound: number;
  } {
    const findByNum = new Map<number, FoundCiste>();
    if (ctx.snapshot) {
      for (const fc of ctx.snapshot.foundCistes) {
        if (!findByNum.has(fc.numero)) {
          findByNum.set(fc.numero, fc);
        }
      }
    }

    // Deduplicate tracked catalog by numero (prefer localized sheet over zz-non localisées)
    const trackedDedup = new Map<number, ExplorerItem>();
    for (const c of ctx.allCistes) {
      const existing = trackedDedup.get(c.numero);
      if (!existing || existing.sheetName === 'zz-non localisées') {
        trackedDedup.set(c.numero, {
          ...c,
          isOutsideTrackedZones: false,
          myFind: findByNum.get(c.numero),
        });
      }
    }
    const catalogItems = Array.from(trackedDedup.values());

    // Add found cistes from her Excel that live outside the 35+3 tracked cartociste tabs!
    const outsideFoundItems: ExplorerItem[] = [];
    for (const [num, fc] of findByNum.entries()) {
      if (!trackedDedup.has(num)) {
        const stLower = (fc.statusNote || '').toLowerCase();
        const inferredStatut = stLower.includes('disparu') ? 'D' : 'A';
        outsideFoundItems.push({
          numero: fc.numero,
          nom: fc.nom,
          localisation: fc.commune || fc.cartociste || '—',
          cacheur: '—',
          trouveeLe: fc.dateIso
            ? fc.dateIso.split('-').reverse().join('-')
            : '----------',
          statut: inferredStatut,
          zoneLabel: OUTSIDE_ZONE_LABEL,
          sheetName: OUTSIDE_ZONE_LABEL,
          customId: null,
          colH: '',
          dept: fc.dept || 'Autre',
          idRegion: 0,
          codeZone: 0,
          isFound: true,
          isOwnHidden: false,
          isNewSinceImport: false,
          isPrems: false,
          isOutsideTrackedZones: true,
          myFind: fc,
        });
      }
    }

    return {
      catalogItems,
      outsideFoundItems,
      totalUniqueFound: findByNum.size,
    };
  }

  function getFiltered(
    catalogItems: ExplorerItem[],
    outsideFoundItems: ExplorerItem[]
  ): ExplorerItem[] {
    const q = searchQuery.trim().toLowerCase();
    const pool =
      mode === 'found' || mode === 'starred'
        ? [...catalogItems, ...outsideFoundItems]
        : catalogItems;

    return pool
      .filter((c) => {
        if (mode === 'todo' && (c.isFound || c.isOwnHidden || c.statut !== 'A'))
          return false;
        if (mode === 'active' && (c.isOwnHidden || c.statut !== 'A'))
          return false;
        if (mode === 'new' && !c.isNewSinceImport) return false;
        if (mode === 'prems' && !c.isPrems) return false;
        if (mode === 'starred' && !ctx.starred.has(c.numero)) return false;
        if (mode === 'found' && !c.isFound) return false;
        if (deptFilter !== 'ALL' && c.dept !== deptFilter) return false;
        if (zoneFilter !== 'ALL' && c.sheetName !== zoneFilter) return false;
        if (q) {
          const extraMy = c.myFind
            ? `${c.myFind.commune} ${c.myFind.commentaire} ${c.myFind.dateIso} ${formatIsoFr(c.myFind.dateIso)}`
            : '';
          const hay =
            `${c.numero} ${c.nom} ${c.localisation} ${c.cacheur} ${c.dept} ${extraMy}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (mode === 'found' && a.myFind && b.myFind) {
          const da = a.myFind.dateIso || '';
          const db = b.myFind.dateIso || '';
          if (da !== db) return db.localeCompare(da);
        }
        return b.numero - a.numero;
      });
  }

  function draw() {
    const { catalogItems, outsideFoundItems, totalUniqueFound } =
      buildCombinedItems();
    const results = getFiltered(catalogItems, outsideFoundItems);

    const activePoolForFilters =
      mode === 'found'
        ? [...catalogItems.filter((x) => x.isFound), ...outsideFoundItems]
        : catalogItems;
    const uniqueDepts = Array.from(
      new Set(activePoolForFilters.map((x) => x.dept).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));

    const totalPages = Math.max(1, Math.ceil(results.length / pageSize));
    if (page >= totalPages) page = totalPages - 1;
    const slice =
      mode === 'starred'
        ? results
        : results.slice(page * pageSize, (page + 1) * pageSize);

    const showMyFindCol = mode === 'found';

    container.innerHTML = `
      <div class="card no-print">
        <div class="card-header">
          <h3 class="card-title">🧭 Explorateur des Cartocistes &amp; Panier de Sortie</h3>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            ${
              ctx.starred.size > 0
                ? `<button class="btn btn-outline btn-sm" id="btn-clear-stars">Vider le panier (${ctx.starred.size})</button>`
                : ''
            }
            <button class="btn btn-primary btn-sm" id="btn-print-list">
              🖨️ Imprimer cette liste (${fmtNum(slice.length)})
            </button>
          </div>
        </div>

        <div class="pill-group" style="margin-bottom: 12px;">
          ${
            ctx.snapshot
              ? `<button class="pill-btn ${mode === 'todo' ? 'active' : ''}" data-mode="todo">🎯 À chercher (Actives non trouvées)</button>
                 <button class="pill-btn ${mode === 'new' ? 'active' : ''}" data-mode="new">🆕 Nouvelles (${fmtNum(ctx.diff.newCistes.length)})</button>`
              : `<button class="pill-btn ${mode === 'active' ? 'active' : ''}" data-mode="active">🟢 Toutes les actives</button>`
          }
          <button class="pill-btn ${mode === 'prems' ? 'active' : ''}" data-mode="prems">⭐ Prem's (${fmtNum(ctx.diff.premsOpportunities.length)})</button>
          <button class="pill-btn ${mode === 'starred' ? 'active' : ''}" data-mode="starred">🧺 Mon Panier de sortie (${fmtNum(ctx.starred.size)})</button>
          ${
            ctx.snapshot
              ? `<button class="pill-btn ${mode === 'found' ? 'active' : ''}" data-mode="found">✅ Déjà trouvées (${fmtNum(totalUniqueFound)})</button>`
              : ''
          }
          <button class="pill-btn ${mode === 'all' ? 'active' : ''}" data-mode="all">📚 Tout le catalogue suivi (${fmtNum(catalogItems.length)})</button>
        </div>

        <div class="filter-bar" style="margin-bottom: 0;">
          <input
            type="search"
            id="exp-search"
            class="input-control"
            style="flex: 1; min-width: 240px;"
            placeholder="${
              mode === 'found'
                ? 'Rechercher par N°, nom, commune, commentaire personnel, année, cacheur…'
                : 'Rechercher par N°, nom, indice de localisation, commune, cacheur…'
            }"
            value="${esc(searchQuery)}"
          />
          <select id="exp-dept" class="input-control">
            <option value="ALL">Tous départements (${uniqueDepts.length})</option>
            ${uniqueDepts
              .map(
                (d) =>
                  `<option value="${esc(d)}" ${deptFilter === d ? 'selected' : ''}>Dép. ${esc(d)}</option>`
              )
              .join('')}
          </select>
          <select id="exp-zone" class="input-control">
            <option value="ALL">Toutes les zones${mode === 'found' ? ' (+ Hors zones)' : ' (35 + zz)'}</option>
            ${
              mode === 'found' && outsideFoundItems.length > 0
                ? `<option value="${esc(OUTSIDE_ZONE_LABEL)}" ${
                    zoneFilter === OUTSIDE_ZONE_LABEL ? 'selected' : ''
                  }>🌍 ${esc(OUTSIDE_ZONE_LABEL)} (${fmtNum(outsideFoundItems.length)})</option>`
                : ''
            }
            ${ctx.trackedData.zones
              .filter((z) => deptFilter === 'ALL' || z.dept === deptFilter)
              .map(
                (z) =>
                  `<option value="${esc(z.sheetName)}" ${
                    zoneFilter === z.sheetName ? 'selected' : ''
                  }>${esc(z.sheetName)}</option>`
              )
              .join('')}
          </select>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <strong>${fmtNum(results.length)}</strong> ciste${results.length > 1 ? 's' : ''} correspondante${results.length > 1 ? 's' : ''}
            ${
              mode === 'found' && outsideFoundItems.length > 0 && zoneFilter === 'ALL' && deptFilter === 'ALL' && !searchQuery.trim()
                ? ` <span style="font-size:13px; color:var(--text-muted);">(${fmtNum(totalUniqueFound - outsideFoundItems.length)} dans vos 35 zones + ${fmtNum(outsideFoundItems.length)} hors zones suivies)</span>`
                : ''
            }
            ${
              mode === 'starred'
                ? ' — <em>Fiche de sortie prête à imprimer</em>'
                : ''
            }
          </div>
          ${
            mode !== 'starred' && totalPages > 1
              ? `
            <div class="no-print" style="display:flex; align-items:center; gap:8px;">
              <button class="btn btn-outline btn-sm" id="pg-prev" ${page === 0 ? 'disabled' : ''}>← Précédent</button>
              <span style="font-size:13.5px;">Page <strong>${page + 1}</strong> / ${totalPages}</span>
              <button class="btn btn-outline btn-sm" id="pg-next" ${page >= totalPages - 1 ? 'disabled' : ''}>Suivant →</button>
            </div>
          `
              : ''
          }
        </div>

        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th class="no-print">🧺</th>
                <th>N°</th>
                <th>Nom de la ciste</th>
                <th>Zone</th>
                <th>Localisation / Commune</th>
                <th>Cacheur</th>
                ${
                  showMyFindCol
                    ? '<th>Trouvée par nous &amp; Note</th>'
                    : '<th title="Date de la dernière visite enregistrée sur cistes.net (tous chercheurs confondus)">Dernier trouveur</th>'
                }
                <th>Statut</th>
                <th class="no-print">Mon carnet</th>
              </tr>
            </thead>
            <tbody>
              ${
                slice.length === 0
                  ? `<tr><td colspan="9" style="text-align:center; padding:24px; color:var(--text-muted);">Aucune ciste trouvée avec ces filtres. Cliquez sur ☆ sur n'importe quelle ciste pour garnir votre Panier de sortie.</td></tr>`
                  : slice
                      .map((c) => {
                        const isStar = ctx.starred.has(c.numero);
                        const isOwn = isOwnHiddenCiste(
                          c.cacheur,
                          ctx.cacheurData.pseudo
                        );
                        const rowClass = isOwn
                          ? 'row-own-ciste'
                          : c.isFound && mode !== 'found'
                          ? 'row-found-ciste'
                          : '';
                        return `
                          <tr class="${rowClass}">
                            <td class="no-print">
                              <button class="star-btn" data-star="${c.numero}" title="Panier de sortie">${isStar ? '⭐' : '☆'}</button>
                            </td>
                            <td>
                              <a href="${cisteNetUrl(c.numero)}" target="_blank" rel="noopener"><strong>#${c.numero}</strong></a>
                            </td>
                            <td>
                              ${esc(c.nom)}
                              ${isOwn ? '<span class="badge badge-amber" style="margin-left:4px;">🎁 Ma ciste</span>' : ''}
                              ${c.isOutsideTrackedZones ? `<span class="badge badge-blue" style="margin-left:4px;">Hors zones (${esc(c.dept)})</span>` : ''}
                              ${c.isNewSinceImport ? '<span class="badge badge-amber" style="margin-left:4px;">Nouvelle</span>' : ''}
                              ${c.isPrems && !isOwn ? '<span class="badge badge-amber" style="margin-left:4px;">Prem\'s</span>' : ''}
                              ${c.isFound && mode !== 'found' ? '<span class="badge badge-green" style="margin-left:4px;">✔ Dans mon carnet</span>' : ''}
                            </td>
                            <td>${
                              c.isOutsideTrackedZones
                                ? `<span style="color:var(--text-muted); font-size:13px;">Hors zones (Dép. ${esc(c.dept)})</span>`
                                : esc(c.sheetName)
                            }</td>
                            <td>${
                              showMyFindCol && c.myFind?.commune
                                ? `<strong>${esc(c.myFind.commune)}</strong>${
                                    c.localisation && c.localisation !== c.myFind.commune && c.localisation !== '—'
                                      ? ` <span style="color:var(--text-muted); font-size:12.5px;">(${esc(c.localisation)})</span>`
                                      : ''
                                  }`
                                : esc(c.localisation)
                            }</td>
                            <td>${isOwn ? `<strong>${esc(c.cacheur)}</strong>` : esc(c.cacheur)}</td>
                            <td>${
                              showMyFindCol && c.myFind
                                ? `<div><strong>${esc(formatIsoFr(c.myFind.dateIso))}</strong></div>` +
                                  (c.myFind.commentaire
                                    ? `<div style="font-size:12.5px; color:var(--text-muted); max-width:240px;">💬 ${esc(c.myFind.commentaire)}</div>`
                                    : '')
                                : formatLastFinderHtml(c.trouveeLe)
                            }</td>
                            <td>${statusBadgeHtml(c.statut)}</td>
                            <td class="no-print">
                              ${
                                isOwn
                                  ? '<span style="font-size:12.5px; font-weight:600; color:#92400e;">🎁 Cachée par moi</span>'
                                  : showMyFindCol && c.myFind
                                  ? `<button class="btn btn-outline btn-sm" data-edit-myfind="${c.numero}">✏️ Modifier</button>`
                                  : ctx.snapshot && !c.isFound
                                  ? `<button class="btn btn-outline btn-sm" data-mark-found="${c.numero}" title="Je viens de la trouver : l'ajouter à mon carnet">➕ Noter trouvée</button>`
                                  : c.isFound
                                  ? '<span style="font-size:12.5px; font-weight:600; color:var(--primary);">✔ Déjà trouvée</span>'
                                  : `<a class="btn btn-outline btn-sm" href="${cisteNetUrl(c.numero)}" target="_blank" rel="noopener">Énigme ↗</a>`
                              }
                            </td>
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

    // Events
    container.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = (btn as HTMLElement).dataset.mode || 'todo';
        if (nextMode !== 'found' && zoneFilter === OUTSIDE_ZONE_LABEL) {
          zoneFilter = 'ALL';
        }
        mode = nextMode;
        page = 0;
        draw();
      });
    });

    const searchEl = container.querySelector('#exp-search') as HTMLInputElement | null;
    searchEl?.addEventListener('input', () => {
      searchQuery = searchEl.value;
      page = 0;
      const pos = searchEl.selectionStart ?? searchQuery.length;
      draw();
      const nextInput = container.querySelector('#exp-search') as HTMLInputElement | null;
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(pos, pos);
      }
    });

    const deptEl = container.querySelector('#exp-dept') as HTMLSelectElement | null;
    deptEl?.addEventListener('change', () => {
      deptFilter = deptEl.value;
      if (zoneFilter !== OUTSIDE_ZONE_LABEL) {
        zoneFilter = 'ALL';
      }
      page = 0;
      draw();
    });

    const zoneEl = container.querySelector('#exp-zone') as HTMLSelectElement | null;
    zoneEl?.addEventListener('change', () => {
      zoneFilter = zoneEl.value;
      page = 0;
      draw();
    });

    container.querySelector('#pg-prev')?.addEventListener('click', () => {
      if (page > 0) {
        page--;
        draw();
      }
    });
    container.querySelector('#pg-next')?.addEventListener('click', () => {
      page++;
      draw();
    });

    container.querySelector('#btn-print-list')?.addEventListener('click', () => {
      window.print();
    });

    container.querySelector('#btn-clear-stars')?.addEventListener('click', () => {
      for (const n of Array.from(ctx.starred)) {
        ctx.toggleStar(n);
      }
      draw();
    });

    container.querySelectorAll('[data-star]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx.toggleStar(Number((btn as HTMLElement).dataset.star));
        draw();
      });
    });

    container.querySelectorAll('[data-mark-found]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx.openAddOrEditFindModal(
          undefined,
          Number((btn as HTMLElement).dataset.markFound)
        );
      });
    });

    container.querySelectorAll('[data-edit-myfind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!ctx.snapshot) return;
        const num = Number((btn as HTMLElement).dataset.editMyfind);
        const fc = ctx.snapshot.foundCistes.find((x) => x.numero === num);
        if (fc) ctx.openAddOrEditFindModal(fc);
      });
    });
  }

  draw();
}
