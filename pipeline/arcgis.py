"""Read every feature of a public ArcGIS REST layer (MapServer or FeatureServer) as GeoJSON features.

The layer is read in Esri JSON, which every server version answers, by object id in fixed-size chunks, so
the server's page limit (often 1,000 or 2,000) never truncates a read.

CRS: geometry is asked for in the layer's own coordinate system and converted to WGS84 here, with PROJ.
A server asked for WGS84 (outSR=4326) does not say which datum transformation it applied, if any, and a
skipped one is a large error here: Israel TM Grid (EPSG:2039) is on the Israel 1993 datum, about 78 m from
WGS84. Converting here makes the step explicit and the same for every server; 06_fuse_heights.py then
checks the result against OpenStreetMap footprints.
"""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterator
from typing import Any

from rasterio.warp import transform as warp_transform
from shapely.geometry import MultiPolygon, Polygon, mapping
from shapely.geometry.polygon import orient

USER_AGENT = "israel-3d-pipeline"
CHUNK = 500
RETRIES = 5


def request_json(url: str, params: dict[str, Any], timeout: float = 120.0) -> dict:
    """POST `params` (plus f=json) to `url` and return the decoded answer, retrying transient failures."""
    # Service names can be Hebrew; a URL path has to be percent-encoded ASCII.
    url = urllib.parse.quote(url, safe=":/?&=%")
    body = urllib.parse.urlencode({**params, "f": "json"}).encode()
    last: Exception | None = None
    for attempt in range(RETRIES):
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                answer = json.loads(resp.read())
            # ArcGIS reports its own failures with HTTP 200 and an "error" object.
            if "error" in answer:
                raise RuntimeError(f"{url}: {answer['error']}")
            return answer
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, RuntimeError) as exc:
            last = exc
            time.sleep(2.0 * (attempt + 1))
    raise RuntimeError(f"{url} failed after {RETRIES} tries: {last!r}")


def layer_info(layer_url: str) -> dict:
    """The layer's own description: fields, objectIdField, geometryType, maxRecordCount."""
    return request_json(layer_url, {})


def resolve_fields(info: dict, wanted: list[str]) -> dict[str, str]:
    """Map each wanted field name to the server's spelling, ignoring case. Raises if one is missing."""
    by_lower = {f["name"].lower(): f["name"] for f in info.get("fields") or []}
    missing = [w for w in wanted if w.lower() not in by_lower]
    if missing:
        raise KeyError(f"layer has no field(s) {missing}; it has {sorted(by_lower.values())}")
    return {w: by_lower[w.lower()] for w in wanted}


def native_epsg(info: dict) -> int | None:
    """EPSG code the layer is stored in, or None when the server describes it some other way (a custom WKT)."""
    for sr in ((info.get("extent") or {}).get("spatialReference"), info.get("sourceSpatialReference")):
        if sr and (sr.get("latestWkid") or sr.get("wkid")):
            return int(sr.get("latestWkid") or sr["wkid"])
    return None


def rings_to_wgs84(rings: list[list[list[float]]], epsg: int) -> list[list[list[float]]]:
    """Convert rings from EPSG:`epsg` to WGS84 lon/lat (EPSG:4326), datum shift included."""
    if epsg == 4326:
        return rings
    out = []
    for ring in rings:
        lons, lats = warp_transform(f"EPSG:{epsg}", "EPSG:4326", [p[0] for p in ring], [p[1] for p in ring])
        out.append([[lon, lat] for lon, lat in zip(lons, lats)])
    return out


def _signed_area(ring: list[list[float]]) -> float:
    """Shoelace area in coordinate units; negative for a clockwise ring."""
    return 0.5 * sum(x0 * y1 - x1 * y0 for (x0, y0, *_), (x1, y1, *_) in zip(ring, ring[1:]))


def esri_polygon_to_geojson(rings: list[list[list[float]]]) -> dict | None:
    """Esri JSON polygon rings -> GeoJSON Polygon or MultiPolygon geometry (RFC 7946 winding).

    Esri marks an exterior ring by clockwise winding and a hole by counter-clockwise winding, and lists the
    rings of every part in one flat array. Each hole is given to the exterior ring that contains it.
    """
    exteriors: list[Polygon] = []
    holes: list[Polygon] = []
    for ring in rings:
        if len(ring) < 4:
            continue
        poly = Polygon([(p[0], p[1]) for p in ring])
        if poly.is_empty or poly.area == 0:
            continue
        (exteriors if _signed_area(ring) < 0 else holes).append(poly)
    if not exteriors:
        # Some services ignore the winding rule; a lone counter-clockwise ring is still a polygon.
        exteriors, holes = holes, []
    if not exteriors:
        return None
    parts: list[list[Polygon]] = [[ext] for ext in exteriors]
    for hole in holes:
        point = hole.representative_point()
        # The smallest exterior that contains the hole owns it (nested parts: an island in a lake in an island).
        owners = sorted((p for p in parts if p[0].contains(point)), key=lambda p: p[0].area)
        if owners:
            owners[0].append(hole)
    polys = [orient(Polygon(p[0].exterior.coords, [h.exterior.coords for h in p[1:]]), 1.0) for p in parts]
    geom = polys[0] if len(polys) == 1 else MultiPolygon(polys)
    return mapping(geom)


def fetch_layer(layer_url: str, out_fields: list[str] | None = None, where: str = "1=1",
                pause: float = 0.2) -> Iterator[dict]:
    """Yield every polygon feature of the layer as a GeoJSON Feature in EPSG:4326 (lon, lat)."""
    info = layer_info(layer_url)
    oid_field = info.get("objectIdField") or next(
        (f["name"] for f in info.get("fields") or [] if f.get("type") == "esriFieldTypeOID"), "OBJECTID")
    epsg = native_epsg(info)
    if epsg is None:
        print(f"warning: {layer_url} names no EPSG code; trusting the server's own conversion to WGS84", flush=True)
    ids = sorted(request_json(f"{layer_url}/query", {"where": where, "returnIdsOnly": "true"}).get("objectIds") or [])
    fields = ",".join(out_fields) if out_fields else "*"
    for start in range(0, len(ids), CHUNK):
        chunk = ids[start:start + CHUNK]
        query = {"objectIds": ",".join(map(str, chunk)), "outFields": fields, "returnGeometry": "true"}
        # CRS: native coordinates out (outSR = the layer's own), converted here. See the module note.
        query["outSR"] = str(epsg) if epsg is not None else "4326"
        answer = request_json(f"{layer_url}/query", query)
        for feat in answer.get("features") or []:
            rings = (feat.get("geometry") or {}).get("rings") or []
            if epsg is not None:
                rings = rings_to_wgs84(rings, epsg)
            geometry = esri_polygon_to_geojson(rings)
            if geometry is None:
                continue
            props = dict(feat.get("attributes") or {})
            props.setdefault("_oid", props.get(oid_field))
            yield {"type": "Feature", "properties": props, "geometry": geometry}
        time.sleep(pause)
