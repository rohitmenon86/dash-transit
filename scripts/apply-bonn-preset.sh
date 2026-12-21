#!/bin/sh
# Apply the Bonn preset to the installed Public Transport Widget.
#
# Public demonstration using Bonn Hbf and Bonn Beuel Bf.
# The coordinates represent public stations, not residential/work addresses.
# This script changes DASH settings; select your own addresses in Preferences.
#
# Run this as the desktop user (dconf needs the user's session bus), after
# ./install.sh. Nothing is set silently: every key is written explicitly and
# printed below.
set -eu

UUID="public-transport-widget@rohit.local"
SCHEMA_ID="org.gnome.shell.extensions.public-transport-widget"
SCHEMA_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}/schemas"

if [ ! -f "${SCHEMA_DIR}/gschemas.compiled" ]; then
    echo "Schema not found in ${SCHEMA_DIR}; run ./install.sh first." >&2
    exit 1
fi

set_key() {
    gsettings --schemadir "${SCHEMA_DIR}" set "${SCHEMA_ID}" "$1" "$2"
    printf '  %-28s = %s\n' "$1" "$2"
}

echo "Applying Bonn preset to ${SCHEMA_ID}:"

set_key provider-base-url "'https://api.transitous.org/api/v1'"
set_key refresh-interval-seconds 120
set_key journey-refresh-interval-seconds 600
set_key nearby-refresh-interval-seconds 600
set_key nearby-movement-metres 100
set_key display-refresh-interval-seconds 30
set_key priority-arrival-refresh-seconds 600
set_key priority-arrival-window-minutes 90
set_key route-mode-overrides "['https://api.transitous.org/api/v1|de-DELFI_de:vrs:66:103_3|SUBWAY']"
set_key priority-stop "'Centre|Bonn Hbf|at-Railway-Current-Reference-Data-2027_de:05314:61101:7:71'"
set_key request-timeout-seconds 15
set_key departures-per-stop 5
set_key minimum-departure-minutes 5
set_key connections-per-pair 6
set_key nearby-stops-count 3
set_key show-nearby-departures true
set_key show-favourite-departures true
set_key show-connections true

# Example endpoints at two public stations. This demo leaves alerts disabled.
set_key home-address "'Demo: Bonn Beuel Bf'"
set_key work-address "'Demo: Bonn Hbf'"
set_key home-origin "'50.738205,7.1278625'"
set_key work-origin "'50.731956,7.0973644'"
set_key station-origin "'auto'"
set_key location-mode "'fixed'"
set_key fixed-address "'Demo: Bonn Hbf'"
set_key fixed-latitude 50.731956
set_key fixed-longitude 7.0973644
set_key geoclue-accuracy "'neighborhood'"
set_key geoclue-desktop-id "'org.gnome.Shell'"

set_key home-stop "'Home|Bonn Beuel Bf|at-Railway-Current-Reference-Data-2027_de:05314:65101:7:71'"
set_key work-stop "'Work|Bonn Hbf|at-Railway-Current-Reference-Data-2027_de:05314:61101:7:71'"
set_key favourite-stops "['Bonn Beuel Bf|Bonn Beuel Bf|at-Railway-Current-Reference-Data-2027_de:05314:65101:7:71', 'Bonn Hbf|Bonn Hbf|at-Railway-Current-Reference-Data-2027_de:05314:61101:7:71']"
set_key alert-enabled false
set_key weather-enabled false

echo
echo "Demo configured. Open DASH preferences to select your own addresses and enable alerts."
