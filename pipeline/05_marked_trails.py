"""Marked hiking and cycling trails from OpenStreetMap route relations -> GeoJSONSeq.

    python pipeline/05_marked_trails.py [--raw overpass.json]   # -> data-work/sources/trails.geojsonl

In Israel a marked trail is an OSM route relation (type=route, route=hiking|foot|bicycle|mtb). The trail
committee's white-colour-white mark is in `osmc:symbol` ("<colour>:white:<colour>_stripe"); bike routes carry
`colour` on the relation. A way can belong to several routes (the Israel National Trail and a local green
trail), so the colour comes from the relations, never from the way.

One LineString per (way, mark), where a mark is (walk or bike, colour). Properties:
    colour   "#rrggbb" of the mark; absent when the route has none
    kind     "walk" (hiking, foot) or "bike" (bicycle, mtb)
    major    true for national and regional routes (nwn, rwn, ncn, rcn, iwn, icn)
    offset   position of this mark across the way, in line widths from its centre (-0.5, 0.5 for two marks)
    name     the route's name, as mapped (usually Hebrew), when it has one

Data © OpenStreetMap contributors, ODbL.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from collections.abc import Iterator

import orjson

from config import CONTEXT_BBOX, OVERPASS_SERVERS, SOURCES_DIR

COLOURS = {
    "red": "#d7262b", "blue": "#1f63c6", "green": "#1e9a3d", "black": "#222222", "orange": "#f08a00",
    "purple": "#8e3bb8", "yellow": "#f2c200", "maroon": "#8b3a1f", "brown": "#8b5a2b", "aqua": "#1cb3c8",
    "cyan": "#1cb3c8", "lightblue": "#5aa9e6", "light_blue": "#5aa9e6", "pink": "#e75ca8", "grey": "#808080",
    "gray": "#808080", "white": "#ffffff", "darkgreen": "#13662a", "navy": "#1d2f6f",
}
WALK, BIKE = {"hiking", "foot"}, {"bicycle", "mtb"}
MAJOR_NETWORKS = {"nwn", "rwn", "ncn", "rcn", "iwn", "icn"}
NETWORK_RANK = {"iwn": 0, "icn": 0, "nwn": 0, "ncn": 0, "rwn": 1, "rcn": 1}


def overpass_query() -> str:
    w, s, e, n = CONTEXT_BBOX  # Overpass wants south, west, north, east
    return f"""[out:json][timeout:900];
rel({s},{w},{n},{e})[type=route][route~"^(hiking|foot|bicycle|mtb)$"]->.r;
.r out body;
way(r.r);
out tags geom qt;"""


def fetch() -> dict:
    body = urllib.parse.urlencode({"data": overpass_query()}).encode()
    for attempt in range(2):
        for url in OVERPASS_SERVERS:
            try:
                print("overpass:", url, flush=True)
                req = urllib.request.Request(url, data=body, headers={"User-Agent": "israel-3d-pipeline"})
                with urllib.request.urlopen(req, timeout=1000) as resp:
                    answer = json.loads(resp.read())
                if answer.get("remark") and not answer.get("elements"):
                    raise RuntimeError(answer["remark"])
                return answer
            except Exception as exc:  # noqa: BLE001 - any failure means "try the next server"
                print("  failed:", repr(exc)[:200], flush=True)
        time.sleep(30 * (attempt + 1))
    sys.exit("every Overpass server failed")


def colour(value: str | None) -> str | None:
    """A mark colour as #rrggbb, or None for none or unknown."""
    if not value:
        return None
    value = value.strip().lower().split(";")[0]
    if re.fullmatch(r"#[0-9a-f]{6}", value):
        return value
    if re.fullmatch(r"#[0-9a-f]{3}", value):
        return "#" + "".join(ch * 2 for ch in value[1:])
    return COLOURS.get(value)


def route_colour(tags: dict) -> str | None:
    """`osmc:symbol` is "<way colour>:<background>[:<foreground>]": its first part is the mark's colour."""
    return colour(tags.get("osmc:symbol", "").split(":")[0]) or colour(tags.get("colour"))


def trail_features(overpass: dict) -> Iterator[dict]:
    """Turn one Overpass answer (route relations, then their member ways with geometry) into trail features."""
    routes_of_way: dict[int, list[dict]] = {}
    for el in overpass.get("elements", []):
        if el.get("type") != "relation":
            continue
        tags = el.get("tags") or {}
        route = tags.get("route")
        if route not in WALK | BIKE:
            continue
        network = tags.get("network", "")
        info = {
            "kind": "walk" if route in WALK else "bike",
            "colour": route_colour(tags),
            "major": network in MAJOR_NETWORKS,
            "rank": NETWORK_RANK.get(network, 2),
            "name": tags.get("name"),
        }
        for member in el.get("members", []):
            if member.get("type") == "way":
                routes_of_way.setdefault(member["ref"], []).append(info)

    for el in overpass.get("elements", []):
        if el.get("type") != "way" or el["id"] not in routes_of_way:
            continue
        coords = [[p["lon"], p["lat"]] for p in el.get("geometry") or [] if p]
        if len(coords) < 2:
            continue
        # One mark per (kind, colour); the most important route names it and decides whether it is major.
        marks: dict[tuple[str, str | None], dict] = {}
        for info in sorted(routes_of_way[el["id"]], key=lambda r: r["rank"]):
            mark = marks.setdefault((info["kind"], info["colour"]), {"major": False, "name": None, "rank": info["rank"]})
            mark["major"] = mark["major"] or info["major"]
            mark["name"] = mark["name"] or info["name"]
        ordered = sorted(marks.items(), key=lambda kv: (kv[1]["rank"], kv[0][0], kv[0][1] or ""))
        for i, ((kind, col), mark) in enumerate(ordered):
            props = {"kind": kind, "offset": i - (len(ordered) - 1) / 2}
            if col:
                props["colour"] = col
            if mark["major"]:
                props["major"] = True
            if mark["name"]:
                props["name"] = mark["name"]
            yield {
                "type": "Feature",
                # National and regional routes from zoom 8; local marks from zoom 10.
                "tippecanoe": {"minzoom": 8 if mark["major"] else 10},
                "properties": props,
                "geometry": {"type": "LineString", "coordinates": coords},
            }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--raw", help="reuse a saved Overpass answer instead of asking the server")
    args = parser.parse_args()
    os.makedirs(SOURCES_DIR, exist_ok=True)
    if args.raw:
        with open(args.raw, "rb") as f:
            overpass = json.loads(f.read())
    else:
        overpass = fetch()
        with open(os.path.join(SOURCES_DIR, "trails-overpass.json"), "wb") as f:
            f.write(orjson.dumps(overpass))
    out_path = os.path.join(SOURCES_DIR, "trails.geojsonl")
    n = 0
    with open(out_path + ".part", "wb") as out:
        for feature in trail_features(overpass):
            out.write(orjson.dumps(feature) + b"\n")
            n += 1
    if n == 0:
        sys.exit("the Overpass answer held no marked trail")
    os.replace(out_path + ".part", out_path)
    print(f"marked trails: {n:,} features -> {out_path}")


if __name__ == "__main__":
    main()
