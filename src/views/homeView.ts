import { formatIsoFr, formatNextVersions } from '../excelEngine';
import {
  type AppContext,
  cisteNetUrl,
  esc,
  fmtNum,
  forgottenBadgeHtml,
  formatLastFinderHtml,
  foundBadgeHtml,
  isOwnHiddenCiste,
  makeTablesSortable,
  newBadgeHtml,
  ownBadgeHtml,
  premsBadgeHtml,
  renderExportDropdownHtml,
  statusBadgeHtml,
  wireExportDropdown,
} from '../uiHelpers';

type FeedSubTab = 'new' | 'forgotten' | 'prems' | 'status' | 'recent-finds';

export function renderHomeView(container: HTMLElement, ctx: AppContext): void {
  let activeSubTab: FeedSubTab = ctx.snapshot ? 'new' : 'prems';
  let feedZoneFilter = 'ALL';
  let cleanupExport: (() => void) | null = null;

  function draw() {
    if (cleanupExport) {
      cleanupExport();
      cleanupExport = null;
    }
    const snap = ctx.snapshot;
    const { diff, trackedData } = ctx;
    const syncDateFr = formatIsoFr(trackedData.syncedAt.slice(0, 10));

    // Compute per-zone completion stats (excluding cistes hidden by rochelle herself!)
    const ownLow = ctx.cacheurData.pseudo.trim().toLowerCase();
    const foundSet = new Set(snap ? snap.foundCistes.map((f) => f.numero) : []);
    const zoneCards = trackedData.zones
      .filter((z) => !z.isUnlocalized)
      .map((z) => {
        let activeTotal = 0;
        let activeFound = 0;
        let anyFound = 0;
        let ownHiddenInZone = 0;
        for (const c of z.cistes) {
          if (c[3].trim().toLowerCase() === ownLow) {
            ownHiddenInZone++;
            continue;
          }
          const isF = foundSet.has(c[0]);
          if (isF) anyFound++;
          if (c[5] === 'A') {
            activeTotal++;
            if (isF) activeFound++;
          }
        }
        const remaining = activeTotal - activeFound;
        const pct =
          activeTotal > 0 ? Math.round((activeFound / activeTotal) * 100) : 0;
        return {
          z,
          activeTotal,
          activeFound,
          anyFound,
          remaining,
          pct,
          ownHiddenInZone,
        };
      });

    const totalActiveAcrossZones = zoneCards.reduce(
      (acc, x) => acc + x.activeTotal,
      0
    );
    const totalActiveFound = zoneCards.reduce(
      (acc, x) => acc + x.activeFound,
      0
    );

    const nextVersions = formatNextVersions(snap ? snap.versionNum : 27);

    container.innerHTML = `
      <!-- Excel Import / Status Card -->
      <div class="card">
        ${
          !snap
            ? `
          <div class="dropzone" id="xls-dropzone">
            <div style="font-size: 38px; margin-bottom: 8px;">📂</div>
            <h2 style="margin: 0 0 6px; font-size: 19px; color: var(--primary);">
              Ouvrir mon fichier Excel de cistes (.xls ou .xlsx)
            </h2>
            <p style="margin: 0 auto 14px; max-width: 620px; color: var(--text-muted);">
              Glissez-déposez votre fichier <strong>essai classement cistes v27.xls</strong> ici (ou cliquez pour le choisir).
              Vous pourrez explorer vos trouvailles sur la carte, découvrir votre rétrospective et télécharger votre classeur mis à jour en 1 clic !
            </p>
            <button class="btn btn-primary" type="button">Choisir mon fichier Excel…</button>
            <div style="margin-top: 12px; font-size: 12.5px; color: var(--text-muted);">
              🔒 <strong>100% privé &amp; sous votre contrôle :</strong> votre fichier reste uniquement dans votre navigateur sur cet ordinateur. Il n'est jamais envoyé sur Internet, et vous pouvez réimporter une nouvelle version modifiée dans Excel à tout moment.
            </div>
          </div>
        `
            : `
          <div class="dropzone dropzone-compact" id="xls-dropzone" title="Glissez un fichier Excel plus récent ici si vous l'avez modifié dans Excel">
            <div>
              <div style="font-weight: 700; font-size: 16px; color: var(--primary);">
                ✅ Classeur actif : ${esc(snap.fileName)}
                <span class="badge badge-green" style="margin-left: 6px;">${fmtNum(snap.foundCistes.length)} trouvailles</span>
              </div>
              <div style="font-size: 13px; color: var(--text-muted); margin-top: 3px;">
                🔒 Stocké localement sur votre ordinateur • Cartocistes synchronisées le <strong>${esc(syncDateFr)}</strong> (${fmtNum(trackedData.totalTrackedCistes)} cistes dans vos 35 zones)
              </div>
            </div>
            <div style="display: flex; flex-wrap: wrap; gap: 8px;">
              <button class="btn btn-outline" type="button" id="btn-replace-xls">
                📂 Charger un autre Excel…
              </button>
              <button class="btn btn-outline" type="button" id="btn-add-find-home">
                ➕ Ajouter une trouvaille
              </button>
              ${renderExportDropdownHtml('home-export', "💾 Télécharger l'Excel mis à jour", nextVersions, 'btn btn-gold')}
            </div>
          </div>
        `
        }
        <input type="file" id="xls-file-input" accept=".xls,.xlsx" style="display:none" />
      </div>

      <!-- KPI Summary Grid -->
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Cistes trouvées</div>
          <div class="kpi-value">${snap ? fmtNum(snap.foundCistes.length) : '—'}</div>
          <div class="kpi-sub">
            ${
              snap && snap.foundCistes.length > 0
                ? `Dont ${fmtNum(totalActiveFound)} / ${fmtNum(totalActiveAcrossZones)} actives dans vos 35 zones`
                : 'Chargez votre fichier Excel pour croiser vos données'
            }
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label" title="Cistes absentes de votre Excel avec un N° strictement supérieur au plus grand N° de votre Excel">🆕 Nouvelles depuis votre Excel</div>
          <div class="kpi-value" style="color: var(--amber);">
            ${snap ? `+${fmtNum(diff.newCistes.length)}` : fmtNum(trackedData.totalTrackedCistes)}
          </div>
          <div class="kpi-sub">
            ${
              snap
                ? `N° > #${fmtNum(diff.baselineMaxNumero)} (et ${fmtNum(diff.forgottenCistes.length)} oubliées ≤ #${fmtNum(diff.baselineMaxNumero)})`
                : 'Cistes référencées dans les 35 zones suivies'
            }
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">⭐ Opportunités "Prem's"</div>
          <div class="kpi-value" style="color: #b45309;">${fmtNum(diff.premsOpportunities.length)}</div>
          <div class="kpi-sub">Cistes actives jamais trouvées par personne !</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">🔧 Lignes #N/A résolues auto</div>
          <div class="kpi-value" style="color: var(--blue);">
            ${snap ? fmtNum(diff.resolvedNaCount) : '—'}
          </div>
          <div class="kpi-sub">Trouvailles récentes rattachées à leur zone à l'export</div>
        </div>

        <div class="kpi-card" style="cursor:pointer" id="kpi-starred">
          <div class="kpi-label">🧺 Mon Panier de sortie</div>
          <div class="kpi-value">${fmtNum(ctx.starred.size)}</div>
          <div class="kpi-sub">Cliquez pour voir &amp; imprimer votre sélection →</div>
        </div>
      </div>

      <!-- Quoi de neuf / Recent Finds Card -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">📬 Quoi de neuf dans vos zones &amp; carnet ?</h3>
          <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
            <select id="feed-zone-select" class="input-control" style="padding:5px 10px;">
              <option value="ALL">Toutes mes zones (35 + zz)</option>
              ${trackedData.zones
                .map(
                  (z) =>
                    `<option value="${esc(z.sheetName)}" ${
                      feedZoneFilter === z.sheetName ? 'selected' : ''
                    }>${esc(z.sheetName)}</option>`
                )
                .join('')}
            </select>
          </div>
        </div>

        <div class="pill-group" style="margin-bottom: 14px;">
          ${
            snap
              ? `
            <button class="pill-btn ${activeSubTab === 'new' ? 'active' : ''}" data-sub="new" title="Cistes absentes de votre Excel avec un N° > #${fmtNum(diff.baselineMaxNumero)} (publiées après votre fichier).">
              🆕 Nouvelles (${fmtNum(diff.newCistes.length)})
            </button>
            <button class="pill-btn ${activeSubTab === 'forgotten' ? 'active' : ''}" data-sub="forgotten" title="Cistes absentes de « Toutes les loc » avec un N° ≤ #${fmtNum(diff.baselineMaxNumero)} (anciennes cistes de zones non actualisées dans votre Excel ou nouvellement localisées).">
              📌 Oubliées (${fmtNum(diff.forgottenCistes.length)})
            </button>
          `
              : ''
          }
          <button class="pill-btn ${activeSubTab === 'prems' ? 'active' : ''}" data-sub="prems" title="Cistes actives jamais encore trouvées par personne sur cistes.net (hors vos propres caches).">
            ⭐ Jamais trouvées / Prem's (${fmtNum(diff.premsOpportunities.length)})
          </button>
          ${
            snap
              ? `
            <button class="pill-btn ${activeSubTab === 'status' ? 'active' : ''}" data-sub="status" title="Cistes présentes dans votre Excel dont le statut (Active, Aurait disparu, Disparue) a changé sur cistes.net.">
              🔄 Changements de statut (${fmtNum(diff.statusChanges.length)})
            </button>
            <button class="pill-btn ${activeSubTab === 'recent-finds' ? 'active' : ''}" data-sub="recent-finds" title="Vos 50 dernières trouvailles enregistrées dans « Nos cistes trouvées ».">
              📝 Mes dernières trouvailles (compléter communes / notes)
            </button>
          `
              : ''
          }
        </div>

        ${renderFeedTable(ctx, activeSubTab, feedZoneFilter)}
      </div>

      <!-- 35 Zones Completion Progress -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">🏔️ Progression dans vos 35 Zones Cartocistes</h3>
          <span style="font-size: 13px; color: var(--text-muted);">
            Cliquez sur une zone pour explorer ses cistes à chercher
          </span>
        </div>
        <div class="zones-grid">
          ${zoneCards
            .map(
              ({ z, activeTotal, activeFound, remaining, pct }) => `
            <div class="zone-item" data-zone-sheet="${esc(z.sheetName)}">
              <div style="display:flex; justify-content:space-between; align-items:baseline; gap:6px;">
                <div style="font-weight: 700; font-size: 14.5px; color: var(--text);">
                  <span class="badge badge-green" style="margin-right:4px;">#${z.customId}</span>
                  ${esc(z.label)}
                </div>
                <span style="font-size: 12px; color: var(--text-muted); font-weight: 600;">Dép. ${esc(z.dept)}</span>
              </div>
              <div style="display:flex; justify-content:space-between; font-size: 13px; color: var(--text-muted); margin-top: 6px;">
                <span>
                  ${
                    snap
                      ? `<strong>${fmtNum(activeFound)}</strong> / ${fmtNum(activeTotal)} actives (${pct}%)`
                      : `<strong>${fmtNum(activeTotal)}</strong> actives (${fmtNum(z.cistes.length)} total)`
                  }
                </span>
                ${
                  snap
                    ? `<span style="color: var(--primary); font-weight: 600;">${fmtNum(remaining)} à chercher</span>`
                    : ''
                }
              </div>
              ${
                snap
                  ? `
                <div class="progress-track">
                  <div class="progress-fill" style="width: ${pct}%"></div>
                </div>
              `
                  : ''
              }
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `;

    // Wire events
    const dropzone = container.querySelector('#xls-dropzone') as HTMLElement | null;
    const fileInput = container.querySelector('#xls-file-input') as HTMLInputElement | null;
    const btnReplace = container.querySelector('#btn-replace-xls');
    const btnAddFind = container.querySelector('#btn-add-find-home');

    if (dropzone && fileInput) {
      dropzone.addEventListener('click', (ev) => {
        const tgt = ev.target as HTMLElement;
        if (tgt.closest('#btn-add-find-home') || tgt.closest('#home-export-wrap')) {
          return;
        }
        fileInput.click();
      });
      dropzone.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('dragover');
      });
      dropzone.addEventListener('drop', (ev) => {
        ev.preventDefault();
        dropzone.classList.remove('dragover');
        const f = ev.dataTransfer?.files?.[0];
        if (f) void ctx.onImportFile(f);
      });
      fileInput.addEventListener('change', () => {
        const f = fileInput.files?.[0];
        if (f) void ctx.onImportFile(f);
      });
    }

    if (btnReplace && fileInput) {
      btnReplace.addEventListener('click', (e) => {
        e.stopPropagation();
        fileInput.click();
      });
    }
    if (btnAddFind) {
      btnAddFind.addEventListener('click', (e) => {
        e.stopPropagation();
        ctx.openAddOrEditFindModal();
      });
    }
    cleanupExport = wireExportDropdown(container, 'home-export', ctx.onExportExcel);

    container.querySelector('#kpi-starred')?.addEventListener('click', () => {
      ctx.navigateTo('explorer', { presetMode: 'starred' });
    });

    const zoneSelect = container.querySelector('#feed-zone-select') as HTMLSelectElement | null;
    zoneSelect?.addEventListener('change', () => {
      feedZoneFilter = zoneSelect.value;
      draw();
    });

    container.querySelectorAll('[data-sub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSubTab = (btn as HTMLElement).dataset.sub as FeedSubTab;
        draw();
      });
    });

    container.querySelectorAll('[data-star]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number((btn as HTMLElement).dataset.star);
        ctx.toggleStar(num);
        draw();
      });
    });

    container.querySelectorAll('[data-mark-found]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number((btn as HTMLElement).dataset.markFound);
        ctx.openAddOrEditFindModal(undefined, num);
      });
    });

    container.querySelectorAll('[data-edit-find-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!ctx.snapshot) return;
        const idx = Number((btn as HTMLElement).dataset.editFindIdx);
        const fc = ctx.snapshot.foundCistes[idx];
        if (fc) ctx.openAddOrEditFindModal(fc);
      });
    });

    container.querySelectorAll('[data-zone-sheet]').forEach((el) => {
      el.addEventListener('click', () => {
        const sheet = (el as HTMLElement).dataset.zoneSheet || '';
        ctx.navigateTo('explorer', { zoneFilter: sheet, presetMode: 'todo' });
      });
    });

    makeTablesSortable(container);
  }

  draw();
}

function renderFeedTable(
  ctx: AppContext,
  subTab: FeedSubTab,
  zoneFilter: string
): string {
  if (subTab === 'recent-finds' && ctx.snapshot) {
    const list = ctx.snapshot.foundCistes
      .map((fc, idx) => ({ fc, idx }))
      .reverse()
      .slice(0, 50);

    return `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Nom de la ciste</th>
              <th>Date trouvée</th>
              <th>Zone / n°carto</th>
              <th>Dép.</th>
              <th>Commune</th>
              <th>Commentaire</th>
              <th data-nosort>Action</th>
            </tr>
          </thead>
          <tbody>
            ${list
              .map(({ fc, idx }) => {
                const cat = ctx.byNumero.get(fc.numero);
                const resolvedCarto = cat ? cat.colH : fc.nCarto;
                return `
                  <tr>
                    <td><a href="${cisteNetUrl(fc.numero)}" target="_blank" rel="noopener"><strong>#${fc.numero}</strong></a></td>
                    <td>${esc(fc.nom)}</td>
                    <td>${esc(formatIsoFr(fc.dateIso))}</td>
                    <td>${
                      resolvedCarto !== null && resolvedCarto !== ''
                        ? `<span class="badge badge-green">${esc(resolvedCarto)}</span> ${esc(cat?.zoneLabel || '')}`
                        : '<span style="color:var(--text-muted)">Hors zones</span>'
                    }</td>
                    <td>${esc(fc.dept || cat?.dept || '—')}</td>
                    <td>${
                      fc.commune
                        ? esc(fc.commune)
                        : '<span class="badge badge-amber">À compléter</span>'
                    }</td>
                    <td style="max-width:240px;">${esc(fc.commentaire || '—')}</td>
                    <td>
                      <button class="btn btn-outline btn-sm" data-edit-find-idx="${idx}">✏️ Modifier</button>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  if (subTab === 'status') {
    const filtered = ctx.diff.statusChanges.filter(
      (x) => zoneFilter === 'ALL' || x.ciste.sheetName === zoneFilter
    );
    const shown = filtered.slice(0, 80);
    if (shown.length === 0) {
      return `<p style="color:var(--text-muted); margin:8px 0;">Aucun changement de statut détecté dans cette sélection.</p>`;
    }
    return `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Nom</th>
              <th>Zone</th>
              <th>Localisation</th>
              <th>Évolution du statut</th>
              <th title="Date de la dernière visite sur cistes.net (tous joueurs confondus)">Dernier trouveur</th>
            </tr>
          </thead>
          <tbody>
            ${shown
              .map(({ ciste, oldStatut, newStatut }) => {
                const isOwn = isOwnHiddenCiste(
                  ciste.cacheur,
                  ctx.cacheurData.pseudo
                );
                const rowClass = isOwn
                  ? 'row-own-ciste'
                  : ciste.isFound
                  ? 'row-found-ciste'
                  : '';
                return `
              <tr class="${rowClass}">
                <td><a href="${cisteNetUrl(ciste.numero)}" target="_blank" rel="noopener"><strong>#${ciste.numero}</strong></a></td>
                <td>
                  ${esc(ciste.nom)}
                  ${isOwn ? `<span style="margin-left:5px;">${ownBadgeHtml(ctx.cacheurData.pseudo)}</span>` : ''}
                  ${ciste.isFound ? `<span style="margin-left:5px;">${foundBadgeHtml()}</span>` : ''}
                </td>
                <td>${esc(ciste.sheetName)}</td>
                <td>${esc(ciste.localisation)}</td>
                <td>${statusBadgeHtml(oldStatut)} → ${statusBadgeHtml(newStatut)}</td>
                <td>${formatLastFinderHtml(ciste.trouveeLe)}</td>
              </tr>
            `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
      ${
        filtered.length > 80
          ? `<div style="margin-top:8px; font-size:13px; color:var(--text-muted);">Affichage des 80 plus récentes sur ${fmtNum(filtered.length)}.</div>`
          : ''
      }
    `;
  }

  const sourceList =
    subTab === 'new'
      ? ctx.diff.newCistes
      : subTab === 'forgotten'
      ? ctx.diff.forgottenCistes
      : ctx.diff.premsOpportunities;
  const filtered = sourceList.filter(
    (c) => zoneFilter === 'ALL' || c.sheetName === zoneFilter
  );
  const shown = filtered.slice(0, 80);

  if (shown.length === 0) {
    return `<p style="color:var(--text-muted); margin:8px 0;">Aucune ciste dans cette catégorie pour la zone sélectionnée.</p>`;
  }

  return `
    <div style="display:flex; flex-wrap:wrap; gap:14px; font-size:12.5px; color:var(--text-muted); margin-bottom:8px;">
      <span><span class="legend-swatch" style="background:#fef08a; border-color:#eab308;"></span> 🎁 Ciste cachée par <strong>${esc(ctx.cacheurData.pseudo)}</strong></span>
      ${ctx.snapshot ? `<span><span class="legend-swatch" style="background:#d1fae5; border-color:#16a34a;"></span> ✔ Ciste déjà dans votre carnet</span>` : ''}
    </div>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th data-nosort>🧺</th>
            <th>N°</th>
            <th>Nom de la ciste</th>
            <th>Zone</th>
            <th>Localisation</th>
            <th>Cacheur</th>
            <th title="Date de la dernière visite enregistrée sur cistes.net (tous chercheurs confondus)">Dernier trouveur</th>
            <th>Statut</th>
            ${ctx.snapshot ? '<th>Mon carnet</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${shown
            .map((c) => {
              const isStar = ctx.starred.has(c.numero);
              const isOwn = isOwnHiddenCiste(c.cacheur, ctx.cacheurData.pseudo);
              const rowClass = isOwn
                ? 'row-own-ciste'
                : c.isFound
                ? 'row-found-ciste'
                : '';
              return `
                <tr class="${rowClass}">
                  <td>
                    <button class="star-btn" data-star="${c.numero}" title="Ajouter / retirer du panier de sortie">
                      ${isStar ? '⭐' : '☆'}
                    </button>
                  </td>
                  <td>
                    <a href="${cisteNetUrl(c.numero)}" target="_blank" rel="noopener">
                      <strong>#${c.numero}</strong>
                    </a>
                  </td>
                  <td>
                    ${esc(c.nom)}
                    ${isOwn ? `<span style="margin-left:5px;">${ownBadgeHtml()}</span>` : ''}
                    ${c.isNewSinceImport ? `<span style="margin-left:5px;">${newBadgeHtml(ctx.diff.baselineMaxNumero)}</span>` : ''}
                    ${c.isForgottenSinceImport ? `<span style="margin-left:5px;">${forgottenBadgeHtml(ctx.diff.baselineMaxNumero)}</span>` : ''}
                    ${c.isFound ? `<span style="margin-left:5px;">${foundBadgeHtml()}</span>` : ''}
                    ${c.isPrems && !isOwn ? `<span style="margin-left:5px;">${premsBadgeHtml()}</span>` : ''}
                  </td>
                  <td><span class="badge badge-green">${esc(c.sheetName)}</span></td>
                  <td>${esc(c.localisation)}</td>
                  <td>${isOwn ? `<strong>${esc(c.cacheur)}</strong>` : esc(c.cacheur)}</td>
                  <td>${formatLastFinderHtml(c.trouveeLe)}</td>
                  <td>${statusBadgeHtml(c.statut)}</td>
                  ${
                    ctx.snapshot
                      ? `<td>
                          ${
                            isOwn
                              ? '<span style="font-size:12.5px; font-weight:600; color:#92400e;">🎁 Cachée par moi</span>'
                              : c.isFound
                              ? '<span style="font-size:12.5px; font-weight:600; color:var(--primary);">✔ Déjà trouvée</span>'
                              : `<button class="btn btn-outline btn-sm" data-mark-found="${c.numero}" title="Je viens de la trouver : l'ajouter à mon carnet">➕ Noter trouvée</button>`
                          }
                        </td>`
                      : ''
                  }
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    </div>
    ${
      filtered.length > 80
        ? `<div style="margin-top:8px; font-size:13px; color:var(--text-muted);">Affichage des 80 plus récentes sur ${fmtNum(filtered.length)} — utilisez l'onglet <strong>Explorateur</strong> pour tout parcourir.</div>`
        : ''
    }
  `;
}
