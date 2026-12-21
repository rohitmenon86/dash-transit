# DASH

**DASH Alerts you to Scoot Home**

A lightweight Linux desktop widget and notification daemon that tracks live public transit departures (via the Transitous API) and reminds you after 6 PM when to catch your ride home.

The current notification service runs inside the GNOME Shell extension.

![DASH desktop demo with journey preview, reachable tray departure and station groups in Bonn](docs/screenshots/dash.png)

*Demonstration using example locations in Bonn Poppelsdorf and Beuel.*

A GNOME Shell desktop and panel widget for Ubuntu 20.04 that shows:

1. **Departures from stops near your current location** (nearest stops resolved from your coordinates),
2. **Departures from stops you configure** (favourite stops),
3. **The next connections between two configured stops in both directions** (work → home and home → work).

Data comes from a **MOTIS/Transitous compatible JSON API**, configured through `provider-base-url`, so the widget is not tied to one city. The default instance `https://api.transitous.org/api/v1` was tested with public stops in Bonn, Germany.

## Requirements

| Component                             | Tested version                       |
| --------------------------------------- | ----------------------------------------------------------- |
| Ubuntu                                | 20.04.6 LTS                                               |
| GNOME Shell                           | 3.36.9 (legacy extension API; ESM extensions require 45+) |
| gjs                                   | 1.64.5                                                    |
| libsoup                               | 2.70 (`Soup` 2.4 typelib)                                 |
| GTK (preferences)                     | 3.24                                                      |
| GeoClue (optional, for live location) | geoclue-2.0 2.5.6 + `gir1.2-geoclue-2.0`                  |

Network access to the configured provider is required.

## Installation

```sh
sh install.sh                 # copies the extension, compiles the GSettings schema
# reload the shell: on X11 press Alt+F2 and type "r"; on Wayland log out and back in
gnome-extensions enable public-transport-widget@rohit.local
gnome-extensions prefs public-transport-widget@rohit.local
```

`sh install.sh status` shows the installation state; `sh install.sh uninstall` removes it.

Reloading the shell is required because GNOME Shell 3.36 only discovers extensions at startup.
Enable the extension after the shell reload.

## Configuration

Open DASH's preferences from the gear button or run
`gnome-extensions prefs public-transport-widget@rohit.local`.

1. In Connections, enter and resolve your own Home and Work addresses. You can
   also select preferred stops separately under Stops.
2. Select your current location using GeoClue, a manually resolved address, or
   fixed coordinates. Manual Home or Work selection is independent of GeoClue.
3. Add favourites and choose a central station (optional).
4. Enable evening alerts if desired. This explicitly permits the configured
   provider to receive both address coordinates for the door-to-door plan.

### Public Bonn demonstration

For a quick demonstration with public station coordinates, run:

```sh
sh scripts/apply-bonn-preset.sh
```

This optional script replaces the example Home, Work, fixed-location and favourite
settings with Bonn Beuel Bf and Bonn Hbf, configures Bonn Hbf as the central station
and leaves both evening and rain notifications disabled. Replace the demo locations with your own through
Preferences. Personal configuration belongs in local GSettings.

## Desktop cards

Both cards sit above the wallpaper, behind windows, at the top right of the primary work area.
Change **Desktop card width** (`desktop-width`, 420 logical pixels) and **Desktop margin**
(`desktop-margin`, 32 logical pixels) in General preferences.

* **Journey** uses the saved home and work stops. In automatic mode each refresh compares
  the current location with both stop coordinates. Choose **From home**, **From work**, or
  ⇅ to select a persistent manual origin. Use **Auto** to resume location-based selection.
* **Stations** merges nearby stops and saved favourites by provider ID, then sorts by
  straight-line distance from the active position. Set `home-origin` and `work-origin`
  to address coordinates (latitude,longitude) in Connections preferences. An empty value
  explicitly uses the corresponding configured stop coordinates. The Bonn demonstration uses
  public station coordinates and includes Bonn Hbf. Distances for favourite-only stops
  use provider departure-platform coordinates when available; unknown distances appear last.
* Click a station to expand or collapse its next three non-cancelled departures. The
  service requests at least three departures per stop, even if the configured count is lower.
  When fewer than three usable departures are returned the expanded row reports the count.
* Manual origins request nearby stops around the selected address, independently of GeoClue.
  When GeoClue fails in Auto mode, the location error and both journey choices are visible.
  The Bonn preset resets location to fixed and origin selection to Auto.

## How the widget behaves

* The top bar shows the mode icon, line and countdown from the closest reachable stop.
  From that stop DASH prefers its next confirmed centre-bound service when one is
  reachable, and otherwise chooses its earliest reachable departure. Click it to open
  the same two Ubuntu-coloured cards as on the desktop.
* The cards share a single data service and origin setting. Each view retains its own
  expanded station rows. Use the gear in the station header to open preferences.
* Opening the popup uses current cached data. The refresh controls check for new
  data when each cache is due. Local countdowns tick every 30 seconds.

### Request frequency

Each request type has an independent cache. Duplicate stop IDs share one in-flight
request and the same response. An error is shown explicitly and cached for the same
interval before retrying.

| Operation | Default interval |
| --- | --- |
| Departure data per stop | 120 seconds |
| Home-to-work and work-to-home plan per direction | 600 seconds |
| Nearby stop identities | 600 seconds, or movement above 100 m in GeoClue mode |
| Central station arrival index | 600 seconds |
| Evening journey check | 30 minutes while at work after 18:00 |
| Optional forecast check | 15 minutes while at work after 16:00 |
| Local countdown display | 30 seconds, without API requests |

Both commute directions request six candidates so there are upcoming journeys between
planner refreshes. The display still removes departures that are too close or expired.
The routine planner request budget is approximately 288 requests per continuously
running 24-hour day, plus up to twelve evening checks with the Bonn defaults. Configuration
changes and restarts can initiate extra requests. The [Transitous usage policy](https://transitous.org/api/)
asks clients with over 720 costly routing requests per day or many users to coordinate
with the service. This does not constitute a guaranteed request quota or an assurance
of provider approval.

### Reachable tray departure

The tray compares station distances relative to the selected Home or Work origin,
or the current position in Auto mode. A departure must allow the configured minimum
departure lead and estimated walking time plus a margin. DASH first chooses the
nearest reachable stop with a departure matching the first transit leg of an
upcoming journey to the selected destination. When none match, the tray shows a
reachable nearby departure, preferring centre-bound services if the centre is
relevant to the commute. The accessible tray label identifies general nearby
departures and confirmed journey matches.

General preferences expose the walking estimate: default speed 1.2 m/s, straight-line
distance multiplier 1.3, and one minute of additional margin. The estimate uses the
station distance already available to DASH; real pedestrian routes, barriers and
individual walking speeds can differ. No additional routing API calls are made.
When the origin is unknown, the indicator asks the user to choose one instead of
selecting a faraway stop. The station board retains its existing departure rows.

### Central station grouping

In Stops preferences, search for your central station and select **Set centre**.
The Bonn preset uses Bonn Hbf. One cached arrival-window query matches the actual
trip IDs of vehicles arriving at the hub **after** the displayed boarding departure.
This also catches trips with a different final destination that pass through the hub.
The station distance order is preserved, with departures matching planned first
transit legs grouped under **Toward Home** or **Toward Work**. The centre-bound
group comes next when the earliest-arriving usable journey actually traverses
the centre. This also handles journeys between locations on the same side of
the centre, including services that continue to the hub after the planned
alighting stop. When the selected commute has no usable itinerary, centre
priority is omitted. In Auto mode without a detected direction, the configured
centre remains the general departure priority. Departures from the hub itself
are excluded from the centre-bound group.
The 90-minute configured arrival horizon bounds the hub matches. The search
does not make separate requests for each trip. If the central lookup fails, the
error is shown and centre-bound grouping is omitted.

### Manual addresses

Preferences includes a **Find address** control for Home, Work and Current address.
The address text is transmitted to the configured provider only when Search is activated.
Choose the correct candidate, including its postcode and city, before applying.
Home and Work apply the resulting coordinates and the nearest stop. A preferred
stop can subsequently be selected using the existing stop search. Current address
sets fixed location coordinates and switches the origin to Auto using that fixed
location. Manual latitude and longitude controls remain accessible.

### Minimum departure lead

In General preferences, **Minimum departure lead (min)** defaults to five minutes.
The provider is queried for departures from that time onward, and the widget rechecks
the lead at display time. This applies to every station, expanded station rows, the
panel countdown and scheduled stop-to-stop journey previews. Cancelled departures
are excluded from the station summary and expansion.

### Evening journey notifications

Enable evening alerts in Connections preferences to notify when the selected origin
is Work (manual or automatic). The default alert rules are:

| Setting | Default |
| --- | --- |
| First check (local time) | 18:00 |
| Interval between checks | 30 min |
| Preparation before leaving work | 10 min |
| Maximum door-to-door duration | 35 min |
| Maximum transfers | 1 |
| Requested candidate journeys per check | 6 |

The planner requests a journey from the configured work address coordinates to the home
address coordinates, including walking to, between and from stops. It searches for
departures starting after the preparation period and within one check interval after that
point. The earliest-arriving qualifying journey is selected. If none meets the constraints,
no notification is sent. Cancelled journeys are excluded.
The notification includes the time to leave, first walking leg duration, boarding stop,
line and boarding time, arrival time, total duration, transfers and total walking time.

The first check occurs when Work is selected at or after the configured start hour.
The next check is due after the configured interval. The service persists each check
timestamp and the last notified boarding to avoid repeat checks and notifications when
GNOME Shell restarts. Choosing Home stops checks. The time before the window is computed
in the desktop's local timezone.

**Privacy:** evening alerts are disabled on a fresh install. Enabling them authorizes
sending both configured address coordinates to the configured planner provider.
If the provider changes,
toggle the alert checkbox off and on to authorize the new provider. Invalid or missing
address coordinates and provider failures are reported explicitly.

### Pre-rain commute notifications

Optionally enable **Pre-rain alerts** in Connections preferences. DASH checks the
forecast while Work is selected, including before the evening commute reminder.

| Setting | Default |
| --- | --- |
| First check (local time) | 16:00 |
| Forecast check interval | 15 min |
| Upcoming heavy-rain window | 60 min |
| Heavy rain threshold | 7.5 mm/h equivalent over a 15-minute interval |
| Desired arrival margin before rain | 5 min |

The [Open-Meteo forecast API](https://open-meteo.com/) provides rain and shower
accumulations over the preceding 15 minutes. DASH combines these amounts, computes
an hourly-equivalent intensity and groups consecutive qualifying intervals into
rain episodes. The notification identifies the first upcoming episode. If a
journey can reach home before its forecast start minus the arrival margin, DASH
includes a recommendation with the existing preparation time, duration and
transfer limits. If no qualifying journey can arrive in time, the weather warning
still appears with that information. Overlapping forecast episodes are deduplicated.

Rain alerts are independently opt-in and disabled on a fresh install. Only Home and
Work coordinates rounded to 0.1° (approximately city-level precision) are sent to
the consented weather provider; matching grids are queried once. Journey suggestions
reuse the explicit consent for the Transitous address-based planner. Re-enable rain
alerts if the weather provider changes. Forecasts are estimates for the approximate
locations, require no weather API key on the non-commercial Open-Meteo service and
do not represent an official severe-weather warning or a guarantee of dry travel.

### Vehicle pictograms

DASH includes original PNG icons for a front-facing double-decker bus, pantograph
tram, blue U-Bahn sign, green S-Bahn sign and steam locomotive. The icons can be
regenerated with `python3 scripts/generate-transport-icons.py` (Pillow is required
only for regeneration). No stock preview images are included.

If the provider's raw vehicle classification is incorrect, the General preferences
accept explicit display corrections using `route-id=MODE`, separated by commas.
Rules are scoped to the current provider and do not change the routing data.
The Bonn demo example corrects the regular Stadtbahn 66 route ID
`de-DELFI_de:vrs:66:103_3=SUBWAY`, which was returned as BUS despite the [operator's
published Stadtbahn service](https://www.swb-busundbahn.de/fahrplaene/wiederinbetriebnahme-stadtbahnen/details/so-faehrt-die-linie-66-aktuell/).
Separately identified replacement buses, such as BE66, retain their vehicle mode.
Remove an override if the operator's service or the data source changes.

### Location modes

| `location-mode`     | Behaviour                                                                           |
| --------------------- | ------------------------------------------------------------------------------------- |
| `geoclue` (default) | Asks GeoClue2 for the current position. Requires *Settings → Privacy → Location*. |
| `fixed`             | Uses `fixed-latitude` / `fixed-longitude`.                                          |
| `off`               | Nearby-stops section is disabled.                                                   |

There is **no silent fallback**: if GeoClue is disabled, missing, or does not answer within
`request-timeout-seconds`, the widget shows an explicit error row (`Location: GeoClue did not answer within N s ...`). This matters because GeoClue 2.5.6 blocks indefinitely when
Location services are disabled. The GeoClue call is guarded by an explicit timeout.

## Using another region or provider

Set **Provider base URL** in the preferences to any MOTIS v1 compatible base URL. Stop IDs are
provider specific, so after changing the provider, re-pick your stops through the
*Stops* section of the preferences (search box → *Add to favourites* / *Set as home* /
*Set as work*).

### Verified API contract (`https://api.transitous.org/api/v1`)

| Request                                            | Purpose                                                           | Response fields used                                                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /geocode?text=&type=STOP&limit=&lat=&lon=`    | Stop search (optional coordinate bias)                            | `id`, `name`, `lat`, `lon`                                                                                                                                 |
| `GET /reverse-geocode?place=<lat>,<lon>&type=STOP` | Nearest stops, **nearest first**                                  | `id`, `name`, `lat`, `lon`                                                                                                                                 |
| `GET /stoptimes?stopId=<id>&n=<n>&time=<ISO>`                 | Departures                                                        | `stopTimes[].place.departure`, `routeShortName`, `mode`, `headsign`, `realTime`, `cancelled`, `agencyName`                                                 |
| `GET /plan?fromPlace=&toPlace=&numItineraries=`    | Connections (`fromPlace`/`toPlace` accept a stop id or `lat,lon`) | `itineraries[].startTime`, `endTime`, `duration`, `transfers`, `legs[].mode`, `routeShortName`, `headsign`, `startTime`, `endTime`, `from.name`, `to.name` |

Notes: itinerary-level fields are named `startTime`/`endTime` (not `start`/`end`); `reverse-geocode`
without `type=STOP` returns an address instead of stops; the older `*.transport.rest` endpoints for
Germany (`v6.db.transport.rest`, `v6.vrs.transport.rest`, `v5.db.transport.rest`) did not resolve
in the development environment, and `v6.vbb.transport.rest` covers Berlin/Brandenburg.

## Architecture

| File                           | Responsibility                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------- |
| `extension.js`                 | 3.36 entry point (`init`/`enable`/`disable`), loads the schema, wires service + indicator |
| `prefs.js`                     | GTK3 preferences: provider, intervals, location, stop search, favourites, home/work       |
| `lib/ptwApi.js`                | HTTP client (libsoup 2.4), endpoint wrappers, normalisation, explicit `PtwApiError`       |
| `lib/ptwLocation.js`           | Location modes; non-blocking GeoClue client with timeout                                  |
| `lib/ptwService.js`            | Poll timer, three section tasks, state snapshot, error propagation                        |
| `lib/ptwDesktop.js`, `lib/ptwBoard.js`, `stylesheet.css` | Desktop/popup actors, direction, station distance ordering and styling |
| `lib/ptwAlerts.js`             | Work-context scheduling, door-to-door filtering and notification text |
| `lib/ptwWeather.js`            | Approximate forecasts, rain-episode detection and warning text |
| `lib/ptwIcons.js`, `icons/`    | Original vehicle pictograms and GNOME display helpers |
| `lib/ptwCache.js`              | Expiring request cache and in-flight request coalescing |
| `lib/ptwIndicator.js`          | Panel button embedding the shared cards                                                            |
| `lib/ptwFormat.js`             | Pure formatting/parsing helpers (no GNOME Shell imports)                                  |
| `schemas/…gschema.xml`        | All tunable keys; nothing configurable is hardcoded in JS                                 |
| `scripts/apply-bonn-preset.sh` | Writes the verified Bonn values via `gsettings`                                           |
| `tests/`                       | Offline, live and GUI smoke tests, plus captured API fixtures                             |

## Tests

```sh
glib-compile-schemas --strict --dry-run schemas          # schema validation
gjs tests/test_syntax.js                                 # compile all sources + module exports
gjs tests/test_ptwFormat.js                              # offline, uses tests/fixtures/*.json
gjs tests/test_api_live.js                               # network: API client end to end
PTW_SCHEMA_DIR=/tmp/ptw-schemas-test GSETTINGS_BACKEND=memory \
    gjs tests/test_service_live.js                       # network: real PtwService incl. GeoClue error path
PTW_SCHEMA_DIR=/tmp/ptw-schemas-test GSETTINGS_BACKEND=memory \
    gjs tests/test_weather_live.js                       # network: approximate public weather grid
glib-compile-schemas --strict schemas
gjs tests/test_prefs_build.js                 # GTK: builds the preferences widget tree
```

`tests/run_all.sh` runs the whole suite (compile the schema into `/tmp/ptw-schemas-test` first, see
the script for details).

`tests/fixtures/*.json` are real responses recorded from `https://api.transitous.org/api/v1` on
2026-12-21 for public Bonn stops, so the offline tests do not depend on the network or on the
current time.

### Verification

Development and integration testing used Ubuntu 20.04.6 and GNOME Shell 3.36.9.
Offline fixtures represent transit responses for public stations. Live tests verify
provider calls, station geocoding, planning, cache timing, filtering and GTK
preferences construction. Live Shell checks exercised both cards, the popup,
manual origin switching, departure expansion and isolated notification delivery.

Support on other GNOME Shell versions and successful GeoClue position changes
have not been verified. Newer GNOME Shell versions require a version-specific
extension port. Actual evening alerts depend on the provider timetable and the
selected origin.

## Troubleshooting

* Extension not listed: reload the shell (Alt+F2 → `r` on X11), then
  `gnome-extensions list | grep public-transport`.
* Extension listed but `State: INITIALIZED` and `gnome-extensions enable` has no effect: the global
  master switch `org.gnome.shell disable-user-extensions` is `true`, which blocks every user
  extension regardless of `enabled-extensions`. Check and fix with:
  `gsettings get org.gnome.shell disable-user-extensions` /
  `gsettings set org.gnome.shell disable-user-extensions false`.
* JS errors: on older Ubuntu systems the user journal may be empty; check syslog instead:
  `grep 'gnome-shell\[' /var/log/syslog | tail -30`, or use the *Looking Glass*
  (`Alt+F2` → `lg` → *Extensions*).
* Blank sections with an `Error:` row: the message contains the HTTP status and the response body
  excerpt from the provider.
* `GSettings schema … not found`: run `glib-compile-schemas schemas` (the installer does this).

## Data and attribution

DASH uses [Transitous](https://transitous.org/), a volunteer-operated public transit
service with data provided by the [listed transit data sources](https://transitous.org/sources/).
Routing also uses © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
Please respect the [Transitous API usage policy](https://transitous.org/api/).
The optional weather feature uses forecast data by [Open-Meteo](https://open-meteo.com/),
licensed [CC BY 4.0](https://open-meteo.com/en/license). DASH derives hourly-equivalent
rain intensity from the returned fifteen-minute accumulation values. See the
[Open-Meteo terms for non-commercial API use](https://open-meteo.com/en/terms).
Recorded transit test fixtures are attributed to the same data sources; source-specific
conditions apply to the underlying data.

## Licence

DASH is distributed under the GNU General Public License, version 3 or later
(`GPL-3.0-or-later`). See [LICENSE](LICENSE).
