import type {
  CacheurProfileData,
  CommunityGraphData,
  CommunesDb,
  CisteStatus,
  DiffReport,
  EnrichedCiste,
  FoundCiste,
  FrancePulseData,
  RochelleCistesStatsData,
  TrackedData,
  TrackedZone,
  UserWorkbookSnapshot,
} from './types';
import type { GeocodedFoundCiste } from './geocoder';

export interface AppContext {
  trackedData: TrackedData;
  pulseData: FrancePulseData;
  cacheurData: CacheurProfileData;
  communityGraph: CommunityGraphData | null;
  rochelleStats: RochelleCistesStatsData | null;
  deptGeoJson: GeoJSON.FeatureCollection;
  communesDb: CommunesDb;
  snapshot: UserWorkbookSnapshot | null;
  allCistes: EnrichedCiste[];
  byNumero: Map<number, EnrichedCiste>;
  zonesByCustomId: Map<string, TrackedZone>;
  diff: DiffReport;
  geocodedFinds: GeocodedFoundCiste[];
  starred: Set<number>;
  toggleStar: (numero: number) => void;
  onImportFile: (file: File) => Promise<void>;
  onExportExcel: (incrementType?: 'minor' | 'major') => void;
  openAddOrEditFindModal: (existing?: FoundCiste, prefillNumero?: number) => void;
  navigateTo: (
    tab: NavTabId,
    opts?: { zoneFilter?: string; cacheurFilter?: string; presetMode?: string }
  ) => void;
}

export type NavTabId =
  | 'home'
  | 'my-map'
  | 'cacheur'
  | 'network'
  | 'france-pulse'
  | 'retro'
  | 'explorer';

export function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmtNum(n: number): string {
  return n.toLocaleString('fr-FR');
}

export function cisteNetUrl(numero: number): string {
  return `https://www.cistes.net/choixciste.php?numero=${numero}`;
}

export function statusBadgeHtml(st: CisteStatus): string {
  const clean = String(st).trim().toUpperCase();
  if (clean === 'A') {
    return `<span class="badge badge-green" title="Active : ciste en place et cherchable sur cistes.net.">Active</span>`;
  }
  if (clean === 'AD') {
    return `<span class="badge badge-amber" title="Aurait disparu : un chercheur ne l'a pas trouvée sur place, mais la disparition n'est pas encore confirmée par le cacheur.">Aurait disparu</span>`;
  }
  if (clean === 'S') {
    return `<span class="badge badge-amber" title="Soupçon de disparition : un doute existe sur sa présence sur le terrain.">Soupçon</span>`;
  }
  return `<span class="badge badge-red" title="Disparue : ciste déclarée disparue (introuvable ou retirée sur cistes.net).">Disparue</span>`;
}

export function newBadgeHtml(baselineMaxNumero?: number): string {
  const rangeHint = baselineMaxNumero
    ? ` (N° > #${fmtNum(baselineMaxNumero)})`
    : '';
  return `<span class="badge badge-amber" title="Nouvelle : ciste publiée après la plus récente de votre Excel${rangeHint}.">🆕 Nouvelle</span>`;
}

export function forgottenBadgeHtml(baselineMaxNumero?: number): string {
  const rangeHint = baselineMaxNumero
    ? ` (N° ≤ #${fmtNum(baselineMaxNumero)})`
    : '';
  return `<span class="badge badge-purple" title="Oubliée : ciste plus ancienne${rangeHint} absente de l'onglet « Toutes les loc » de votre Excel (zone non actualisée récemment ou ciste nouvellement localisée).">📌 Oubliée</span>`;
}

export function premsBadgeHtml(): string {
  return `<span class="badge badge-amber" title="Prem's : ciste active jamais encore trouvée par aucun joueur sur cistes.net — soyez le premier !">⭐ Prem's</span>`;
}

export function ownBadgeHtml(pseudo?: string): string {
  const who = pseudo ? ` par ${esc(pseudo)}` : '';
  return `<span class="badge badge-amber" title="Ma ciste : ciste cachée${who} (exclue des cistes à chercher).">🎁 Ma ciste${pseudo ? ` (${esc(pseudo)})` : ''}</span>`;
}

export function foundBadgeHtml(): string {
  return `<span class="badge badge-green" title="Dans mon carnet : ciste déjà enregistrée dans votre onglet « Nos cistes trouvées ».">✔ Dans mon carnet</span>`;
}

export function renderExportDropdownHtml(
  idPrefix: string,
  label: string,
  nextVersions: { minor: string; major: string },
  btnClass = 'btn btn-gold btn-sm'
): string {
  return `
    <div class="export-dropdown" id="${idPrefix}-wrap">
      <button class="${btnClass}" type="button" id="${idPrefix}-btn" aria-haspopup="true" aria-expanded="false">
        ${label} ▾
      </button>
      <div class="export-menu" id="${idPrefix}-menu" hidden>
        <button type="button" class="export-menu-item" data-export-inc="minor">
          <strong>🔹 Incrément mineur (v${esc(nextVersions.minor)}.xlsx)</strong>
          <span>Mise à jour courante (trouvailles, zones)</span>
        </button>
        <button type="button" class="export-menu-item" data-export-inc="major">
          <strong>🔷 Incrément majeur (v${esc(nextVersions.major)}.xlsx)</strong>
          <span>Nouvelle version majeure du classeur</span>
        </button>
      </div>
    </div>
  `;
}

export function wireExportDropdown(
  root: ParentNode,
  idPrefix: string,
  onExport: (incrementType: 'minor' | 'major') => void
): () => void {
  const wrap = root.querySelector(`#${idPrefix}-wrap`) as HTMLElement | null;
  const btn = root.querySelector(`#${idPrefix}-btn`) as HTMLButtonElement | null;
  const menu = root.querySelector(`#${idPrefix}-menu`) as HTMLElement | null;
  if (!wrap || !btn || !menu) return () => {};

  const close = () => {
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  };

  const onBtnClick = (e: Event) => {
    e.stopPropagation();
    const opening = menu.hidden;
    menu.hidden = !opening;
    btn.setAttribute('aria-expanded', String(opening));
  };

  const onDocClick = (e: Event) => {
    if (!wrap.contains(e.target as Node)) close();
  };

  btn.addEventListener('click', onBtnClick);
  document.addEventListener('click', onDocClick);

  menu.querySelectorAll('[data-export-inc]').forEach((item) => {
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      const inc =
        (item as HTMLElement).dataset.exportInc === 'major' ? 'major' : 'minor';
      close();
      onExport(inc);
    });
  });

  return () => {
    document.removeEventListener('click', onDocClick);
  };
}

function parseSortableValue(raw: string): { isEmpty: boolean; num: number | null; str: string } {
  const s = raw.replace(/\s+/g, ' ').trim();
  if (!s || s === '—' || s === '-' || /^jamais trouvée$/i.test(s)) {
    return { isEmpty: true, num: null, str: '' };
  }
  // French date DD/MM/YYYY -> YYYY-MM-DD for chronological sort
  const dm = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (dm) {
    return { isEmpty: false, num: null, str: `${dm[3]}-${dm[2]}-${dm[1]}` };
  }
  // Leading #12345 or pure number (with optional spaces / %)
  const numMatch = /^#?(-?\d[\d\s]*(?:[.,]\d+)?)\s*%?$/.exec(s);
  if (numMatch) {
    const n = parseFloat(numMatch[1].replace(/\s+/g, '').replace(',', '.'));
    if (Number.isFinite(n)) return { isEmpty: false, num: n, str: s };
  }
  return { isEmpty: false, num: null, str: s.toLowerCase() };
}

export function makeTablesSortable(root: ParentNode): void {
  root.querySelectorAll('table.data-table').forEach((table) => {
    if ((table as HTMLElement).dataset.manualSort === 'true') return;
    const thead = table.querySelector('thead');
    const tbody = table.querySelector('tbody');
    if (!thead || !tbody) return;
    const headers = Array.from(thead.querySelectorAll('th'));

    headers.forEach((th, colIdx) => {
      if (th.hasAttribute('data-nosort')) return;
      th.classList.add('sortable-th');
      if (!th.querySelector('.sort-ind')) {
        const ind = document.createElement('span');
        ind.className = 'sort-ind';
        ind.textContent = ' ⇅';
        th.appendChild(ind);
      }

      th.addEventListener('click', () => {
        const rows = Array.from(tbody.querySelectorAll('tr'));
        if (rows.length <= 1 && rows[0]?.querySelector('td[colspan]')) return;

        const prevDir = th.getAttribute('aria-sort');
        const nextDir: 'ascending' | 'descending' =
          prevDir === 'ascending' ? 'descending' : 'ascending';

        headers.forEach((h) => {
          h.removeAttribute('aria-sort');
          const ind = h.querySelector('.sort-ind');
          if (ind) ind.textContent = ' ⇅';
        });
        th.setAttribute('aria-sort', nextDir);
        const myInd = th.querySelector('.sort-ind');
        if (myInd) myInd.textContent = nextDir === 'ascending' ? ' ▲' : ' ▼';

        const mult = nextDir === 'ascending' ? 1 : -1;
        rows.sort((ra, rb) => {
          const ca = ra.children[colIdx] as HTMLElement | undefined;
          const cb = rb.children[colIdx] as HTMLElement | undefined;
          const vaRaw = ca?.dataset.sortVal ?? ca?.textContent ?? '';
          const vbRaw = cb?.dataset.sortVal ?? cb?.textContent ?? '';
          const va = parseSortableValue(vaRaw);
          const vb = parseSortableValue(vbRaw);

          if (va.isEmpty && vb.isEmpty) return 0;
          if (va.isEmpty) return 1;
          if (vb.isEmpty) return -1;

          if (va.num !== null && vb.num !== null) {
            return (va.num - vb.num) * mult;
          }
          return (
            va.str.localeCompare(vb.str, 'fr', {
              numeric: true,
              sensitivity: 'base',
            }) * mult
          );
        });

        for (const r of rows) tbody.appendChild(r);
      });
    });
  });
}

export function formatLastFinderHtml(trouveeLe: string): string {
  const clean = (trouveeLe || '').trim();
  if (!clean || /^-+$/.test(clean)) {
    return `<span style="color:var(--text-muted); font-style:italic;">Jamais trouvée</span>`;
  }
  return esc(clean);
}

export function isOwnHiddenCiste(cacheur: string, ownPseudo: string): boolean {
  return (
    Boolean(cacheur) &&
    Boolean(ownPseudo) &&
    cacheur.trim().toLowerCase() === ownPseudo.trim().toLowerCase()
  );
}
