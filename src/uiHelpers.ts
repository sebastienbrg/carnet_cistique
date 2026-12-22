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
  onExportExcel: () => void;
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
    return `<span class="badge badge-green" title="Active">Active</span>`;
  }
  if (clean === 'AD') {
    return `<span class="badge badge-amber" title="Aurait disparu">Aurait disparu</span>`;
  }
  if (clean === 'S') {
    return `<span class="badge badge-amber" title="Soupçon de disparition">Soupçon</span>`;
  }
  return `<span class="badge badge-red" title="Disparue">Disparue</span>`;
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
