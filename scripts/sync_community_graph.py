#!/usr/bin/env python3
"""
Incrementally fetches & caches public ciste interaction lists ('Intéressés' & 'Trouveurs' + exact creation date)
from https://www.cistes.net/choixciste.php?numero=<id> into a local resumable SQLite database
(data_cache/ciste_details.sqlite), and builds two compact static bundles in public/data/:

  1. public/data/community_graph.json        — Regional Hider <-> Finder & Same-Day Co-Finder social graph
  2. public/data/rochelle_cistes_stats.json  — Detailed visitor, difficulty, Prem's & seeker analytics for rochelle's 511 hidden cistes

Usage:
  python3 scripts/sync_community_graph.py --rochelle-only   # Fast (~90s): fetches rochelle's 511 hidden cistes first
  python3 scripts/sync_community_graph.py                   # Full regional Option B (~13,560 cistes, resumable & incremental)
"""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import html as html_lib
import json
import os
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.request

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT_DIR, "public", "data")
CACHE_DIR = os.path.join(ROOT_DIR, "data_cache")
DB_PATH = os.path.join(CACHE_DIR, "ciste_details.sqlite")


def init_db() -> sqlite3.Connection:
    os.makedirs(CACHE_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS ciste_pages (
            numero INTEGER PRIMARY KEY,
            hidden_date TEXT,
            cacheur TEXT,
            carto_trouvee_le TEXT,
            interesses_json TEXT,
            trouveurs_json TEXT,
            fetched_at TEXT
        )
        """
    )
    conn.commit()
    return conn


def parse_people_list(blob: str) -> list[list[str]]:
    if not blob:
        return []
    clean = html_lib.unescape(re.sub(r"<[^>]+>", "", blob)).replace("\xa0", " ")
    out = []
    for part in clean.split(";"):
        part = part.strip()
        if not part:
            continue
        # Match "pseudo (DD/MM/YYYY)" — using greedy prefix up to last (DD/MM/YYYY) in case pseudo has parens
        m = re.match(r"^(.+?)\s*\((\d{2}/\d{2}/\d{4})\)\s*$", part)
        if m:
            pseudo = re.sub(r"\s+", " ", m.group(1)).strip()
            dt = m.group(2)
            if pseudo:
                out.append([pseudo, dt])
    return out


def fetch_single_ciste_page(numero: int, polite_delay: float = 0.22) -> dict | None:
    url = f"https://www.cistes.net/choixciste.php?numero={numero}"
    backoff = 1.5
    for attempt in range(3):
        try:
            if polite_delay > 0:
                time.sleep(polite_delay)
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "CistikRegionalGraph/1.0 (polite-incremental-cache)"},
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw = resp.read()
            try:
                txt = raw.decode("utf-8")
            except UnicodeDecodeError:
                txt = raw.decode("iso-8859-1", errors="replace")

            m_hid = re.search(
                r"cach(?:é|&eacute;)e le\s*:?\s*(?:</[^>]+>\s*)*(\d{2}/\d{2}/\d{4})\s+par\s+([^<\r\n]+)",
                txt,
                re.I,
            )
            hidden_date = m_hid.group(1).strip() if m_hid else ""
            cacheur = html_lib.unescape(m_hid.group(2)).strip() if m_hid else ""

            m_int = re.search(
                r"int(?:é|&eacute;)ress(?:é|&eacute;)s\s+(?:à|&agrave;)\s+cette\s+ciste\s*:\s*</strong>(.*?)</p>",
                txt,
                re.S | re.I,
            )
            m_trv = re.search(
                r"<strong>\s*Trouveurs\s*:\s*</strong>(.*?)</p>",
                txt,
                re.S | re.I,
            )

            interesses = parse_people_list(m_int.group(1) if m_int else "")
            trouveurs = parse_people_list(m_trv.group(1) if m_trv else "")

            return {
                "numero": numero,
                "hidden_date": hidden_date,
                "cacheur": cacheur,
                "interesses": interesses,
                "trouveurs": trouveurs,
            }
        except urllib.error.HTTPError as e:
            if e.code in (403, 429):
                print(f"[WARN] HTTP {e.code} on #{numero}; stopping/backing off respectfully.", file=sys.stderr)
                time.sleep(10)
                return None
            time.sleep(backoff)
            backoff *= 2
        except Exception:
            if attempt == 2:
                return None
            time.sleep(backoff)
            backoff *= 2
    return None


def fr_date_to_days(d_str: str) -> int | None:
    m = re.match(r"^(\d{2})/(\d{2})/(\d{4})$", d_str or "")
    if not m:
        return None
    try:
        dt = datetime(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        return dt.toordinal()
    except ValueError:
        return None


def build_json_outputs(
    conn: sqlite3.Connection,
    target_meta: dict[int, dict],
    rochelle_cistes_meta: dict[int, dict],
    own_pseudo: str,
):
    own_low = own_pseudo.strip().lower()
    cur = conn.cursor()
    cur.execute("SELECT numero, hidden_date, cacheur, interesses_json, trouveurs_json FROM ciste_pages")

    # Canonical pseudo casing tracker
    casing_counts: dict[str, Counter] = defaultdict(Counter)
    player_hidden = Counter()
    player_found = Counter()
    player_interested = Counter()
    player_prems = Counter()
    player_dept_activity: dict[str, Counter] = defaultdict(Counter)
    player_by_dept: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(lambda: [0, 0]))

    # Directed hider -> finder edges: (h_low, f_low) -> [finds_count, interested_only_count, dept_counter]
    hf_edges: dict[tuple[str, str], list] = {}
    # Undirected co-finder edges (same ciste, exact same day!): (p1_low, p2_low) -> [count, latest_date, dept_counter]
    cofind_edges: dict[tuple[str, str], list] = {}

    # Rochelle-specific detailed stats
    rochelle_per_ciste = {}
    rochelle_fans = Counter()
    rochelle_prems_hunters = Counter()
    rochelle_pending_seekers = Counter()

    fetched_in_target = 0

    for numero, hidden_date, page_cacheur, int_json, trv_json in cur:
        meta = target_meta.get(numero) or rochelle_cistes_meta.get(numero)
        if not meta:
            continue
        fetched_in_target += 1
        dept = meta["dept"]
        hider_raw = (page_cacheur or meta.get("cacheur") or "").strip()
        if not hider_raw:
            continue
        h_low = hider_raw.lower()
        casing_counts[h_low][hider_raw] += 5
        player_hidden[h_low] += 1
        player_dept_activity[h_low][dept] += 2
        player_by_dept[h_low][dept][0] += 1

        interesses: list[list[str]] = json.loads(int_json or "[]")
        trouveurs: list[list[str]] = json.loads(trv_json or "[]")

        # Deduplicate finders & interested per ciste (excluding the hider's own SAV logs)
        first_int_date: dict[str, str] = {}
        for p_raw, dt in interesses:
            p_low = p_raw.strip().lower()
            if not p_low or p_low == h_low:
                continue
            casing_counts[p_low][p_raw.strip()] += 1
            if p_low not in first_int_date:
                first_int_date[p_low] = dt

        first_find_date: dict[str, str] = {}
        ordered_external_finders: list[tuple[str, str, str]] = []
        for p_raw, dt in trouveurs:
            p_low = p_raw.strip().lower()
            if not p_low or p_low == h_low:
                continue
            casing_counts[p_low][p_raw.strip()] += 2
            if p_low not in first_find_date:
                first_find_date[p_low] = dt
                ordered_external_finders.append((p_low, p_raw.strip(), dt))

        # Prem's winner on this ciste
        if ordered_external_finders:
            prems_low, prems_disp, prems_dt = ordered_external_finders[0]
            player_prems[prems_low] += 1
        else:
            prems_low, prems_disp, prems_dt = None, None, None

        # Record interested & found counts + Hider -> Finder edges
        all_visitors_low = set(first_int_date.keys()) | set(first_find_date.keys())
        for p_low in all_visitors_low:
            did_find = p_low in first_find_date
            if p_low in first_int_date or did_find:
                player_interested[p_low] += 1
            if did_find:
                player_found[p_low] += 1
                player_dept_activity[p_low][dept] += 1
                player_by_dept[p_low][dept][1] += 1

            ekey = (h_low, p_low)
            entry = hf_edges.get(ekey)
            if entry is None:
                entry = [0, 0, Counter()]
                hf_edges[ekey] = entry
            if did_find:
                entry[0] += 1
            else:
                entry[1] += 1
            entry[2][dept] += 1

        # Co-finders: group external finders on this ciste by exact same date DD/MM/YYYY
        by_day: dict[str, list[str]] = defaultdict(list)
        for p_low, _, dt in ordered_external_finders:
            by_day[dt].append(p_low)
        for dt, plist in by_day.items():
            # Cap mega-event days (>12 people at an annual gathering) or still count gently; <=10 is genuine outing group
            if 2 <= len(plist) <= 10:
                plist_sorted = sorted(set(plist))
                for i in range(len(plist_sorted)):
                    for j in range(i + 1, len(plist_sorted)):
                        ckey = (plist_sorted[i], plist_sorted[j])
                        centry = cofind_edges.get(ckey)
                        if centry is None:
                            centry = [0, dt, Counter()]
                            cofind_edges[ckey] = centry
                        centry[0] += 1
                        centry[1] = dt
                        centry[2][dept] += 1

        # If this is one of rochelle's hidden cistes, compute per-ciste stats!
        if numero in rochelle_cistes_meta or h_low == own_low:
            solve_lags = []
            for p_low, dt_f in first_find_date.items():
                rochelle_fans[p_low] += 1
                dt_i = first_int_date.get(p_low)
                if dt_i:
                    d1, d2 = fr_date_to_days(dt_i), fr_date_to_days(dt_f)
                    if d1 is not None and d2 is not None and 0 <= (d2 - d1) <= 3650:
                        solve_lags.append(d2 - d1)
            for p_low in first_int_date:
                if p_low not in first_find_date:
                    rochelle_pending_seekers[p_low] += 1
            if prems_low:
                rochelle_prems_hunters[prems_low] += 1

            solve_lags.sort()
            median_days = solve_lags[len(solve_lags) // 2] if solve_lags else None
            int_count = len(all_visitors_low)
            fnd_count = len(first_find_date)
            # Recent pending seekers (last 6 people who opened the riddle without finding it yet)
            pending_names = [
                f"{p_raw} ({dt})"
                for p_raw, dt in interesses
                if p_raw.strip().lower() != h_low and p_raw.strip().lower() not in first_find_date
            ][-6:]

            rochelle_per_ciste[str(numero)] = {
                "hiddenDate": hidden_date,
                "interestedCount": int_count,
                "findersCount": fnd_count,
                "prems": [prems_disp, prems_dt] if prems_disp else None,
                "medianSolveDays": median_days,
                "pendingPreview": pending_names,
            }

    def best_label(p_low: str) -> str:
        c = casing_counts.get(p_low)
        return c.most_common(1)[0][0] if c else p_low

    # Select top ~360 most active players in the regional community (always keeping own_low!)
    all_players_low = set(player_hidden.keys()) | set(player_found.keys()) | set(player_interested.keys())
    scored_players = sorted(
        all_players_low,
        key=lambda p: (
            10**9 if p == own_low else 0,
            player_hidden[p] * 4 + player_found[p] * 2 + player_interested[p],
        ),
        reverse=True,
    )
    kept_players = scored_players[:360]
    player_to_idx = {p: idx for idx, p in enumerate(kept_players)}

    players_out = []
    for p_low in kept_players:
        dept_c = player_dept_activity.get(p_low)
        main_dept = dept_c.most_common(1)[0][0] if dept_c else "38"
        players_out.append({
            "id": p_low,
            "label": best_label(p_low),
            "hidden": player_hidden[p_low],
            "found": player_found[p_low],
            "interested": player_interested[p_low],
            "prems": player_prems[p_low],
            "mainDept": main_dept,
            "byDept": dict(player_by_dept[p_low]),
        })

    # Keep significant Hider -> Finder edges among kept players
    hf_out = []
    for (h_low, f_low), (f_cnt, i_cnt, d_counter) in hf_edges.items():
        if h_low not in player_to_idx or f_low not in player_to_idx:
            continue
        involves_own = h_low == own_low or f_low == own_low
        if involves_own or f_cnt >= 3 or (f_cnt + i_cnt) >= 6:
            top_dept = d_counter.most_common(1)[0][0] if d_counter else "38"
            hf_out.append([
                player_to_idx[h_low],
                player_to_idx[f_low],
                f_cnt,
                i_cnt,
                top_dept,
            ])
    hf_out.sort(key=lambda x: -(x[2] * 2 + x[3]))

    # Keep significant Co-Finder edges among kept players
    cf_out = []
    for (p1, p2), (cnt, last_dt, d_counter) in cofind_edges.items():
        if p1 not in player_to_idx or p2 not in player_to_idx:
            continue
        involves_own = p1 == own_low or p2 == own_low
        if (involves_own and cnt >= 2) or cnt >= 4:
            top_dept = d_counter.most_common(1)[0][0] if d_counter else "38"
            cf_out.append([
                player_to_idx[p1],
                player_to_idx[p2],
                cnt,
                last_dt,
                top_dept,
            ])
    cf_out.sort(key=lambda x: -x[2])

    synced_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    total_target = len(set(target_meta.keys()) | set(rochelle_cistes_meta.keys()))

    graph_path = os.path.join(DATA_DIR, "community_graph.json")
    with open(graph_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "syncedAt": synced_at,
                "focusPseudo": own_pseudo,
                "fetchedCistes": fetched_in_target,
                "totalTargetCistes": total_target,
                "players": players_out,
                "hiderFinderEdges": hf_out,
                "coFinderEdges": cf_out,
            },
            f,
            ensure_ascii=False,
            separators=(",", ":"),
        )

    rochelle_stats_path = os.path.join(DATA_DIR, "rochelle_cistes_stats.json")
    with open(rochelle_stats_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "syncedAt": synced_at,
                "pseudo": own_pseudo,
                "topFans": [[best_label(p), cnt] for p, cnt in rochelle_fans.most_common(20)],
                "topPremsHunters": [[best_label(p), cnt] for p, cnt in rochelle_prems_hunters.most_common(15)],
                "topPendingSeekers": [[best_label(p), cnt] for p, cnt in rochelle_pending_seekers.most_common(15)],
                "cistes": rochelle_per_ciste,
            },
            f,
            ensure_ascii=False,
            separators=(",", ":"),
        )

    print(
        f"[GRAPH BUILT] {fetched_in_target}/{total_target} cistes -> "
        f"{len(players_out)} players, {len(hf_out)} H->F edges, {len(cf_out)} co-finder edges "
        f"({os.path.getsize(graph_path)/1024:.1f} KB + {os.path.getsize(rochelle_stats_path)/1024:.1f} KB)"
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--rochelle-only", action="store_true", help="Only fetch rochelle's hidden cistes")
    parser.add_argument("--workers", type=int, default=3, help="Polite worker count (default 3)")
    parser.add_argument("--delay", type=float, default=0.22, help="Per-request polite sleep in seconds")
    args = parser.parse_args()

    with open(os.path.join(DATA_DIR, "zones_tracked.json"), encoding="utf-8") as f:
        tracked = json.load(f)
    with open(os.path.join(DATA_DIR, "cacheur_profile.json"), encoding="utf-8") as f:
        cacheur_prof = json.load(f)

    own_pseudo = cacheur_prof.get("pseudo", "rochelle")

    rochelle_cistes_meta: dict[int, dict] = {}
    for c in cacheur_prof["cistes"]:
        rochelle_cistes_meta[int(c["numero"])] = {
            "dept": c["dept"],
            "cacheur": own_pseudo,
            "trouveeLe": c["trouveeLe"],
        }

    target_meta: dict[int, dict] = {}
    for z in tracked["zones"]:
        dept = z["dept"]
        for num, nom, loc, cacheur, trouvee_le, st in z["cistes"]:
            n = int(num)
            if n not in target_meta or not z["isUnlocalized"]:
                target_meta[n] = {
                    "dept": dept,
                    "cacheur": cacheur,
                    "trouveeLe": trouvee_le,
                }

    conn = init_db()
    existing_trouvee: dict[int, str] = dict(
        conn.execute("SELECT numero, carto_trouvee_le FROM ciste_pages").fetchall()
    )

    # Priority 1: rochelle's hidden cistes; Priority 2: all regional tracked cistes (newest first!)
    queue: list[tuple[int, str]] = []
    seen_q = set()

    for n in sorted(rochelle_cistes_meta.keys(), reverse=True):
        tl = rochelle_cistes_meta[n]["trouveeLe"]
        if existing_trouvee.get(n) != tl:
            queue.append((n, tl))
            seen_q.add(n)

    if not args.rochelle_only:
        for n in sorted(target_meta.keys(), reverse=True):
            if n in seen_q:
                continue
            tl = target_meta[n]["trouveeLe"]
            if existing_trouvee.get(n) != tl:
                queue.append((n, tl))
                seen_q.add(n)

    print(f"Cached in SQLite: {len(existing_trouvee)} | Need to fetch/refresh: {len(queue)}")

    if queue:
        done_cnt = 0
        t_start = time.time()
        batch_rows = []
        with ThreadPoolExecutor(max_workers=args.workers) as ex:
            def worker_fn(item: tuple[int, str]):
                num, tl = item
                return (num, tl, fetch_single_ciste_page(num, args.delay))

            for num, tl, res in ex.map(worker_fn, queue):
                done_cnt += 1
                if res is not None:
                    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                    batch_rows.append((
                        num,
                        res["hidden_date"],
                        res["cacheur"],
                        tl,
                        json.dumps(res["interesses"], ensure_ascii=False),
                        json.dumps(res["trouveurs"], ensure_ascii=False),
                        now_iso,
                    ))

                if len(batch_rows) >= 50:
                    conn.executemany(
                        """
                        INSERT OR REPLACE INTO ciste_pages
                        (numero, hidden_date, cacheur, carto_trouvee_le, interesses_json, trouveurs_json, fetched_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                        """,
                        batch_rows,
                    )
                    conn.commit()
                    batch_rows.clear()

                if done_cnt % 250 == 0 or done_cnt == len(queue):
                    elapsed = max(0.1, time.time() - t_start)
                    rate = done_cnt / elapsed
                    rem_s = (len(queue) - done_cnt) / max(0.1, rate)
                    print(
                        f"  Progress: {done_cnt}/{len(queue)} ({rate:.1f} cistes/s, ETA {rem_s/60:.1f} min)",
                        flush=True,
                    )

                if done_cnt % 2000 == 0:
                    build_json_outputs(conn, target_meta, rochelle_cistes_meta, own_pseudo)

        if batch_rows:
            conn.executemany(
                """
                INSERT OR REPLACE INTO ciste_pages
                (numero, hidden_date, cacheur, carto_trouvee_le, interesses_json, trouveurs_json, fetched_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                batch_rows,
            )
            conn.commit()

    build_json_outputs(conn, target_meta, rochelle_cistes_meta, own_pseudo)
    conn.close()


if __name__ == "__main__":
    main()
