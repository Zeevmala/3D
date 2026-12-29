# CLAUDE.md

Rules for a Claude Code session in this repository. The README is the reference for how the map and its
data work. This file says what to do, what to ask about and what never to do.

## What this is

A 3D map of Israel: a static MapLibre GL JS site (Vite and TypeScript) on GitHub Pages that draws its own
terrain and vector tiles. No backend, no API keys, and no third-party tile service at runtime.

## Commands

```bash
npm ci                            # install
npm run data:pull                 # map data from the `data` branch into public/data; without it no map draws
npm run dev                       # http://localhost:5173
bash .factory/check.sh            # the gate: everything below
bash .factory/check.sh app        # unit tests, typecheck and build, startup budget
bash .factory/check.sh pipeline   # the data pipeline's unit tests (pip install -r pipeline/requirements.txt first)
npm run score                     # after a build, with the data pulled: the plan's numbers (docs/scorecard.md)
npm run render-check              # after a build, with the data pulled: draws three views in a browser
npm run picture-check             # after a build, with the data pulled: do those views still look as on main?
```

On Windows, run the gate in Git Bash or WSL. Rebuilding the data needs WSL (tippecanoe has no Windows build).

## The gate

`.factory/check.sh` defines "done", and CI runs it on every pull request. Run it and report what it printed
before saying that anything passes.

A passing gate shows that the logic, the types, the build and the startup budget hold. It does not show that
the map draws. CI's `render` job does that for three views, without a graphics card, so it says nothing about
speed. Say what you saw drawn and where you saw it. If nothing drew it, say that.

CI's `pictures` job fails when one of those views looks different from `main`. If the change is meant to alter a view,
give that view a new reason in `bench/picture-changes.json`, and say in the pull request what to look for. Never add a
reason only to get to green.

## The stop hook

`.claude/settings.json` runs `.claude/hooks/gate-on-stop.mjs` each time a session is about to end its turn.
When the branch changes app files, the hook runs the app part of the gate (`npm test`, `npm run build`,
`npm run budget`) and sends the session back to work if one fails. A branch that changes only text,
`pipeline/`, `workers/`, CI or the scaffold skips it, and a change set that already passed is not run again.

- It needs `node_modules`. Run `npm ci` once.
- It does not run the pipeline part. After a change under `pipeline/`, run `bash .factory/check.sh pipeline`.
- If the gate fails again with nothing changed, or a fourth time in one turn, the session may stop and the
  owner is shown a warning. Say what fails and why.
- It starts `node` with no shell and runs the npm scripts itself, so it does not need bash. The gate script
  still does.

## How a change ships

- Work on a branch and open a pull request. The owner merges.
- A merge to `main` deploys the site (`.github/workflows/pages.yml`), with the map data taken from the
  `data` branch.
- Map data is never committed to `main`. `pipeline/` or the "Build map data" workflow builds it, it is staged
  on a branch of its own, and it is published by fast-forwarding `data`. Publishing is the owner's step.

## Where things are

- `src/`: the app. `style.ts` is the map style, `config.ts` holds extents and presets, `tools/` holds one
  lazily loaded chunk per tool.
- `pipeline/`: the data build, in numbered order.
- `tests/`: both test suites. `bench/`: the render check and the benchmark (`docs/scorecard.md`).
- `workers/ofek-proxy/`: the optional imagery proxy.
- `docs/brain/DECISIONS.md`: decisions in force and questions still open.
- `.factory/review-checklist.md`: what a review blocks on.
- `.claude/`: the stop hook and its settings.

Read these README sections before a change that touches them: "Things that are not obvious", "Known limits"
and "Data and licences".

## Always

- Write the failing test before the code, for logic in `src/tools/` and `pipeline/`.
- Keep startup small: a new tool or optional layer loads with `import()` and adds its source only when it is
  first used.
- Read the Data section of `.factory/review-checklist.md` before touching `pipeline/`, a data source, or
  anything about heights and elevations.
- When behaviour changes, update the README section that describes it in the same pull request.
- Add a dated entry to `docs/brain/DECISIONS.md` for a decision that a later session would otherwise make
  again. Append; never rewrite an entry.

## Ask first

- Adding or upgrading a dependency.
- Raising a number in `budget.json`.
- Adding a data source, changing the Overture pin, or changing which optional sources are published.
- Anything that makes the running map call a service it does not call today.

## Never

- Push to `main` or `data`, or merge a pull request.
- Publish anything derived from Tel Aviv layer 513 while that decision is open (README, Roadmap item 2).
- Commit a key, the Ofek service address, a `.dev.vars` file or map data binaries.
- Delete or weaken a test, or raise a budget, to get to green.
