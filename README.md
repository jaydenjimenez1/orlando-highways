# Orlando Highway Redesign Study

An interactive concept study of Orlando's highways. It maps 119 numbered exits and 255 off-ramps from public data, checks each ramp for geometric and traffic problems, and shows a proposed fix in 2D and 3D.

**This is a concept study.** It is not reviewed or sealed by a licensed engineer and must not be used for design or construction.

## Run it

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. There is no build step.

## Make design decisions

1. Open the site on your own computer. Decision tools appear on `localhost`, or anywhere with `?edit=1`.
2. Press **Next undecided problem**, choose a fix and write why.
3. Press **Download decisions.json** and replace `data/decisions.json` with it.
4. Commit and push. Visitors now see your proposals.

Decisions are also kept in your browser between sessions. Add `?visitor=1` to preview what the public sees.

Live site: <https://jaydenjimenez1.github.io/orlando-highways/>

## How it works

| File | Purpose |
|---|---|
| `scripts/fetch_data.sh` | Downloads roads and lakes (OpenStreetMap) and 2025 traffic counts (FDOT) |
| `scripts/build_data.py` | Measures every ramp and applies the checks. All thresholds are here |
| `js/fixes.js` | The fixes, their effect on the measurements, and their 3D geometry |
| `js/map2d.js`, `js/scene3d.js` | The 2D plan and the 3D view |
| `data/decisions.json` | The published design decisions |

The site's "Method and limits" section lists each check and what the study leaves out.

## Credits

- Road and lake data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the ODbL. `data/network.json` and `data/exits.json` are derived from it and carry the same license.
- Traffic counts: Florida Department of Transportation, 2025.
- [three.js](https://threejs.org/) (MIT) and Overpass (OFL), with licenses in `vendor/`.
- Developed with help from Claude, an AI assistant.
