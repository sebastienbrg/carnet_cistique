#!/usr/bin/env python3
"""
Builds static geographic reference files in public/data/:
- departements.geojson (simplified French department polygons)
- communes.json (compact offline lookup: { dept_code: { normalized_name: [lat, lon, display_name] } })
"""
import json
import os
import re
import unicodedata
import urllib.request

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "data")


def normalize_name(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.replace("œ", "oe").replace("æ", "ae")
    s = re.sub(r"\bst[\s.\-]+", "saint ", s)
    s = re.sub(r"\bste[\s.\-]+", "sainte ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s


def main():
    os.makedirs(OUT_DIR, exist_ok=True)

    print("Downloading departements.geojson...")
    dept_url = "https://raw.githubusercontent.com/gregoiredavid/france-geojson/master/departements-version-simplifiee.geojson"
    dept_raw = urllib.request.urlopen(dept_url, timeout=20).read().decode("utf-8")
    dept_geo = json.loads(dept_raw)
    dept_path = os.path.join(OUT_DIR, "departements.geojson")
    with open(dept_path, "w", encoding="utf-8") as f:
        json.dump(dept_geo, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Saved {dept_path} ({os.path.getsize(dept_path)} bytes)")

    print("Downloading communes from geo.api.gouv.fr...")
    comm_url = "https://geo.api.gouv.fr/communes?fields=nom,codeDepartement,centre&format=json"
    comm_raw = urllib.request.urlopen(comm_url, timeout=30).read().decode("utf-8")
    communes = json.loads(comm_raw)

    # Also fetch delegated/associated communes (former merged communes!) if available
    by_dept: dict[str, dict[str, list]] = {}
    count = 0
    for c in communes:
        dept = str(c.get("codeDepartement") or "").strip()
        nom = str(c.get("nom") or "").strip()
        centre = c.get("centre") or {}
        coords = centre.get("coordinates")
        if not dept or not nom or not coords or len(coords) < 2:
            continue
        lon, lat = round(float(coords[0]), 4), round(float(coords[1]), 4)
        norm = normalize_name(nom)
        # Strip leading zero on single-digit dept if numeric? Keep standard 2-char ('01', '38', '2A', '974')
        by_dept.setdefault(dept, {})[norm] = [lat, lon, nom]
        count += 1

    comm_path = os.path.join(OUT_DIR, "communes.json")
    with open(comm_path, "w", encoding="utf-8") as f:
        json.dump(by_dept, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Saved {comm_path} ({count} communes, {os.path.getsize(comm_path)} bytes)")


if __name__ == "__main__":
    main()
