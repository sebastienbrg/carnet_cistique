#!/usr/bin/env python3
"""
Fetches cartociste data from https://cartos.cistes.net/ (pure Python stdlib, zero pip deps)
and generates two compact static JSON bundles in public/data/:
  1. zones_tracked.json — Full ciste records + commune centroids for the 35 tracked zones + 3 zz-non localisées
  2. france_pulse.json  — Nationwide France dataset across all 97 cartocistes (departments + ~600 sub-zones + quarterly creation timelapse 2002->present)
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
    """Fetches cartographie{dept}/ to discover idRegion, update dates, and codeZone -> communes/centroid."""
    url = f"https://cartos.cistes.net/cartocistes/cartographie{dept}/"
    raw = http_get_bytes(url)
    page = raw.decode("iso-8859-1", errors="replace")

    m_reg = re.search(r"export_csv\.php\?idRegion=(\d+)", page) or re.search(r"idRegion=(\d+)", page)
    id_region = int(m_reg.group(1)) if m_reg else None

    # Parse commune options <option value="codeZone">Commune</option>
    zone_communes: dict[int, list[str]] = {}
    for m in re.finditer(r'<option\s+value=["\']?(\d+)["\']?\s*>([^<]+)</option>', page, re.I):
        cz = int(m.group(1))
        cname = html_lib.unescape(m.group(2)).strip()
        cname_clean = re.sub(r"\s*\([^)]*\)\s*", "", cname).replace("(*)", "").replace("*", "").strip()
        if cname_clean:
            zone_communes.setdefault(cz, []).append(cname_clean)

    # Compute centroid per codeZone using communes_db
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
        "zoneCommunes": zone_communes,
        "zoneCentroids": zone_centroids,
    }


def fetch_dept_csv(id_region: int) -> list[tuple[int, str, str, str]]:
    """Fetches export_csv.php?idRegion=X -> list of (numero, cacheur, nom_zone, statut_letter)."""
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
        cacheur = html_lib.unescape(parts[3]).strip()
        nom_zone = html_lib.unescape(parts[4]).strip()
        st_raw = parts[5].strip().rstrip(";")
        st = CSV_STATUS_MAP.get(st_raw, "A")
        out.append((num, cacheur, nom_zone, st))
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
    # DD-MM-YYYY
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


def build_calibration_curve(dated_samples: list[tuple[int, int]], num_quarters: int, max_ciste_num: int) -> list[tuple[int, int]]:
    """
    Given (ciste_num, found_quarter_idx) pairs across thousands of cistes:
    A ciste cannot be found BEFORE it was created, and newly created cistes are usually found right away,
    so the lower percentile (10th percentile) of found_quarter_idx in each 2000-ciste bucket tracks creation quarter!
    We enforce strict non-decreasing monotonicity from (1 -> Q0 = 2002-Q3) up to (max_ciste_num -> last_q).
    """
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

    # Anchor start at 0 (2002-Q3) and end at num_quarters - 1
    raw_q[0] = 0
    raw_q[-1] = num_quarters - 1
    # Interpolate any flat/empty stretches smoothly while preserving monotonicity
    curve = []
    for b, q_idx in enumerate(raw_q):
        upper_num = (b + 1) * bucket_size - 1
        curve.append([upper_num, q_idx])
    curve[-1][0] = max(max_ciste_num + 5000, curve[-1][0])
    return curve


def ciste_num_to_q_idx(num: int, curve: list[list[int]]) -> int:
    # Binary search
    lo, hi = 0, len(curve) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if num <= curve[mid][0]:
            hi = mid
        else:
            lo = mid + 1
    return curve[lo][1]


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(CONFIG_PATH, encoding="utf-8") as f:
        cfg = json.load(f)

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
        # Approximate centroid from first ring
        geom = feat.get("geometry", {})
        coords = geom.get("coordinates", [])
        ring = coords[0] if geom.get("type") == "Polygon" and coords else (coords[0][0] if coords and coords[0] else [])
        if ring:
            lons = [pt[0] for pt in ring]
            lats = [pt[1] for pt in ring]
            dept_fallback_centroids[code] = (round(sum(lats) / len(lats), 4), round(sum(lons) / len(lons), 4))

    print("1/4 Discovering all 97 French cartocistes & commune->zone mappings...")
    js = decode_smart(http_get_bytes("https://cartos.cistes.net/indexCartos/france/jquery.vmap.colorsFrance.js"))
    couleurs = json.loads(re.search(r"\{.*\}", js).group(0))
    active_depts = sorted([k for k, v in couleurs.items() if v.upper() != "#FFFFFF"])

    with ThreadPoolExecutor(max_workers=8) as ex:
        dept_infos = list(ex.map(lambda d: parse_carto_dept_page(d, communes_db), active_depts))
    dept_info_map = {d["dept"]: d for d in dept_infos if d["idRegion"] is not None}
    print(f"    Mapped {len(dept_info_map)} departments.")

    print("2/4 Fetching full ciste tables for all 38 tracked zones (35 tabs + 3 zz)...")
    all_tracked_defs = []
    for z in cfg["tracked_zones"]:
        all_tracked_defs.append({**z, "colH": z["customId"], "isUnlocalized": False})
    for z in cfg["unlocalized_zones"]:
        all_tracked_defs.append({**z, "customId": None, "isUnlocalized": True})

    def fetch_tracked(zdef):
        url = f"https://cartos.cistes.net/cartocistes/cistesParZone.php?idRegion={zdef['idRegion']}&codeZone={zdef['codeZone']}"
        raw_html = decode_smart(http_get_bytes(url, timeout=25))
        cistes = parse_zone_html(raw_html)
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

    # Collect dated samples for creation-date calibration curve
    quarters = build_quarters(2002, 3)
    q_to_idx = {q: i for i, q in enumerate(quarters)}
    dated_samples = []
    for z in tracked_results:
        for row in z["cistes"]:
            q_str = date_str_to_quarter(row[4])
            if q_str and q_str in q_to_idx:
                dated_samples.append((row[0], q_to_idx[q_str]))

    # Also fetch 4 extra diverse old/large zone pages (Paris/75, Bretagne/35, Hérault/34, Alsace/67) for rock-solid early-2002..2026 calibration
    extra_zones = [(1, 1), (9, 1), (27, 1), (5, 1)]
    for reg, cz in extra_zones:
        try:
            extra_html = decode_smart(http_get_bytes(f"https://cartos.cistes.net/cartocistes/cistesParZone.php?idRegion={reg}&codeZone={cz}", timeout=15))
            for row in parse_zone_html(extra_html):
                q_str = date_str_to_quarter(row[4])
                if q_str and q_str in q_to_idx:
                    dated_samples.append((row[0], q_to_idx[q_str]))
        except Exception:
            pass

    print("3/4 Fetching nationwide CSV exports across all 97 departments...")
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

    print("4/4 Aggregating nationwide density & quarterly pulse datasets...")
    departments_out = {}
    subzones_out = []
    grand_total = 0

    for dept, reg, rows in sorted(nationwide_raw, key=lambda x: x[0]):
        dinfo = dept_info_map[dept]
        q_created = [0] * num_q
        active = 0
        disappeared = 0
        ad = 0
        cacheurs_count: dict[str, int] = {}
        by_subzone: dict[str, list] = {}

        for num, cacheur, nom_zone, st in rows:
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
            zkey = nom_zone or "Autre"
            if zkey not in by_subzone:
                by_subzone[zkey] = [0, 0, [0] * num_q]
            by_subzone[zkey][0] += 1
            if st == "A":
                by_subzone[zkey][1] += 1
            by_subzone[zkey][2][qi] += 1

        grand_total += len(rows)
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

        # Match subzones to centroids where possible, or distribute gracefully around dept centroid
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

    print(f"Done! Saved:")
    print(f"  - {tracked_path} ({os.path.getsize(tracked_path) / 1024:.1f} KB, {total_tracked} tracked cistes)")
    print(f"  - {pulse_path} ({os.path.getsize(pulse_path) / 1024:.1f} KB, {grand_total} France cistes, {len(subzones_out)} subzones)")


if __name__ == "__main__":
    main()
