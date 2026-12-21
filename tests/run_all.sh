#!/bin/sh
# Run the full test suite. Must be executed from the repository root.
#
# Offline tests need no network; the live tests query the configured provider
# (https://api.transitous.org/api/v1) and therefore need network access.
# The prefs smoke test needs a display (DISPLAY=:0 on X11 or a Wayland session).
set -eu

if [ ! -f metadata.json ] || [ ! -d lib ]; then
    echo "Run this script from the repository root." >&2
    exit 2
fi

SCHEMA_DIR="${PTW_SCHEMA_DIR:-/tmp/ptw-schemas-test}"
mkdir -p "${SCHEMA_DIR}"
cp -f schemas/*.xml "${SCHEMA_DIR}/"

echo "== 1. schema validation =="
glib-compile-schemas --strict --dry-run schemas
echo "ok"
glib-compile-schemas --strict --targetdir="${SCHEMA_DIR}" "${SCHEMA_DIR}"

echo
echo "== 2. syntax and exports =="
gjs tests/test_syntax.js

echo
echo "== 3. offline formatting/normalisation tests =="
gjs tests/test_ptwFormat.js

echo
echo "== 4. shell script syntax =="
sh -n install.sh
sh -n scripts/apply-bonn-preset.sh
sh -n tests/run_all.sh
echo "ok"

echo
echo "== 5. live API client test =="
gjs tests/test_api_live.js

echo
echo "== 6. live service integration test =="
PTW_SCHEMA_DIR="${SCHEMA_DIR}" GSETTINGS_BACKEND=memory gjs tests/test_service_live.js

echo
echo "== 7. live approximate-weather check =="
PTW_SCHEMA_DIR="${SCHEMA_DIR}" GSETTINGS_BACKEND=memory gjs tests/test_weather_live.js

echo
echo "== 8. preferences widget build =="
if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    gjs tests/test_prefs_build.js
else
    echo "skipped: no DISPLAY/WAYLAND_DISPLAY set"
fi

echo
echo "All test groups completed."
