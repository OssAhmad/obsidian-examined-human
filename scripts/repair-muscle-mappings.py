#!/usr/bin/env python3
"""Audit and repair the reviewed Examined Human exercise catalog (Python 3.9+).

Close Obsidian/EH and pause sync before using --apply. Preview is read-only.
Only matching catalog muscle links are changed. Workout history and drafts are
never changed. New/custom/ambiguous exercises are not guessed.
"""
import argparse
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
import sqlite3

# name -> (expected links to remove/change, reviewed links to add/change)
PATCHES = {
    "Shrug": (
        {"Upper Back": "primary", "Middle Trapezius": "primary", "Neck": "secondary"},
        {"Upper Trapezius": "primary"},
    ),
    "Dumbbell Shrug": (
        {"Upper Back": "primary", "Middle Trapezius": "primary", "Neck": "secondary"},
        {"Upper Trapezius": "primary"},
    ),
    "Overhead Tricep Extension": (
        {"Front Deltoid": "secondary"}, {"Front Deltoid": "stabilizer"},
    ),
    "Skull Crusher": (
        {"Front Deltoid": "secondary"}, {"Front Deltoid": "stabilizer"},
    ),
    "Push Up": ({}, {"Serratus Anterior": "secondary"}),
    "Weighted Push Up": ({}, {"Serratus Anterior": "secondary"}),
    "Calf Stretch": ({"Tibialis Anterior": "secondary"}, {}),
}
NEW_REGIONS = {"Upper Trapezius": "Back", "Serratus Anterior": "Upper Body"}
BROAD = {"Yoga", "Stretching", "Shoulder Mobility", "Thoracic Mobility",
         "Ankle Mobility", "Swimming", "Dips", "Weighted Dips", "back extension"}
ROLES = {"primary", "secondary", "stabilizer"}


def connect(path, mode):
    return sqlite3.connect(path.as_uri() + "?mode=" + mode, uri=True, timeout=4)


def audit(db, list_all):
    exercises = list(db.execute("SELECT id,name FROM exercises ORDER BY name COLLATE NOCASE,id"))
    muscles = {}
    for mid, name in db.execute("SELECT id,name FROM muscles"):
        muscles.setdefault(name.casefold(), []).append((mid, name))
    links = {}
    for lid, eid, mid, name, role in db.execute("""
        SELECT l.id,l.exercise_id,l.muscle_id,m.name,l.role
        FROM exercise_muscles l JOIN muscles m ON m.id=l.muscle_id
        ORDER BY l.id
    """):
        links.setdefault(eid, []).append((lid, mid, name, role))
    if db.execute("PRAGMA foreign_key_check(exercise_muscles)").fetchone():
        raise ValueError("Orphaned muscle links detected; no changes made.")
    explicit = set()
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='exercise_muscle_overrides'").fetchone():
        explicit = {row[0] for row in db.execute("SELECT exercise_id FROM exercise_muscle_overrides")}
    names = [name.casefold() for _, name in exercises]
    plan = []
    issues = 0
    for eid, name in exercises:
        rows = links.get(eid, [])
        by_name = {label.casefold(): (lid, mid, label, role) for lid, mid, label, role in rows}
        if list_all:
            summary = ", ".join(f"{r[2]} ({r[3]})" for r in rows) or "not mapped"
            print(f"{name}: {summary}")
        reason = None
        if not rows:
            reason = "unmapped"
        elif len(by_name) != len(rows):
            reason = "duplicate muscle links"
        elif any(row[3] not in ROLES for row in rows):
            reason = "unknown muscle role"
        elif not any(row[3] == "primary" for row in rows):
            reason = "no primary muscle"
        elif name in BROAD:
            reason = "mapping depends on movement variant"
        if reason:
            issues += 1
            print(f"REVIEW {name}: {reason}")
        if name not in PATCHES:
            continue
        if reason or eid in explicit or names.count(name.casefold()) != 1:
            print(f"SKIP {name}: existing custom, ambiguous, or incomplete mapping")
            continue
        old, new = PATCHES[name]
        affected = {key.casefold() for key in old.keys() | new.keys()}
        current = {key: by_name[key][3] for key in affected if key in by_name}
        if current == {key.casefold(): role for key, role in new.items()}:
            continue
        if current != {key.casefold(): role for key, role in old.items()}:
            print(f"SKIP {name}: doesn't match the reviewed starting mapping")
            continue
        if any(len(muscles.get(key.casefold(), [])) > 1 for key in new):
            print(f"SKIP {name}: target muscle name is ambiguous")
            continue
        for key in sorted(old.keys() - new.keys()):
            plan.append(("delete", eid, key, by_name[key.casefold()][0], None))
        for key, role in new.items():
            row = by_name.get(key.casefold())
            if not row:
                plan.append(("insert", eid, key, None, role))
            elif row[3] != role:
                plan.append(("update", eid, key, row[0], role))
        for action, target, key, _, role in plan:
            if target == eid:
                print(f"{action.upper():6} {name}: {key}" + (f" -> {role}" if role else ""))
    print(f"Audited {len(exercises)} exercises and {sum(map(len, links.values()))} links; "
          f"{issues} items to review, {len(plan)} proposed edits across {len({item[1] for item in plan})} exercises.")
    return plan, muscles


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, help="Path to the EH SQLite database")
    parser.add_argument("--list-all", action="store_true", help="Print all mappings inspected")
    parser.add_argument("--apply", action="store_true", help="Apply reviewed changes and save a backup")
    args = parser.parse_args()
    path = args.database.expanduser().resolve(strict=True)
    with closing(connect(path, "rw" if args.apply else "ro")) as db, db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("BEGIN IMMEDIATE" if args.apply else "BEGIN")
        plan, muscles = audit(db, args.list_all)
        if not plan:
            print("No changes to apply.")
            return
        if not args.apply:
            print("Dry run. Nothing written. Add --apply only after reviewing the plan.")
            return
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("Source database did not pass SQLite quick_check.")
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup = path.with_name(path.name + ".muscle-map-" + stamp + ".bak")
        with backup.open("xb"):
            pass
        with closing(connect(path, "ro")) as reader, closing(sqlite3.connect(backup)) as dst:
            reader.backup(dst)
            if dst.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                raise ValueError("Backup failed verification.")
        print(f"Verified backup: {backup}")
        for action, eid, name, lid, role in plan:
            if action == "delete":
                db.execute("DELETE FROM exercise_muscles WHERE id=? AND exercise_id=?", (lid, eid))
            elif action == "update":
                db.execute("UPDATE exercise_muscles SET role=? WHERE id=? AND exercise_id=?", (role, lid, eid))
            else:
                found = muscles.get(name.casefold())
                if found:
                    mid = found[0][0]
                else:
                    mid = db.execute("INSERT INTO muscles(name,body_region) VALUES (?,?)",
                                     (name, NEW_REGIONS[name])).lastrowid
                    muscles[name.casefold()] = [(mid, name)]
                db.execute("INSERT INTO exercise_muscles(exercise_id,muscle_id,role) VALUES (?,?,?)",
                           (eid, mid, role))
        if db.execute("PRAGMA foreign_key_check(exercise_muscles)").fetchone():
            raise ValueError("Muscle links failed validation; changes rolled back.")
    print("Applied. Only the reviewed exercise-to-muscle links and needed muscle names changed.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, sqlite3.Error, ValueError) as exc:
        raise SystemExit(f"Stopped: {exc}")
