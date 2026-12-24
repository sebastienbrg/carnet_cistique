import * as XLSX from 'xlsx';
import type {
  DiffReport,
  EnrichedCiste,
  FoundCiste,
  TrackedData,
  UserWorkbookSnapshot,
} from './types';

const SYNCED_ZZ_KEYS = new Set([
  'zz-non localisées 38',
  'zz-non localisées 73',
  'zz-non localisées 74',
]);

/** Convert Excel serial day (1900 date system) -> YYYY-MM-DD */
export function excelSerialToIso(serial: number): string {
  if (!Number.isFinite(serial) || serial < 30000 || serial > 70000) return '';
  // Excel's 1900 leap-year bug offset: epoch 1899-12-30 UTC
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(utcMs);
  if (isNaN(d.getTime())) return '';
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/** Convert YYYY-MM-DD -> Excel serial day (1900 date system) */
export function isoToExcelSerial(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.round(ms / (86400 * 1000)) + 25569;
}

export function formatIsoFr(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso || '—';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function extractVersionNumber(fileName: string): number {
  const m = /v(\d+(?:\.\d+)?)/i.exec(fileName);
  return m ? parseFloat(m[1]) : 27;
}

export function formatNextVersions(versionNum: number): {
  minor: string;
  major: string;
} {
  const safe = Number.isFinite(versionNum) && versionNum > 0 ? versionNum : 27;
  const major = Math.floor(safe);
  const minor = Math.round((safe - major) * 10);
  return {
    minor: `${major}.${minor + 1}`,
    major: `${major + 1}.0`,
  };
}

export function parseUserExcel(
  buffer: ArrayBuffer,
  fileName: string
): UserWorkbookSnapshot {
  const wb = XLSX.read(buffer, {
    type: 'array',
    cellFormula: true,
    cellNF: true,
    cellDates: false,
  });

  if (!wb.SheetNames.includes('Nos cistes trouvées')) {
    throw new Error(
      'Le fichier sélectionné ne contient pas l\'onglet "Nos cistes trouvées".'
    );
  }

  // 1. Parse 'Nos cistes trouvées'
  const wsFound = wb.Sheets['Nos cistes trouvées'];
  const rowsFound = XLSX.utils.sheet_to_json<(string | number | null)[]>(wsFound, {
    header: 1,
    defval: '',
    raw: true,
  });

  const foundCistes: FoundCiste[] = [];
  for (let r = 1; r < rowsFound.length; r++) {
    const row = rowsFound[r];
    if (!row || row.length === 0) continue;
    const numRaw = row[0];
    const numero =
      typeof numRaw === 'number'
        ? Math.round(numRaw)
        : parseInt(String(numRaw).trim(), 10);
    if (!Number.isFinite(numero) || numero <= 0) continue;

    const nom = String(row[1] ?? '').trim();
    const dateRaw = row[2];
    let excelDate: number | null = null;
    let dateIso = '';
    if (typeof dateRaw === 'number' && dateRaw > 30000) {
      excelDate = Math.round(dateRaw);
      dateIso = excelSerialToIso(excelDate);
    } else if (typeof dateRaw === 'string' && dateRaw.trim()) {
      const dm = /^(\d{1,2})[/\-](\d{1,2})[/\-](\d{2,4})$/.exec(dateRaw.trim());
      if (dm) {
        const y = dm[3].length === 2 ? `20${dm[3]}` : dm[3];
        dateIso = `${y}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
        excelDate = isoToExcelSerial(dateIso);
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(dateRaw.trim())) {
        dateIso = dateRaw.trim();
        excelDate = isoToExcelSerial(dateIso);
      }
    }

    // Ignore #N/A Excel error codes (represented as number 42 on 'e' cells in SheetJS raw mode)
    const cellD = wsFound[XLSX.utils.encode_cell({ r, c: 3 })];
    const cartociste =
      cellD && cellD.t === 'e' ? '' : String(row[3] ?? '').trim();

    const statusNote = String(row[4] ?? '').trim();

    const deptRaw = row[6];
    let dept = '';
    if (typeof deptRaw === 'number') {
      dept = String(Math.round(deptRaw)).padStart(2, '0');
    } else if (String(deptRaw ?? '').trim()) {
      const ds = String(deptRaw).trim();
      dept = /^\d+$/.test(ds) ? ds.padStart(2, '0') : ds.toUpperCase();
    }

    const commune = String(row[7] ?? '').trim();
    const commentaire = String(row[8] ?? '').trim();

    const cellJ = wsFound[XLSX.utils.encode_cell({ r, c: 9 })];
    let nCarto: number | string | null = null;
    if (cellJ && cellJ.t !== 'e' && row[9] !== '' && row[9] !== null) {
      nCarto =
        typeof row[9] === 'number' ? Math.round(row[9]) : String(row[9]).trim();
    }

    foundCistes.push({
      numero,
      nom,
      dateIso,
      excelDate,
      cartociste,
      statusNote,
      dept,
      commune,
      commentaire,
      nCarto,
    });
  }

  // 2. Parse baseline 'Toutes les loc' so we can show "What's new since your Excel file!"
  const baselineLocStatus: Record<number, string> = {};
  if (wb.SheetNames.includes('Toutes les loc')) {
    const wsLoc = wb.Sheets['Toutes les loc'];
    const rowsLoc = XLSX.utils.sheet_to_json<(string | number)[]>(wsLoc, {
      header: 1,
      defval: '',
      raw: true,
    });
    for (const row of rowsLoc) {
      const n =
        typeof row[0] === 'number'
          ? Math.round(row[0])
          : parseInt(String(row[0]).trim(), 10);
      if (Number.isFinite(n) && n > 0) {
        baselineLocStatus[n] = String(row[5] ?? 'A').trim() || 'A';
      }
    }
  }

  // 3. Preserve any custom rows in 'zz-non localisées' (e.g. 'zz-non localisées astronomie')
  const customZzRows: (string | number)[][] = [];
  if (wb.SheetNames.includes('zz-non localisées')) {
    const wsZz = wb.Sheets['zz-non localisées'];
    const rowsZz = XLSX.utils.sheet_to_json<(string | number)[]>(wsZz, {
      header: 1,
      defval: '',
      raw: true,
    });
    for (const row of rowsZz) {
      const colH = String(row[7] ?? '').trim();
      if (colH && !SYNCED_ZZ_KEYS.has(colH)) {
        customZzRows.push(row.slice(0, 8));
      }
    }
  }

  return {
    fileName,
    versionNum: extractVersionNumber(fileName),
    importedAt: new Date().toISOString(),
    rawExcelBuffer: buffer,
    foundCistes,
    baselineLocStatus,
    customZzRows,
  };
}

export function buildEnrichedCatalog(
  trackedData: TrackedData,
  snapshot: UserWorkbookSnapshot | null,
  ownPseudo = 'rochelle'
): {
  allCistes: EnrichedCiste[];
  byNumero: Map<number, EnrichedCiste>;
  diff: DiffReport;
} {
  const ownLow = ownPseudo.trim().toLowerCase();
  const foundSet = new Set<number>(
    snapshot ? snapshot.foundCistes.map((f) => f.numero) : []
  );
  const baseline = snapshot ? snapshot.baselineLocStatus : null;
  const hasBaseline = baseline && Object.keys(baseline).length > 0;
  let baselineMaxNumero = 0;
  if (hasBaseline && baseline) {
    for (const k of Object.keys(baseline)) {
      const n = Number(k);
      if (n > baselineMaxNumero) baselineMaxNumero = n;
    }
  }

  const allCistes: EnrichedCiste[] = [];
  const byNumero = new Map<number, EnrichedCiste>();
  const newCistes: EnrichedCiste[] = [];
  const forgottenCistes: EnrichedCiste[] = [];
  const statusChanges: {
    ciste: EnrichedCiste;
    oldStatut: string;
    newStatut: string;
  }[] = [];
  const premsOpportunities: EnrichedCiste[] = [];

  for (const z of trackedData.zones) {
    for (const tuple of z.cistes) {
      const [numero, nom, localisation, cacheur, trouveeLe, statut] = tuple;
      const isOwnHidden =
        Boolean(ownLow) && cacheur.trim().toLowerCase() === ownLow;
      const isFound = foundSet.has(numero);
      const prevStatut = hasBaseline ? baseline[numero] : undefined;
      const isMissingFromBaseline = Boolean(
        hasBaseline && prevStatut === undefined
      );
      const isNewSinceImport =
        isMissingFromBaseline && numero > baselineMaxNumero;
      const isForgottenSinceImport =
        isMissingFromBaseline && numero <= baselineMaxNumero;
      const isNeverFound = !trouveeLe || /^-+$/.test(trouveeLe.trim());
      // One never hunts one's own hidden cistes!
      const isPrems = !isFound && !isOwnHidden && statut === 'A' && isNeverFound;

      const item: EnrichedCiste = {
        numero,
        nom,
        localisation,
        cacheur,
        trouveeLe,
        statut,
        zoneLabel: z.label,
        sheetName: z.sheetName,
        customId: z.customId,
        colH: z.colH,
        dept: z.dept,
        idRegion: z.idRegion,
        codeZone: z.codeZone,
        isFound,
        isOwnHidden,
        isNewSinceImport,
        isForgottenSinceImport,
        isPrems,
        prevStatut,
      };

      allCistes.push(item);
      if (!byNumero.has(numero) || !z.isUnlocalized) {
        byNumero.set(numero, item);
      }

      if (isNewSinceImport) {
        newCistes.push(item);
      } else if (isForgottenSinceImport) {
        forgottenCistes.push(item);
      } else if (prevStatut && prevStatut !== statut) {
        statusChanges.push({
          ciste: item,
          oldStatut: prevStatut,
          newStatut: statut,
        });
      }

      if (isPrems) {
        premsOpportunities.push(item);
      }
    }
  }

  // Count how many #N/A rows in her 'Nos cistes trouvées' now resolve automatically!
  let resolvedNaCount = 0;
  if (snapshot) {
    for (const fc of snapshot.foundCistes) {
      if ((fc.nCarto === null || fc.nCarto === '') && byNumero.has(fc.numero)) {
        resolvedNaCount++;
      }
    }
  }

  newCistes.sort((a, b) => b.numero - a.numero);
  forgottenCistes.sort((a, b) => b.numero - a.numero);
  premsOpportunities.sort((a, b) => b.numero - a.numero);
  statusChanges.sort((a, b) => b.ciste.numero - a.ciste.numero);

  return {
    allCistes,
    byNumero,
    diff: {
      newCistes,
      forgottenCistes,
      baselineMaxNumero,
      statusChanges,
      premsOpportunities,
      resolvedNaCount,
    },
  };
}

function buildFoundWorksheet(
  rows: FoundCiste[],
  locLookup: Map<number, { loc: string; colH: number | string }>,
  vlookupMaxRow: number
): XLSX.WorkSheet {
  const ws: XLSX.WorkSheet = {};
  const headers = [
    'Ciste n°',
    'Nom',
    'date',
    'cartociste',
    '',
    '',
    'Département',
    'commune',
    'commentaire',
    'n°carto',
    '',
    '',
  ];
  for (let c = 0; c < headers.length; c++) {
    if (headers[c] !== '') {
      ws[XLSX.utils.encode_cell({ r: 0, c })] = { t: 's', v: headers[c] };
    }
  }

  for (let i = 0; i < rows.length; i++) {
    const fc = rows[i];
    const r = i + 1; // 0-indexed row
    const excelRow = r + 1; // 1-indexed Excel row

    // Col A: Ciste n°
    ws[XLSX.utils.encode_cell({ r, c: 0 })] = { t: 'n', v: fc.numero };

    // Col B: Nom
    ws[XLSX.utils.encode_cell({ r, c: 1 })] = { t: 's', v: fc.nom };

    // Col C: Date (Excel numeric serial formatted dd/mm/yyyy)
    const serial = fc.excelDate ?? (fc.dateIso ? isoToExcelSerial(fc.dateIso) : null);
    if (serial !== null) {
      ws[XLSX.utils.encode_cell({ r, c: 2 })] = {
        t: 'n',
        v: serial,
        z: 'dd/mm/yyyy',
      };
    }

    const match = locLookup.get(fc.numero);

    // Col D: VLOOKUP localisation into 'Toutes les loc' + cached value
    const fColD = `VLOOKUP(A${excelRow},'Toutes les loc'!$A$1:$C$${vlookupMaxRow},3,FALSE)`;
    const cachedLoc = match ? ` ${match.loc} ` : fc.cartociste;
    ws[XLSX.utils.encode_cell({ r, c: 3 })] = cachedLoc
      ? { t: 's', v: cachedLoc, f: fColD }
      : { t: 'e', v: 42, f: fColD };

    // Col E: statusNote if present
    if (fc.statusNote) {
      ws[XLSX.utils.encode_cell({ r, c: 4 })] = { t: 's', v: fc.statusNote };
    }

    // Col G: Département (numeric if digits, string otherwise)
    if (fc.dept) {
      if (/^\d+$/.test(fc.dept)) {
        ws[XLSX.utils.encode_cell({ r, c: 6 })] = {
          t: 'n',
          v: parseInt(fc.dept, 10),
        };
      } else {
        ws[XLSX.utils.encode_cell({ r, c: 6 })] = { t: 's', v: fc.dept };
      }
    }

    // Col H: commune
    if (fc.commune) {
      ws[XLSX.utils.encode_cell({ r, c: 7 })] = { t: 's', v: fc.commune };
    }

    // Col I: commentaire
    if (fc.commentaire) {
      ws[XLSX.utils.encode_cell({ r, c: 8 })] = { t: 's', v: fc.commentaire };
    }

    // Col J: VLOOKUP n°carto into 'Toutes les loc' + cached value
    const fColJ = `VLOOKUP(A${excelRow},'Toutes les loc'!$A$1:$H$${vlookupMaxRow},8,FALSE)`;
    const resolvedCarto = match ? match.colH : fc.nCarto;
    if (resolvedCarto !== null && resolvedCarto !== '') {
      if (typeof resolvedCarto === 'number') {
        ws[XLSX.utils.encode_cell({ r, c: 9 })] = {
          t: 'n',
          v: resolvedCarto,
          f: fColJ,
        };
      } else {
        ws[XLSX.utils.encode_cell({ r, c: 9 })] = {
          t: 's',
          v: String(resolvedCarto),
          f: fColJ,
        };
      }
    } else {
      ws[XLSX.utils.encode_cell({ r, c: 9 })] = { t: 'e', v: 42, f: fColJ };
    }

    // Col L: Sequential row counter formula matching her workbook (1, L2+1, L3+1...)
    if (i === 0) {
      ws[XLSX.utils.encode_cell({ r, c: 11 })] = { t: 'n', v: 1 };
    } else {
      ws[XLSX.utils.encode_cell({ r, c: 11 })] = {
        t: 'n',
        v: i + 1,
        f: `L${excelRow - 1}+1`,
      };
    }
  }

  ws['!ref'] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: Math.max(0, rows.length), c: 11 },
  });
  ws['!cols'] = [
    { wch: 10 },
    { wch: 42 },
    { wch: 12 },
    { wch: 30 },
    { wch: 16 },
    { wch: 4 },
    { wch: 12 },
    { wch: 24 },
    { wch: 36 },
    { wch: 10 },
    { wch: 4 },
    { wch: 8 },
  ];
  return ws;
}

/**
 * Generates an updated workbook preserving all 40 tabs, formulas, custom IDs,
 * and manual notes from her imported Excel file.
 */
export function generateUpdatedWorkbookBytes(
  snapshot: UserWorkbookSnapshot,
  trackedData: TrackedData,
  incrementType: 'minor' | 'major' = 'minor'
): { bytes: Uint8Array; suggestedFileName: string; nextVersion: string } {
  const wb = XLSX.read(snapshot.rawExcelBuffer, {
    type: 'array',
    cellFormula: true,
    cellNF: true,
    cellDates: false,
  });

  const allLocRows: (string | number)[][] = [];
  const locLookup = new Map<number, { loc: string; colH: number | string }>();

  // 1. Update each of the 35 numbered zone sheets
  for (const z of trackedData.zones) {
    if (z.isUnlocalized) continue;
    const sheetRows: (string | number)[][] = z.cistes.map(
      ([num, nom, loc, cacheur, trouvee, st]) => {
        const row = [
          num,
          ` ${nom} `,
          ` ${loc} `,
          ` ${cacheur} `,
          ` ${trouvee} `,
          ` ${st} `,
          '',
          z.customId as number,
        ];
        allLocRows.push(row);
        locLookup.set(num, { loc, colH: z.customId as number });
        return row;
      }
    );

    const wsZone = XLSX.utils.aoa_to_sheet(sheetRows);
    wsZone['!cols'] = [
      { wch: 10 },
      { wch: 44 },
      { wch: 34 },
      { wch: 18 },
      { wch: 13 },
      { wch: 6 },
      { wch: 3 },
      { wch: 8 },
    ];
    wb.Sheets[z.sheetName] = wsZone;
    if (!wb.SheetNames.includes(z.sheetName)) {
      wb.SheetNames.push(z.sheetName);
    }
  }

  // 2. Update 'zz-non localisées' (3 synced zz lists + her custom rows like 'zz-non localisées astronomie')
  const zzRows: (string | number)[][] = [];
  for (const z of trackedData.zones) {
    if (!z.isUnlocalized) continue;
    // Sort descending inside zz-non localisées like her original tab
    const sortedDesc = [...z.cistes].sort((a, b) => b[0] - a[0]);
    for (const [num, nom, loc, cacheur, trouvee, st] of sortedDesc) {
      const row = [
        num,
        ` ${nom} `,
        ` ${loc} `,
        ` ${cacheur} `,
        ` ${trouvee} `,
        ` ${st} `,
        '',
        String(z.colH),
      ];
      zzRows.push(row);
      if (!locLookup.has(num)) {
        allLocRows.push(row);
        locLookup.set(num, { loc, colH: String(z.colH) });
      }
    }
  }
  for (const customRow of snapshot.customZzRows) {
    zzRows.push(customRow);
    const num = Number(customRow[0]);
    if (Number.isFinite(num) && num > 0 && !locLookup.has(num)) {
      allLocRows.push(customRow);
      locLookup.set(num, {
        loc: String(customRow[2] ?? '').trim(),
        colH: String(customRow[7] ?? ''),
      });
    }
  }
  wb.Sheets['zz-non localisées'] = XLSX.utils.aoa_to_sheet(zzRows);

  // 3. Rebuild 'Toutes les loc' sorted strictly ascending by ciste numero (Column A)
  // Deduplicate by ciste numero (preferring localized zone over zz-non localisées)
  const dedupLoc = new Map<number, (string | number)[]>();
  for (const row of allLocRows) {
    const num = Number(row[0]);
    if (!dedupLoc.has(num)) {
      dedupLoc.set(num, row);
    }
  }
  const sortedLocRows = Array.from(dedupLoc.values()).sort(
    (a, b) => Number(a[0]) - Number(b[0])
  );
  const wsToutesLoc = XLSX.utils.aoa_to_sheet(sortedLocRows);
  wsToutesLoc['!cols'] = [
    { wch: 10 },
    { wch: 44 },
    { wch: 34 },
    { wch: 18 },
    { wch: 13 },
    { wch: 6 },
    { wch: 3 },
    { wch: 10 },
  ];
  wb.Sheets['Toutes les loc'] = wsToutesLoc;

  // Give generous headroom (+6000 rows) in VLOOKUP range so manual additions in Excel keep working
  const vlookupMaxRow = Math.max(20000, sortedLocRows.length + 6000);

  // 4. Rebuild 'Nos cistes trouvées' (chronological / user order)
  wb.Sheets['Nos cistes trouvées'] = buildFoundWorksheet(
    snapshot.foundCistes,
    locLookup,
    vlookupMaxRow
  );

  // 5. Rebuild 'pour imprimer' (sorted by n°carto -> commune -> ciste n°, blank communes at end)
  const sortedForPrint = [...snapshot.foundCistes].sort((a, b) => {
    const ca = locLookup.get(a.numero)?.colH ?? a.nCarto ?? 9999;
    const cb = locLookup.get(b.numero)?.colH ?? b.nCarto ?? 9999;
    const na = typeof ca === 'number' ? ca : parseInt(String(ca), 10) || 9998;
    const nb = typeof cb === 'number' ? cb : parseInt(String(cb), 10) || 9998;
    if (na !== nb) return na - nb;
    const hasCommA = a.commune.trim() ? 0 : 1;
    const hasCommB = b.commune.trim() ? 0 : 1;
    if (hasCommA !== hasCommB) return hasCommA - hasCommB;
    const cmpComm = a.commune.localeCompare(b.commune, 'fr', {
      sensitivity: 'base',
    });
    if (cmpComm !== 0) return cmpComm;
    return a.numero - b.numero;
  });
  wb.Sheets['pour imprimer'] = buildFoundWorksheet(
    sortedForPrint,
    locLookup,
    vlookupMaxRow
  );

  // 6. Append version entry to "mode d'emploi"
  const nextVersion = formatNextVersions(snapshot.versionNum)[incrementType];
  if (wb.SheetNames.includes("mode d'emploi")) {
    const wsMode = wb.Sheets["mode d'emploi"];
    const range = wsMode['!ref']
      ? XLSX.utils.decode_range(wsMode['!ref'])
      : { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } };
    const appendRow = range.e.r + 2;
    const todayIso = new Date().toISOString().slice(0, 10);
    const todaySerial = isoToExcelSerial(todayIso) ?? todayIso;
    wsMode[XLSX.utils.encode_cell({ r: appendRow, c: 0 })] = {
      t: 's',
      v: `v${nextVersion}`,
    };
    if (typeof todaySerial === 'number') {
      wsMode[XLSX.utils.encode_cell({ r: appendRow, c: 2 })] = {
        t: 'n',
        v: todaySerial,
        z: 'dd/mm/yyyy',
      };
    }
    wsMode[XLSX.utils.encode_cell({ r: appendRow, c: 4 })] = {
      t: 's',
      v: `Mise à jour auto des 35 onglets cartocistes + Toutes les loc (${sortedLocRows.length} cistes) et ${snapshot.foundCistes.length} cistes trouvées`,
    };
    wsMode['!ref'] = XLSX.utils.encode_range({
      s: range.s,
      e: { r: appendRow, c: Math.max(range.e.c, 5) },
    });
  }

  const outArray = XLSX.write(wb, {
    type: 'array',
    bookType: 'xlsx',
    compression: true,
  }) as ArrayBuffer;

  const baseName = snapshot.fileName
    .replace(/\.(xls|xlsx)$/i, '')
    .replace(/v\d+(?:\.\d+)?/i, `v${nextVersion}`);
  const suggestedFileName = /v\d+(?:\.\d+)?/i.test(baseName)
    ? `${baseName}.xlsx`
    : `${baseName} v${nextVersion}.xlsx`;

  return {
    bytes: new Uint8Array(outArray),
    suggestedFileName,
    nextVersion,
  };
}
