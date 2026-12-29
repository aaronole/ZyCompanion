#!/usr/bin/env python3
"""Saves finished Battle Frontier results to brackets/history.json so the rankings page doesn't re-download them.

Safe to run again and again: tournaments already in the file are not fetched again. Standard library only.
    python3 tools/build_brackets.py          add anything new
    python3 tools/build_brackets.py --full   start over
"""
import json
import os
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

API = os.environ.get("ZG_API", "https://api.zygarden.gg")
BF_COMMUNITY = "019ce85c-32a5-49cf-b534-7e2e1b44d62f"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "brackets", "history.json")

# these mirror rankings/app.js
SKIP_EVENTS = re.compile(r"little cup", re.I)
OLD_NAME = re.compile(r"\bS\d+\s*C\d+\b|Season\s*\d+\W+Cycle\s*\d+|Worlds|World Championship|Battle Tower", re.I)
PER_TOURNAMENT = 2      # busiest players per tournament whose history is checked for older events
STALE_DAYS = 150        # an older event never marked finished is saved anyway after this long


def get(path):
    url = path if path.startswith("http") else API + path
    url = url.replace("https://api.zygarden.gg", API)
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ZyCompanion bracket saver", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except Exception:
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))


def wanted_name(name):
    return bool(re.search("battle frontier", name, re.I)) and not SKIP_EVENTS.search(name)


def list_community():
    items, page, pages = {}, 1, 1
    while page <= pages and page <= 40:
        d = get(f"/api/v2/communities/{BF_COMMUNITY}/tournaments?page={page}&count=50")
        pages = d.get("totalPages") or 1
        for it in d.get("items") or []:
            if wanted_name(it.get("name") or "") and (it.get("round") or 0) > 0:
                items[it["id"]] = {"id": it["id"], "name": it["name"], "startDate": it.get("startDate"),
                                   "tenantId": it.get("tenantId") or BF_COMMUNITY,
                                   "tenantType": it.get("tenantType") or "community"}
        page += 1
    return list(items.values())


def compact(info, data, names):
    """One tournament boiled down to [idA, idB, gamesA, gamesB, round, finished]."""
    best = info.get("bestOfX") or 3
    sets = []

    def add(m, rnd, is_sub):
        p, q = m.get("participant1") or {}, m.get("participant2") or {}
        if not p.get("id") or not q.get("id") or p.get("name") is None or q.get("name") is None:
            return
        if not is_sub and (not p.get("meta") or not q.get("meta")):     # a team, not a player
            return
        x, y = m.get("score1"), m.get("score2")
        if not isinstance(x, int) or not isinstance(y, int) or x + y == 0:
            return
        full = x + y == best if info.get("playAllBattles") else max(x, y) >= (best + 1) // 2
        names[p["id"]], names[q["id"]] = p["name"], q["name"]
        sets.append([p["id"], q["id"], x, y, rnd, int(full)])

    swiss = data.get("rounds") or []
    numbered = [(r, r.get("round") or i + 1) for i, r in enumerate(swiss)]
    last = max([n for _, n in numbered], default=0)
    numbered += [(r, last + i + 1) for i, r in enumerate(data.get("topCutRounds") or [])]
    for r, n in numbered:
        for m in r.get("matchups") or []:
            if m.get("subMatchups"):
                for sm in m["subMatchups"]:
                    add(sm, n, True)
            else:
                add(m, n, False)
    return sets


def is_finished(info):
    status = info.get("status")
    return (status.get("id") if isinstance(status, dict) else status) == "complete"


def age_days(start):
    try:
        then = datetime.fromisoformat(start.replace("Z", "+00:00")[:19] + "+00:00")
    except Exception:
        return 0
    return (datetime.now(timezone.utc) - then).days


def load_saved():
    """Back from the compact file form to ids."""
    if "--full" in sys.argv or not os.path.exists(OUT):
        return {}, {}, set()
    with open(OUT, encoding="utf-8") as f:
        d = json.load(f)
    ids = [p[0] for p in d["players"]]
    names = dict(d["players"])
    saved = {t["id"]: {**t, "sets": [[ids[a], ids[b], *rest] for a, b, *rest in t["sets"]]} for t in d["tournaments"]}
    return saved, names, set(d.get("checked") or [])


def save(saved, names, checked):
    tournaments = sorted(saved.values(), key=lambda t: (str(t.get("startDate")), t["id"]))
    index, players = {}, []

    def at(pid):
        if pid not in index:
            index[pid] = len(players)
            players.append([pid, names.get(pid, "?")])
        return index[pid]

    packed = [{**t, "sets": [[at(a), at(b), *rest] for a, b, *rest in t["sets"]]} for t in tournaments]
    d = {"updated": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "players": players,
         "tournaments": packed, "checked": sorted(checked)}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT + ".tmp", "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(OUT + ".tmp", OUT)


def main():
    saved, names, checked = load_saved()
    before = (set(saved), set(checked))
    seen_sets = {tid: t["sets"] for tid, t in saved.items()}    # includes unfinished ones read this run
    failed = []
    pool = ThreadPoolExecutor(max_workers=4)

    def read(item, older):
        base = f"/api/v2/{item['tenantType']}/{item['tenantId']}/tournament/{item['id']}"
        try:
            info, data = get(base), get(base + "/brackets")
            fresh = {}
            sets = compact(info, data, fresh)
            keep = is_finished(info) or (older and age_days(item.get("startDate") or "") > STALE_DAYS)
            return item, sets, fresh, keep, None
        except Exception as e:
            return item, [], {}, False, str(e)

    def read_all(items, older):
        todo = [it for it in items if it["id"] not in saved]
        print(f"reading {len(todo)} {'older ' if older else ''}tournaments")
        todo.sort(key=lambda it: str(it.get("startDate")))      # so a player's newest name wins
        for item, sets, fresh, keep, error in pool.map(lambda it: read(it, older), todo):
            if error:
                failed.append(f"{item['name']}: {error}")
                continue
            names.update(fresh)
            seen_sets[item["id"]] = sets
            if keep and sets:
                saved[item["id"]] = {**item, "sets": sets}

    listed = list_community()
    read_all(listed, older=False)

    def history_of(pid):
        """Older Battle Frontier events in one trainer's history (None if it couldn't be read)."""
        try:
            found, page, hops = [], get(f"/api/v2/trainer/{pid}").get("tournaments"), 0
            while page and hops < 20:
                for t in page.get("items") or []:
                    name = t.get("tournamentName") or ""
                    if wanted_name(name) and OLD_NAME.search(name):
                        found.append({"id": t["id"], "name": name, "startDate": t.get("startDate"),
                                      "tenantId": t.get("tenantId"), "tenantType": t.get("tenantType") or "community"})
                page = get(page["nextPage"]) if page.get("nextPage") else None
                hops += 1
            return found
        except Exception:
            return None

    known = {it["id"] for it in listed} | set(saved)
    batch = list(saved.values())
    for _ in range(5):
        people = set()
        for it in batch:
            count = {}
            for a, b, *_rest in seen_sets.get(it["id"], []):
                count[a] = count.get(a, 0) + 1
                count[b] = count.get(b, 0) + 1
            people.update(sorted(count, key=lambda p: (-count[p], p))[:PER_TOURNAMENT])
        todo = sorted(people - checked)
        if not todo:
            break
        print(f"checking {len(todo)} players for older tournaments")
        older = {}
        for pid, found in zip(todo, pool.map(history_of, todo)):
            if found is None:
                continue
            checked.add(pid)
            older.update({t["id"]: t for t in found if t["id"] not in known})
        known |= set(older)
        batch = list(older.values())
        read_all(batch, older=True)
        # don't mark these players done if something they led to couldn't be read
        if any(t["id"] not in seen_sets for t in batch):
            checked -= set(todo)

    if failed:
        print(f"couldn't read {len(failed)}:", *failed[:10], sep="\n  ")
    if not saved:
        sys.exit("nothing was read, so nothing was saved")
    if (set(saved), checked) == before:
        print("nothing new")
        return
    save(saved, names, checked)
    print(f"saved {len(saved)} tournaments, {sum(len(t['sets']) for t in saved.values()):,} matches")


if __name__ == "__main__":
    main()
