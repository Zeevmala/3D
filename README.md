# Map data for the 3D map of Israel

Built by `pipeline/` on the `main` branch; deployed under `data/` by the Pages workflow.
This branch is an orphan and is replaced wholesale on each rebuild, so do not base work on it.

- `terrain/{z}/{x}/{y}.webp`: Terrarium elevation, 512 px. Survey of Israel 5 m contours (10 m DEM by omap.org.il); SRTM (AWS Terrain Tiles) outside the survey area.
- `land_cover.pmtiles`, `water.pmtiles`, `roads.pmtiles`, `places.pmtiles`, `buildings.pmtiles`: from Overture Maps release 2026-11-18.0 (© OpenStreetMap contributors, ODbL; Microsoft ML Buildings, CDLA-Permissive-2.0; ESA WorldCover, CC BY 4.0).
