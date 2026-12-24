export type CisteStatus = 'A' | 'AD' | 'D' | 'S' | string;

/** Compact tuple from zones_tracked.json: [numero, nom, localisation, cacheur, trouvee_le, statut] */
export type RawTrackedCisteTuple = [number, string, string, string, string, CisteStatus];

export interface TrackedZone {
  customId: number | null;
  colH: number | string;
  isUnlocalized: boolean;
  sheetName: string;
  label: string;
  dept: string;
  deptName: string;
  idRegion: number;
  codeZone: number;
  lat: number;
  lon: number;
  communes: string[];
  cistes: RawTrackedCisteTuple[];
}

export interface TrackedData {
  syncedAt: string;
  totalTrackedCistes: number;
  calibration: [number, number][];
  quarters: string[];
  zones: TrackedZone[];
}

export interface DeptPulseEntry {
  dept: string;
  name: string;
  idRegion: number;
  lat: number;
  lon: number;
  total: number;
  active: number;
  disappeared: number;
  ad: number;
  topCacheurs: [string, number][];
  qCreated: number[];
}

export interface SubzonePulseEntry {
  dept: string;
  name: string;
  lat: number;
  lon: number;
  total: number;
  active: number;
  qCreated: number[];
}

export interface FrancePulseData {
  syncedAt: string;
  totalFranceCistes: number;
  maxCisteNum: number;
  quarters: string[];
  calibration: [number, number][];
  departments: Record<string, DeptPulseEntry>;
  subzones: SubzonePulseEntry[];
}

/** { dept_code: { normalized_commune_name: [lat, lon, display_name] } } */
export type CommunesDb = Record<string, Record<string, [number, number, string]>>;

export interface FoundCiste {
  numero: number;
  nom: string;
  /** ISO YYYY-MM-DD (or empty string if missing) */
  dateIso: string;
  /** Original Excel serial if present */
  excelDate: number | null;
  cartociste: string;
  statusNote: string;
  dept: string;
  commune: string;
  commentaire: string;
  nCarto: number | string | null;
}

export interface UserWorkbookSnapshot {
  fileName: string;
  versionNum: number;
  importedAt: string;
  rawExcelBuffer: ArrayBuffer;
  foundCistes: FoundCiste[];
  /** Baseline { cisteNumero: statut } from 'Toutes les loc' in her imported Excel */
  baselineLocStatus: Record<number, string>;
  /** Any extra user-created rows in 'zz-non localisées' (e.g. 'zz-non localisées astronomie') */
  customZzRows: (string | number)[][];
}

export interface EnrichedCiste {
  numero: number;
  nom: string;
  localisation: string;
  cacheur: string;
  trouveeLe: string;
  statut: CisteStatus;
  zoneLabel: string;
  sheetName: string;
  customId: number | null;
  colH: number | string;
  dept: string;
  idRegion: number;
  codeZone: number;
  isFound: boolean;
  isOwnHidden: boolean;
  isNewSinceImport: boolean;
  isForgottenSinceImport: boolean;
  isPrems: boolean;
  prevStatut?: string;
}

export interface DiffReport {
  newCistes: EnrichedCiste[];
  forgottenCistes: EnrichedCiste[];
  baselineMaxNumero: number;
  statusChanges: { ciste: EnrichedCiste; oldStatut: string; newStatut: string }[];
  premsOpportunities: EnrichedCiste[];
  resolvedNaCount: number;
}

export interface HiddenCisteEntry {
  numero: number;
  nom: string;
  localisation: string;
  zoneName: string;
  dept: string;
  deptName: string;
  idRegion: number;
  codeZone: number | null;
  statut: CisteStatus;
  trouveeLe: string;
  createdQuarter: string;
  createdYear: number;
  lat: number;
  lon: number;
}

export interface CacheurDeptRanking {
  dept: string;
  deptName: string;
  hiddenCount: number;
  rank: number | null;
  totalCacheursInDept: number;
}

export interface CacheurProfileData {
  syncedAt: string;
  pseudo: string;
  totalHidden: number;
  nationalRank: number | null;
  totalNationalCacheurs: number;
  nationalSurvivalPct: number;
  deptRankings: CacheurDeptRanking[];
  cistes: HiddenCisteEntry[];
}

export interface GraphPlayerNode {
  id: string;
  label: string;
  hidden: number;
  found: number;
  interested: number;
  prems: number;
  mainDept: string;
  /** { deptCode: [hiddenInDept, foundInDept] } */
  byDept: Record<string, [number, number]>;
}

/** [hiderIdx, finderIdx, findsCount, interestedOnlyCount, topDept] */
export type HiderFinderEdgeTuple = [number, number, number, number, string];

/** [playerAIdx, playerBIdx, sameDayCount, latestDateFr, topDept] */
export type CoFinderEdgeTuple = [number, number, number, string, string];

export interface CommunityGraphData {
  syncedAt: string;
  focusPseudo: string;
  fetchedCistes: number;
  totalTargetCistes: number;
  players: GraphPlayerNode[];
  hiderFinderEdges: HiderFinderEdgeTuple[];
  coFinderEdges: CoFinderEdgeTuple[];
}

export interface RochellePerCisteStats {
  hiddenDate: string;
  interestedCount: number;
  findersCount: number;
  prems: [string, string] | null;
  medianSolveDays: number | null;
  pendingPreview: string[];
}

export interface RochelleCistesStatsData {
  syncedAt: string;
  pseudo: string;
  topFans: [string, number][];
  topPremsHunters: [string, number][];
  topPendingSeekers: [string, number][];
  cistes: Record<string, RochellePerCisteStats>;
}


