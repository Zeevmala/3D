#!/usr/bin/env bash
# The gate: what "done" means in this repository. A session runs it before saying that anything passes,
# and CI runs it on every pull request (.github/workflows/ci.yml).
#
#   bash .factory/check.sh              everything
#   bash .factory/check.sh app          test, build, budget
#   bash .factory/check.sh pipeline     the data pipeline's unit tests
#   bash .factory/check.sh test build   any parts, in the order given
#
# It installs nothing: run `npm ci` first, and `pip install -r pipeline/requirements.txt` for the pipeline part.
# It does not draw the map. A pass says that the logic, the types, the build and the startup budget hold.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

usage() {
  echo "usage: bash .factory/check.sh [all | app | pipeline | test | build | budget]..." >&2
  exit 2
}

python_bin() {
  if [ -n "${PYTHON:-}" ]; then echo "$PYTHON"
  elif command -v python >/dev/null 2>&1; then echo python
  else echo python3
  fi
}

need_node_modules() {
  [ -d node_modules ] || { echo "gate: node_modules is missing; run 'npm ci' first" >&2; exit 2; }
}

part_test()     { need_node_modules; npm test; }
part_build()    { need_node_modules; npm run build; }   # tsc, then vite build into dist/
part_budget()   { need_node_modules; npm run budget; }  # reads dist/, so it follows build
part_pipeline() { "$(python_bin)" -m unittest discover -s tests -p "test_*.py" -v; }

# The stop hook (.claude/hooks/gate-on-stop.mjs) runs test, build and budget without bash.
# Keep its APP_PARTS in step with those three parts.
parts=()
for arg in "${@:-all}"; do
  case "$arg" in
    all)      parts+=(test build budget pipeline) ;;
    app)      parts+=(test build budget) ;;
    test|build|budget|pipeline) parts+=("$arg") ;;
    *)        usage ;;
  esac
done

current=""
trap '[ $? -eq 0 ] || echo "gate: FAILED at ${current:-start}" >&2' EXIT

for current in "${parts[@]}"; do
  echo "== gate: $current"
  "part_$current"
done

echo "gate: passed (${parts[*]})"
