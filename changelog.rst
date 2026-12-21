Changelog
=========

All notable changes to the Public Transport Widget are documented here.

Unreleased
----------

* Station grouping and tray recommendations now use the selected commute itinerary.
  The nearest reachable stop serving a confirmed journey takes precedence, and
  central-station priority applies when the earliest-arriving journey traverses it.
  Journeys on the same side of the centre retain destination-specific priority.

* Tray selection now uses the nearest reachable stop, with centre-bound departures
  preferred at that stop. Configurable walking estimates and margin exclude
  departures that are too soon to reach without additional network requests.
* Added optional pre-rain commute alerts from 16:00, with approximate-location
  Open-Meteo forecasts, configurable intensity and arrival deadline, duplicate
  suppression, and walking-inclusive journey recommendations.
* Added original front-facing double-decker, tram, blue U, green S and steam
  locomotive icons, including their reproducible generator.
* Added provider-scoped vehicle-mode display corrections. The Bonn demonstration
  corrects regular Stadtbahn 66 without changing the raw routing data.
* First public source release under GPL-3.0-or-later, with public station examples,
  provider attribution and project contact URL.
* Added independent request caches: departures two minutes, journeys and nearby stop
  search ten minutes, central arrivals ten minutes. Local countdown updates do not
  issue network requests. Duplicate nearby and favourite stop queries are coalesced.
* Added Ubuntu-inspired colours, transport pictograms and central-station priority
  based on trip IDs and future arrival times within a configurable search window.
* Added manual Home, Work and Current address search with explicit result selection.
* Display name changed to DASH while preserving the installed extension ID.
* Added configurable minimum departure lead (five minutes by default). Future stop-time
  queries and both card views exclude departures earlier than the configured lead.
* Added optional evening Work-to-Home notifications using address-to-address journey
  planning and configurable start time, check interval, preparation time, duration and
  transfer limit. Check and notification state are persisted. Address routing requires
  explicit consent to the provider.
* The panel opens the same journey and stations cards as the desktop.
* Home or Work selection changes nearby search and distance order in both views. The
  origin is saved, with optional address coordinates and an Auto control.
* Expand stations to see their next three available departures. Added Bonn Hbf to the
  Bonn preset.


* Added desktop journey and station cards with refresh, direction swap and selection
  by proximity to the configured stops. An unknown origin shows both journey options.
* Added desktop-width and desktop-margin preferences. Connections use the configured
  location source even when nearby departures are hidden.
* Clear disabled sections on refresh and cancel timed-out location requests.

0.1.0 (2026-12-21)
------------------

Added
^^^^^

* GNOME Shell 3.36 panel widget showing nearby departures, favourite-stop departures
  and connections between a home and a work stop in both directions.
* MOTIS/Transitous compatible API client (``lib/ptwApi.js``) with configurable
  ``provider-base-url``; verified against ``https://api.transitous.org/api/v1``.
* Location resolution with three explicit modes (``geoclue``, ``fixed``, ``off``);
  the GeoClue request is guarded by ``request-timeout-seconds`` because GeoClue 2.5.6
  blocks indefinitely when location services are disabled.
* GTK3 preferences (``prefs.js``): provider settings, refresh/timeout/count limits,
  location mode and coordinates, stop search with coordinate bias, favourite stops,
  home/work stops.
* GSettings schema ``org.gnome.shell.extensions.public-transport-widget`` containing
  every tunable value; no thresholds, endpoints or counts are hardcoded in JavaScript.
* ``install.sh`` (install / uninstall / status) and ``scripts/apply-bonn-preset.sh``
  with verified Bonn (NRW) stop IDs for the home and work addresses.
* Tests: offline fixture-based formatting tests, syntax/export checks, live API client
  test, live ``PtwService`` integration test (including the GeoClue error path) and a
  GTK smoke test for the preferences widget.

Notes
^^^^^

* Errors from the provider, GeoClue and configuration are surfaced as visible ``Error:``
  rows; no section silently falls back to other data, coordinates or modes.
* Not verified: rendering inside a running GNOME Shell, and the success path of GeoClue
  (location services are disabled on the development machine).
