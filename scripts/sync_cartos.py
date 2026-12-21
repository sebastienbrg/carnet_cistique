#!/usr/bin/env python3
"""
Fetches cartociste data from https://cartos.cistes.net/ (pure Python stdlib, zero pip deps)
and generates static JSON bundles in public/data/:
  1. zones_tracked.json   — Full ciste records + commune centroids for the 35 tracked zones + 3 zz-non localisées
  2. france_pulse.json    — Nationwide France dataset across all 97 cartocistes (departments + sub-zones + quarterly creation timelapse)
  3. cacheur_profile.json — Complete nationwide portfolio, rankings, series, visit recency & coordinates for cistes hidden by `cacheur_pseudo` (rochelle)
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import html as html_lib
import json
import os
import re
import unicodedata
import urllib.request

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "zones_config.json")
OUT_DIR = os.path.join(ROOT_DIR, "public", "data")

CSV_STATUS_MAP = {
    "1": "A",
    "0": "D",
    "2": "AD",
    "3": "S",
}


def normalize_name(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.replace("œ", "oe").replace("æ", "ae")
    s = re.sub(r"\bst[\s.\-]+", "saint ", s)
    s = re.sub(r"\bste[\s.\-]+", "sainte ", s)
    s = re.sub(r"\([^)]*\)", " ", s)
    s = s.replace("*", " ")
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s


def http_get_bytes(url: str, timeout: int = 18) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "CistikSync/1.0 (+https://cartos.cistes.net)"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def decode_smart(raw: bytes) -> str:
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("iso-8859-1", errors="replace")


def clean_cell(raw_td: str) -> str:
    txt = re.sub(r"<[^>]+>", "", raw_td)
    txt = html_lib.unescape(txt).replace("\xa0", " ")
    return re.sub(r"\s+", " ", txt).strip()


def parse_zone_html(raw_html: str) -> list[list]:
    """Parses cistesParZone.php HTML into [[numero, nom, localisation, cacheur, trouvee_le, statut], ...] sorted ascending."""
    trs = re.findall(r"<tr\s+bgcolor=#[0-9A-Fa-f]+>(.*?)(?=<tr|</table|$)", raw_html, re.S | re.I)
    rows_by_num = {}
    for tr in trs:
        tds = re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S | re.I)
        if len(tds) < 6:
            continue
        num_str = clean_cell(tds[0])
        if not num_str.isdigit():
            continue
        num = int(num_str)
        nom = clean_cell(tds[1])
        loc = clean_cell(tds[2])
        cacheur = clean_cell(tds[3])
        trouvee = clean_cell(tds[4])
        if not trouvee or set(trouvee) <= {"-"}:
            trouvee = "----------"
        statut = clean_cell(tds[5]) or "A"
        rows_by_num[num] = [num, nom, loc, cacheur, trouvee, statut]
    return [rows_by_num[k] for k in sorted(rows_by_num)]


def parse_carto_dept_page(dept: str, communes_db: dict) -> dict:
    """Fetches cartographie{dept}/ to discover idRegion, all codeZones, and codeZone -> communes/centroid."""
    url = f"https://cartos.cistes.net/cartocistes/cartographie{dept}/"
    raw = http_get_bytes(url)
    page = raw.decode("iso-8859-1", errors="replace")

    m_reg = re.search(r"export_csv\.php\?idRegion=(\d+)", page) or re.search(r"idRegion=(\d+)", page)
    id_region = int(m_reg.group(1)) if m_reg else None

    all_code_zones = sorted(
        set(int(c) for c in re.findall(r"cistesParZone\.php\?idRegion=\d+&codeZone=(\d+)", page))
    )

    zone_communes: dict[int, list[str]] = {}
    for m in re.finditer(r'<option\s+value=["\']?(\d+)["\']?\s*>([^<]+)</option>', page, re.I):
        cz = int(m.group(1))
        cname = html_lib.unescape(m.group(2)).strip()
        cname_clean = re.sub(r"\s*\([^)]*\)\s*", "", cname).replace("(*)", "").replace("*", "").strip()
        if cname_clean:
            zone_communes.setdefault(cz, []).append(cname_clean)
            if cz not in all_code_zones:
                all_code_zones.append(cz)

    dept_communes = communes_db.get(dept, {})
    zone_centroids: dict[int, tuple[float, float]] = {}
    for cz, clist in zone_communes.items():
        lats, lons = [], []
        for cname in clist:
            norm = normalize_name(cname)
            hit = dept_communes.get(norm)
            if hit:
                lats.append(hit[0])
                lons.append(hit[1])
        if lats:
            zone_centroids[cz] = (round(sum(lats) / len(lats), 4), round(sum(lons) / len(lons), 4))

    return {
        "dept": dept,
        "idRegion": id_region,
        "allCodeZones": sorted(set(all_code_zones)),
        "zoneCommunes": zone_communes,
        "zoneCentroids": zone_centroids,
    }


def fetch_dept_csv(id_region: int) -> list[tuple[int, str, str, str, str, str]]:
    """Fetches export_csv.php?idRegion=X -> list of (numero, nom, loc, cacheur, nom_zone, statut_letter)."""
    url = f"https://cartos.cistes.net/cartocistes/export_csv.php?idRegion={id_region}"
    txt = decode_smart(http_get_bytes(url, timeout=25))
    out = []
    for line in txt.splitlines()[1:]:
        parts = line.split("|")
        if len(parts) < 6:
            continue
        num_s = parts[0].strip()
        if not num_s.isdigit():
            continue
        num = int(num_s)
        nom = html_lib.unescape(parts[1]).strip()
        loc = html_lib.unescape(parts[2]).strip()
        cacheur = html_lib.unescape(parts[3]).strip()
        nom_zone = html_lib.unescape(parts[4]).strip()
        st_raw = parts[5].strip().rstrip(";")
        st = CSV_STATUS_MAP.get(st_raw, "A")
        out.append((num, nom, loc, cacheur, nom_zone, st))
    return out


def build_quarters(start_year: int = 2002, start_q: int = 3) -> list[str]:
    now = datetime.now(timezone.utc)
    end_year = now.year
    end_q = (now.month - 1) // 3 + 1
    qs = []
    y, q = start_year, start_q
    while (y, q) <= (end_year, end_q):
        qs.append(f"{y}-Q{q}")
        q += 1
        if q > 4:
            q = 1
            y += 1
    return qs


def date_str_to_quarter(d_str: str) -> str | None:
    m = re.match(r"^(\d{2})-(\d{2})-(\d{4})$", d_str)
    if not m:
        return None
    day, month, year = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if year < 2002 or year > 2035 or month < 1 or month > 12:
        return None
    q = (month - 1) // 3 + 1
    if year == 2002 and q < 3:
        q = 3
    return f"{year}-Q{q}"


def build_calibration_curve(dated_samples: list[tuple[int, int]], num_quarters: int, max_ciste_num: int) -> list[list[int]]:
    bucket_size = 2000
    buckets: dict[int, list[int]] = {}
    for num, q_idx in dated_samples:
        b = num // bucket_size
        buckets.setdefault(b, []).append(q_idx)

    max_b = max(max_ciste_num // bucket_size, 1)
    raw_q = []
    last_val = 0
    for b in range(max_b + 1):
        vals = sorted(buckets.get(b, []))
        if vals:
            idx = max(0, int(len(vals) * 0.08))
            est = vals[idx]
            last_val = max(last_val, est)
        raw_q.append(min(last_val, num_quarters - 1))

    raw_q[0] = 0
    raw_q[-1] = num_quarters - 1
    curve = []
    for b, q_idx in enumerate(raw_q):
        upper_num = (b + 1) * bucket_size - 1
        curve.append([upper_num, q_idx])
    curve[-1][0] = max(max_ciste_num + 5000, curve[-1][0])
    return curve


def ciste_num_to_q_idx(num: int, curve: list[list[int]]) -> int:
    lo, hi = 0, len(curve) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if num <= curve[mid][0]:
            hi = mid
        else:
            lo = mid + 1
    return curve[lo][1]


def geocode_hint(dept: str, loc_hint: str, cz_centroid: tuple[float, float], communes_db: dict) -> tuple[float, float]:
    norm = normalize_name(loc_hint)
    if "ile de re" in norm or norm == "idr":
        return (46.201, -1.415)
    dmap = communes_db.get(dept, {})
    if norm in dmap:
        return (dmap[norm][0], dmap[norm][1])
    # Check if a commune name >= 5 chars appears inside the localisation hint
    best_hit = None
    best_len = 0
    for cname, coords in dmap.items():
        if len(cname) >= 5 and len(cname) > best_len and f" {cname} " in f" {norm} ":
            best_hit = (coords[0], coords[1])
            best_len = len(cname)
    if best_hit:
        return best_hit
    return cz_centroid


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(CONFIG_PATH, encoding="utf-8") as f:
        cfg = json.load(f)

    target_pseudo = str(cfg.get("cacheur_pseudo", "rochelle")).strip()
    target_pseudo_low = target_pseudo.lower()

    communes_path = os.path.join(OUT_DIR, "communes.json")
    with open(communes_path, encoding="utf-8") as f:
        communes_db = json.load(f)

    dept_geo_path = os.path.join(OUT_DIR, "departements.geojson")
    with open(dept_geo_path, encoding="utf-8") as f:
        dept_geo = json.load(f)
    dept_names = {}
    dept_fallback_centroids = {}
    for feat in dept_geo.get("features", []):
        props = feat.get("properties", {})
        code = str(props.get("code", ""))
        dept_names[code] = props.get("nom", code)
        geom = feat.get("geometry", {})
        coords = geom.get("coordinates", [])
        ring = coords[0] if geom.get("type") == "Polygon" and coords else (coords[0][0] if coords and coords[0] else [])
        if ring:
            lons = [pt[0] for pt in ring]
            lats = [pt[1] for pt in ring]
            dept_fallback_centroids[code] = (round(sum(lats) / len(lats), 4), round(sum(lons) / len(lons), 4))

    print("1/5 Discovering all 97 French cartocistes & commune->zone mappings...")
    js = decode_smart(http_get_bytes("https://cartos.cistes.net/indexCartos/france/jquery.vmap.colorsFrance.js"))
    couleurs = json.loads(re.search(r"\{.*\}", js).group(0))
    active_depts = sorted([k for k, v in couleurs.items() if v.upper() != "#FFFFFF"])

    with ThreadPoolExecutor(max_workers=8) as ex:
        dept_infos = list(ex.map(lambda d: parse_carto_dept_page(d, communes_db), active_depts))
    dept_info_map = {d["dept"]: d for d in dept_infos if d["idRegion"] is not None}
    print(f"    Mapped {len(dept_info_map)} departments.")

    print("2/5 Fetching full ciste tables for all 38 tracked zones (35 tabs + 3 zz)...")
    all_tracked_defs = []
    for z in cfg["tracked_zones"]:
        all_tracked_defs.append({**z, "colH": z["customId"], "isUnlocalized": False})
    for z in cfg["unlocalized_zones"]:
        all_tracked_defs.append({**z, "customId": None, "isUnlocalized": True})

    # Cache fetched (idRegion, codeZone) -> parsed cistes so we don't fetch twice for cacheur_profile!
    zone_html_cache: dict[tuple[int, int], list[list]] = {}

    def fetch_zone_cached(id_reg: int, cz: int) -> list[list]:
        url = f"https://cartos.cistes.net/cartocistes/cistesParZone.php?idRegion={id_reg}&codeZone={cz}"
        raw_html = decode_smart(http_get_bytes(url, timeout=25))
        return parse_zone_html(raw_html)

    def fetch_tracked(zdef):
        key = (zdef["idRegion"], zdef["codeZone"])
        cistes = fetch_zone_cached(key[0], key[1])
        zone_html_cache[key] = cistes
        dinfo = dept_info_map.get(zdef["dept"], {})
        cz = zdef["codeZone"]
        centroid = dinfo.get("zoneCentroids", {}).get(cz) or dept_fallback_centroids.get(zdef["dept"], (45.2, 5.7))
        communes_list = sorted(set(dinfo.get("zoneCommunes", {}).get(cz, [])))
        return {
            "customId": zdef["customId"],
            "colH": zdef["colH"],
            "isUnlocalized": zdef["isUnlocalized"],
            "sheetName": zdef["sheetName"],
            "label": zdef["label"],
            "dept": zdef["dept"],
            "deptName": dept_names.get(zdef["dept"], zdef["dept"]),
            "idRegion": zdef["idRegion"],
            "codeZone": cz,
            "lat": centroid[0],
            "lon": centroid[1],
            "communes": communes_list,
            "cistes": cistes,
        }

    with ThreadPoolExecutor(max_workers=8) as ex:
        tracked_results = list(ex.map(fetch_tracked, all_tracked_defs))

    total_tracked = sum(len(z["cistes"]) for z in tracked_results)
    print(f"    Fetched {total_tracked} cistes across {len(tracked_results)} tracked zones.")

    quarters = build_quarters(2002, 3)
    q_to_idx = {q: i for i, q in enumerate(quarters)}
    dated_samples = []
    for z in tracked_results:
        for row in z["cistes"]:
            q_str = date_str_to_quarter(row[4])
            if q_str and q_str in q_to_idx:
                dated_samples.append((row[0], q_to_idx[q_str]))

    extra_zones = [(1, 1), (9, 1), (27, 1), (5, 1)]
    for reg, cz in extra_zones:
        try:
            for row in fetch_zone_cached(reg, cz):
                q_str = date_str_to_quarter(row[4])
                if q_str and q_str in q_to_idx:
                    dated_samples.append((row[0], q_to_idx[q_str]))
        except Exception:
            pass

    print("3/5 Fetching nationwide CSV exports across all 97 departments...")
    def fetch_nationwide_dept(dinfo):
        dept = dinfo["dept"]
        reg = dinfo["idRegion"]
        rows = fetch_dept_csv(reg)
        return (dept, reg, rows)

    with ThreadPoolExecutor(max_workers=8) as ex:
        nationwide_raw = list(ex.map(fetch_nationwide_dept, dept_info_map.values()))

    max_ciste_num = 190000
    for _, _, rows in nationwide_raw:
        if rows:
            m = max(r[0] for r in rows)
            if m > max_ciste_num:
                max_ciste_num = m

    calibration = build_calibration_curve(dated_samples, len(quarters), max_ciste_num)
    num_q = len(quarters)

    print("4/5 Aggregating nationwide density, rankings & quarterly pulse datasets...")
    departments_out = {}
    subzones_out = []
    grand_total = 0
    grand_active = 0
    national_cacheurs: dict[str, int] = {}
    dept_cacheur_maps: dict[str, dict[str, int]] = {}
    cacheur_hidden_by_num: dict[int, dict] = {}
    depts_with_target_cacheur: set[str] = set()

    for dept, reg, rows in sorted(nationwide_raw, key=lambda x: x[0]):
        dinfo = dept_info_map[dept]
        q_created = [0] * num_q
        active = 0
        disappeared = 0
        ad = 0
        cacheurs_count: dict[str, int] = {}
        cacheurs_low_count: dict[str, int] = {}
        by_subzone: dict[str, list] = {}

        for num, nom, loc, cacheur, nom_zone, st in rows:
            qi = ciste_num_to_q_idx(num, calibration)
            q_created[qi] += 1
            if st == "A":
                active += 1
            elif st == "D":
                disappeared += 1
            else:
                ad += 1
            if cacheur:
                cacheurs_count[cacheur] = cacheurs_count.get(cacheur, 0) + 1
                clow = cacheur.lower()
                cacheurs_low_count[clow] = cacheurs_low_count.get(clow, 0) + 1
                national_cacheurs[clow] = national_cacheurs.get(clow, 0) + 1

                if clow == target_pseudo_low:
                    depts_with_target_cacheur.add(dept)
                    cacheur_hidden_by_num[num] = {
                        "numero": num,
                        "nom": nom,
                        "localisation": loc,
                        "zoneName": nom_zone,
                        "dept": dept,
                        "deptName": dept_names.get(dept, f"Département {dept}"),
                        "idRegion": reg,
                        "codeZone": None,
                        "statut": st,
                        "trouveeLe": "----------",
                    }

            zkey = nom_zone or "Autre"
            if zkey not in by_subzone:
                by_subzone[zkey] = [0, 0, [0] * num_q]
            by_subzone[zkey][0] += 1
            if st == "A":
                by_subzone[zkey][1] += 1
            by_subzone[zkey][2][qi] += 1

        grand_total += len(rows)
        grand_active += active
        dept_cacheur_maps[dept] = cacheurs_low_count
        top_cacheurs = sorted(cacheurs_count.items(), key=lambda x: -x[1])[:5]
        d_centroid = dept_fallback_centroids.get(dept, (46.5, 2.5))

        departments_out[dept] = {
            "dept": dept,
            "name": dept_names.get(dept, f"Département {dept}"),
            "idRegion": reg,
            "lat": d_centroid[0],
            "lon": d_centroid[1],
            "total": len(rows),
            "active": active,
            "disappeared": disappeared,
            "ad": ad,
            "topCacheurs": top_cacheurs,
            "qCreated": q_created,
        }

        z_centroids = list(dinfo.get("zoneCentroids", {}).values())
        for idx_sz, (zname, (ztot, zact, zq)) in enumerate(sorted(by_subzone.items())):
            if idx_sz < len(z_centroids):
                zlat, zlon = z_centroids[idx_sz]
            else:
                zlat, zlon = d_centroid
            subzones_out.append({
                "dept": dept,
                "name": zname,
                "lat": zlat,
                "lon": zlon,
                "total": ztot,
                "active": zact,
                "qCreated": zq,
            })

    print(f"5/5 Enriching {len(cacheur_hidden_by_num)} cistes hidden by '{target_pseudo}' across {sorted(depts_with_target_cacheur)}...")
    zones_to_fetch = []
    for dept in sorted(depts_with_target_cacheur):
        dinfo = dept_info_map[dept]
        reg = dinfo["idRegion"]
        for cz in dinfo["allCodeZones"]:
            if (reg, cz) not in zone_html_cache:
                zones_to_fetch.append((reg, cz))

    if zones_to_fetch:
        def fetch_pair(pair):
            return (pair, fetch_zone_cached(pair[0], pair[1]))
        with ThreadPoolExecutor(max_workers=8) as ex:
            for pair, parsed in ex.map(fetch_pair, zones_to_fetch):
                zone_html_cache[pair] = parsed

    # Apply clean HTML fields (UTF-8 accents + trouveeLe + codeZone) to target cacheur's cistes
    for (reg, cz), rows in zone_html_cache.items():
        for num, nom, loc, cacheur, trouvee, st in rows:
            if num in cacheur_hidden_by_num:
                item = cacheur_hidden_by_num[num]
                item["nom"] = nom
                item["localisation"] = loc
                item["trouveeLe"] = trouvee
                item["statut"] = st
                item["codeZone"] = cz

    # Compute coordinates & creation quarter for each hidden ciste
    hidden_list = []
    for num in sorted(cacheur_hidden_by_num):
        it = cacheur_hidden_by_num[num]
        dept = it["dept"]
        dinfo = dept_info_map.get(dept, {})
        cz = it["codeZone"]
        cz_centroid = (
            dinfo.get("zoneCentroids", {}).get(cz)
            if cz is not None
            else None
        ) or dept_fallback_centroids.get(dept, (45.2, 5.7))
        lat, lon = geocode_hint(dept, it["localisation"], cz_centroid, communes_db)

        est_qi = ciste_num_to_q_idx(num, calibration)
        found_q = date_str_to_quarter(it["trouveeLe"])
        if found_q and found_q in q_to_idx:
            est_qi = min(est_qi, q_to_idx[found_q])
        created_q = quarters[est_qi]

        hidden_list.append({
            "numero": num,
            "nom": it["nom"],
            "localisation": it["localisation"],
            "zoneName": it["zoneName"],
            "dept": dept,
            "deptName": it["deptName"],
            "idRegion": it["idRegion"],
            "codeZone": cz,
            "statut": it["statut"],
            "trouveeLe": it["trouveeLe"],
            "createdQuarter": created_q,
            "createdYear": int(created_q[:4]),
            "lat": lat,
            "lon": lon,
        })

    # Compute national & departmental rankings for target_pseudo
    sorted_nat = sorted(national_cacheurs.items(), key=lambda x: -x[1])
    nat_rank = next((i + 1 for i, (k, _) in enumerate(sorted_nat) if k == target_pseudo_low), None)
    total_nat_cacheurs = len(sorted_nat)

    dept_rankings = []
    for dept in sorted(depts_with_target_cacheur):
        dmap = dept_cacheur_maps.get(dept, {})
        s_dept = sorted(dmap.items(), key=lambda x: -x[1])
        drank = next((i + 1 for i, (k, _) in enumerate(s_dept) if k == target_pseudo_low), None)
        dept_rankings.append({
            "dept": dept,
            "deptName": dept_names.get(dept, dept),
            "hiddenCount": dmap.get(target_pseudo_low, 0),
            "rank": drank,
            "totalCacheursInDept": len(s_dept),
        })
    dept_rankings.sort(key=lambda x: -x["hiddenCount"])

    synced_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    tracked_path = os.path.join(OUT_DIR, "zones_tracked.json")
    with open(tracked_path, "w", encoding="utf-8") as f:
        json.dump({
            "syncedAt": synced_at,
            "totalTrackedCistes": total_tracked,
            "calibration": calibration,
            "quarters": quarters,
            "zones": tracked_results,
        }, f, ensure_ascii=False, separators=(",", ":"))

    pulse_path = os.path.join(OUT_DIR, "france_pulse.json")
    with open(pulse_path, "w", encoding="utf-8") as f:
        json.dump({
            "syncedAt": synced_at,
            "totalFranceCistes": grand_total,
            "maxCisteNum": max_ciste_num,
            "quarters": quarters,
            "calibration": calibration,
            "departments": departments_out,
            "subzones": subzones_out,
        }, f, ensure_ascii=False, separators=(",", ":"))

    cacheur_path = os.path.join(OUT_DIR, "cacheur_profile.json")
    with open(cacheur_path, "w", encoding="utf-8") as f:
        json.dump({
            "syncedAt": synced_at,
            "pseudo": target_pseudo,
            "totalHidden": len(hidden_list),
            "nationalRank": nat_rank,
            "totalNationalCacheurs": total_nat_cacheurs,
            "nationalSurvivalPct": round((grand_active / max(1, grand_total)) * 100, 1),
            "deptRankings": dept_rankings,
            "cistes": hidden_list,
        }, f, ensure_ascii=False, separators=(",", ":"))

    print("Done! Saved:")
    print(f"  - {tracked_path} ({os.path.getsize(tracked_path) / 1024:.1f} KB)")
    print(f"  - {pulse_path} ({os.path.getsize(pulse_path) / 1024:.1f} KB)")
    print(f"  - {cacheur_path} ({os.path.getsize(cacheur_path) / 1024:.1f} KB, {len(hidden_list)} cistes by {target_pseudo}, France rank #{nat_rank}/{total_nat_cacheurs})")


if __name__ == "__main__":
    main()
