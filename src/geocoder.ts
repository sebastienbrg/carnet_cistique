import type { CommunesDb, DeptPulseEntry, FoundCiste, TrackedZone } from './types';

export function normalizeName(raw: string): string {
  let s = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  s = s.replace(/œ/g, 'oe').replace(/æ/g, 'ae');
  s = s.replace(/\bst[\s.\-]+/g, 'saint ');
  s = s.replace(/\bste[\s.\-]+/g, 'sainte ');
  s = s.replace(/[^a-z0-9]+/g, ' ').trim();
  return s;
}

const SPECIAL_PLACE_ALIASES: Record<string, [number, number, string]> = {
  idr: [46.201, -1.415, 'Île de Ré'],
  'ile de re': [46.201, -1.415, 'Île de Ré'],
  suisse: [46.2044, 6.1432, 'Suisse'],
  geneve: [46.2044, 6.1432, 'Genève (Suisse)'],
  espagne: [43.28, -1.68, 'Espagne'],
  italie: [45.07, 7.1, 'Italie'],
  corse: [42.15, 9.08, 'Corse'],
  'les marches': [45.499, 6.001, 'Les Marches (Porte-de-Savoie)'],
  'saint albans leysse': [45.58, 5.958, 'Saint-Alban-Leysse'],
  'allieres': [45.0867, 5.6819, 'Varces-Allières-et-Risset'],
  'allieres et risset': [45.0867, 5.6819, 'Varces-Allières-et-Risset'],
  'chamechaude': [45.288, 5.789, 'Chamechaude (Chartreuse)'],
  'col du granier': [45.465, 5.925, 'Col du Granier (Chartreuse)'],
  'desert d entremont': [45.453, 5.881, "Désert d'Entremont"],
  'berland': [45.378, 5.774, 'Saint-Christophe-sur-Guiers (Berland)'],
  'curt': [45.342, 5.814, 'Chartreuse'],
};

/**
 * Deterministic tiny golden-angle spiral offset so multiple cistes in the exact same
 * commune centroid fan out cleanly (~150–600m) instead of stacking on a single pixel.
 */
function applyMicroSpiral(lat: number, lon: number, seedIdx: number): [number, number] {
  if (seedIdx <= 0) return [lat, lon];
  const angle = seedIdx * 2.39996323; // golden angle in radians
  const r = 0.0014 * Math.sqrt(seedIdx); // ~150m * sqrt(k), capped reasonably
  const cappedR = Math.min(r, 0.018);
  return [lat + cappedR * Math.sin(angle) * 0.72, lon + cappedR * Math.cos(angle)];
}

export interface GeocodedFoundCiste {
  ciste: FoundCiste;
  lat: number;
  lon: number;
  placeLabel: string;
  precision: 'commune' | 'zone' | 'dept';
}

export function geocodeFoundCistes(
  foundCistes: FoundCiste[],
  communesDb: CommunesDb,
  zonesByCustomId: Map<string, TrackedZone>,
  departments: Record<string, DeptPulseEntry>
): GeocodedFoundCiste[] {
  const results: GeocodedFoundCiste[] = [];
  const clusterCounts = new Map<string, number>();

  for (const fc of foundCistes) {
    const deptNorm = fc.dept ? fc.dept.padStart(2, '0') : '';
    const commNorm = fc.commune ? normalizeName(fc.commune) : '';

    let baseLat: number | null = null;
    let baseLon: number | null = null;
    let label = fc.commune || '';
    let precision: 'commune' | 'zone' | 'dept' = 'commune';

    // 1. Check special aliases first
    if (commNorm && SPECIAL_PLACE_ALIASES[commNorm]) {
      const hit = SPECIAL_PLACE_ALIASES[commNorm];
      baseLat = hit[0];
      baseLon = hit[1];
      label = hit[2];
    }

    // 2. Exact match in department's official communes
    const deptMap = communesDb[deptNorm] || communesDb[fc.dept];
    if (baseLat === null && commNorm && deptMap) {
      const exact = deptMap[commNorm];
      if (exact) {
        baseLat = exact[0];
        baseLon = exact[1];
        label = exact[2];
      } else if (commNorm.length >= 4) {
        // Substring / token match inside the department
        for (const key of Object.keys(deptMap)) {
          if (key.includes(commNorm) || commNorm.includes(key)) {
            const sub = deptMap[key];
            baseLat = sub[0];
            baseLon = sub[1];
            label = sub[2];
            break;
          }
        }
      }
    }

    // 3. Fallback to n°carto zone centroid
    if (baseLat === null && fc.nCarto !== null && fc.nCarto !== '') {
      const z = zonesByCustomId.get(String(fc.nCarto));
      if (z) {
        baseLat = z.lat;
        baseLon = z.lon;
        label = fc.commune ? `${fc.commune} (${z.label})` : z.label;
        precision = 'zone';
      }
    }

    // 4. Fallback to department centroid (note: '20' in Excel often means Corse -> 2A)
    if (baseLat === null && deptNorm) {
      const dEntry =
        departments[deptNorm] ||
        (deptNorm === '20' ? departments['2A'] : undefined);
      if (dEntry) {
        baseLat = dEntry.lat;
        baseLon = dEntry.lon;
        label = fc.commune ? `${fc.commune} (${dEntry.name})` : dEntry.name;
        precision = 'dept';
      }
    }

    if (baseLat !== null && baseLon !== null) {
      const clusterKey = `${baseLat.toFixed(3)},${baseLon.toFixed(3)}`;
      const idx = clusterCounts.get(clusterKey) || 0;
      clusterCounts.set(clusterKey, idx + 1);
      const [lat, lon] = applyMicroSpiral(baseLat, baseLon, idx);
      results.push({
        ciste: fc,
        lat,
        lon,
        placeLabel: label,
        precision,
      });
    }
  }

  return results;
}
