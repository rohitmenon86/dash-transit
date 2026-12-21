/*
 * Preferences dialog for the Public Transport Widget.
 *
 * Ubuntu 20.04 ships GTK 3.24 (no libadwaita), so this uses plain GTK3.
 */

imports.gi.versions.Gtk = '3.0';

const Gio = imports.gi.Gio;
const Gtk = imports.gi.Gtk;

const ExtensionUtils = imports.misc.extensionUtils;
const Me = ExtensionUtils.getCurrentExtension();

imports.searchPath.unshift(Me.dir.get_child('lib').get_path());

const PtwApi = imports.ptwApi;
const PtwFormat = imports.ptwFormat;

const SCHEMA_ID = 'org.gnome.shell.extensions.public-transport-widget';

/** Selectable GeoClue accuracy levels: [setting value, label]. */
const ACCURACY_CHOICES = [
  ['country', 'Country'],
  ['city', 'City'],
  ['neighborhood', 'Neighborhood'],
  ['street', 'Street'],
  ['exact', 'Exact'],
];

/** Selectable location modes: [setting value, label]. */
const LOCATION_MODES = [
  ['geoclue', 'GeoClue (current location)'],
  ['fixed', 'Fixed coordinates'],
  ['off', 'Off'],
];

/**
 * Load the extension settings schema from schemas/.
 * @returns {Gio.Settings} Settings object.
 * @throws {Error} When the schema is missing or not compiled.
 */
function loadSettings() {
  const schemaDir = Me.dir.get_child('schemas').get_path();
  const source = Gio.SettingsSchemaSource.new_from_directory(
    schemaDir, Gio.SettingsSchemaSource.get_default(), false);
  const schema = source.lookup(SCHEMA_ID, false);

  if (!schema) {
    throw new Error('GSettings schema ' + SCHEMA_ID + ' not found in ' + schemaDir +
      ' (run: glib-compile-schemas ' + schemaDir + ')');
  }

  return new Gio.Settings({ settings_schema: schema });
}

/**
 * Preference widgets.
 */
var PtwPrefsPage = class PtwPrefsPage {
  /**
   * @param {Gio.Settings} settings Extension settings.
   */
  constructor(settings) {
    this._settings = settings;
    this._results = [];
    this._searchStatus = null;
    this._resultsCombo = null;

    this.box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 12,
      margin_top: 12,
      margin_bottom: 12,
      margin_start: 12,
      margin_end: 12,
    });

    this._buildGeneralSection();
    this._buildLocationSection();
    this._buildStopSection();
    this._buildConnectionSection();

    const hint = new Gtk.Label({
      label: 'Changes are picked up by the extension immediately.',
      xalign: 0,
      wrap: true,
    });
    this.box.add(hint);
  }

  /**
   * Create a titled frame and return its content box.
   * @param {string} title Section title.
   * @returns {Gtk.Box} Content box.
   */
  _section(title) {
    const frame = new Gtk.Frame({ label: title, margin_bottom: 6 });
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
      margin_top: 8,
      margin_bottom: 8,
      margin_start: 10,
      margin_end: 10,
    });
    frame.add(box);
    this.box.add(frame);
    return box;
  }

  /**
   * Add a labelled row to a section.
   * @param {Gtk.Box} parent Section box.
   * @param {string} labelText Row label.
   * @param {Gtk.Widget} widget Widget placed on the right.
   * @returns {Gtk.Box} The created row.
   */
  _row(parent, labelText, widget) {
    const row = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 12 });
    const label = new Gtk.Label({ label: labelText, xalign: 0, hexpand: true });
    row.add(label);
    row.add(widget);
    parent.add(row);
    return row;
  }

  /**
   * Add a checkbox bound to a boolean key.
   * @param {Gtk.Box} parent Section box.
   * @param {string} labelText Checkbox label.
   * @param {string} key GSettings key.
   * @returns {Gtk.CheckButton} The checkbox.
   */
  _check(parent, labelText, key) {
    const check = new Gtk.CheckButton({ label: labelText });
    this._settings.bind(key, check, 'active', Gio.SettingsBindFlags.DEFAULT);
    parent.add(check);
    return check;
  }

  /**
   * Create a spin button for an integer key and wire it manually
   * (manual wiring avoids implicit int/double conversion in g_settings_bind).
   * @param {Gtk.Box} parent Section box.
   * @param {string} labelText Row label.
   * @param {string} key GSettings key.
   * @param {number} min Minimum value.
   * @param {number} max Maximum value.
   * @param {number} step Step increment.
   * @returns {Gtk.SpinButton} The spin button.
   */
  _intSpin(parent, labelText, key, min, max, step) {
    const spin = new Gtk.SpinButton({
      adjustment: new Gtk.Adjustment({
        lower: min,
        upper: max,
        step_increment: step,
        page_increment: step * 5,
      }),
      digits: 0,
      numeric: true,
      valign: Gtk.Align.CENTER,
    });
    spin.set_value(this._settings.get_int(key));
    spin.connect('value-changed', () => {
      const value = Math.round(spin.get_value());
      if (this._settings.get_int(key) !== value)
        this._settings.set_int(key, value);
    });

    this._row(parent, labelText, spin);
    return spin;
  }

  /**
   * Create a spin button for a double key.
   * @param {Gtk.Box} parent Section box.
   * @param {string} labelText Row label.
   * @param {string} key GSettings key.
   * @param {number} min Minimum value.
   * @param {number} max Maximum value.
   * @param {number} step Step increment.
   * @param {number} digits Number of decimal digits.
   * @returns {Gtk.SpinButton} The spin button.
   */
  _doubleSpin(parent, labelText, key, min, max, step, digits) {
    const spin = new Gtk.SpinButton({
      adjustment: new Gtk.Adjustment({
        lower: min,
        upper: max,
        step_increment: step,
        page_increment: step * 100,
      }),
      digits: digits,
      numeric: true,
      valign: Gtk.Align.CENTER,
    });
    spin.set_value(this._settings.get_double(key));
    spin.connect('value-changed', () => {
      const value = spin.get_value();
      if (this._settings.get_double(key) !== value)
        this._settings.set_double(key, value);
    });

    this._row(parent, labelText, spin);
    return spin;
  }

  /**
   * Create a text entry that commits on Enter or focus loss.
   * @param {Gtk.Box} parent Section box.
   * @param {string} labelText Row label.
   * @param {string} key GSettings key.
   * @returns {Gtk.Entry} The entry.
   */
  _textEntry(parent, labelText, key) {
    const entry = new Gtk.Entry({ hexpand: true });
    entry.set_text(this._settings.get_string(key));

    const commit = () => {
      const text = entry.get_text();
      if (this._settings.get_string(key) !== text)
        this._settings.set_string(key, text);
    };
    entry.connect('activate', commit);
    entry.connect('focus-out-event', () => {
      commit();
      return false;
    });

    this._row(parent, labelText, entry);
    return entry;
  }

  /**
   * Create a combo box for a string key.
   * @param {Gtk.Box} parent Section box.
   * @param {string} labelText Row label.
   * @param {string} key GSettings key.
   * @param {Array<Array<string>>} choices Pairs of [value, label].
   * @returns {Gtk.ComboBoxText} The combo box.
   */
  _combo(parent, labelText, key, choices) {
    const combo = new Gtk.ComboBoxText();
    choices.forEach(choice => combo.append(choice[0], choice[1]));

    const current = this._settings.get_string(key);
    if (!combo.set_active_id(current) && current) {
      // Show unexpected values instead of silently replacing them.
      combo.append(current, current + ' (unknown)');
      combo.set_active_id(current);
    }

    combo.connect('changed', () => {
      const value = combo.get_active_id();
      if (value && this._settings.get_string(key) !== value)
        this._settings.set_string(key, value);
    });

    this._row(parent, labelText, combo);
    return combo;
  }

  /**
   * Build the general settings section.
   * @returns {void}
   */
  _buildGeneralSection() {
    const section = this._section('General');

    this._textEntry(section, 'Provider base URL', 'provider-base-url');
    this._intSpin(section, 'Desktop card width', 'desktop-width', 340, 800, 10);
    this._intSpin(section, 'Desktop margin', 'desktop-margin', 0, 120, 4);
    this._intSpin(section, 'Countdown update (s)', 'display-refresh-interval-seconds', 15, 60, 15);
    this._intSpin(section, 'Central arrivals refresh (s)', 'priority-arrival-refresh-seconds', 300, 3600, 60);
    this._intSpin(section, 'Central arrival window (min)', 'priority-arrival-window-minutes', 30, 180, 15);
    this._intSpin(section, 'Station refresh (s)', 'refresh-interval-seconds', 15, 3600, 15);
    this._intSpin(section, 'Journey refresh (s)', 'journey-refresh-interval-seconds', 300, 3600, 60);
    this._intSpin(section, 'Nearby search refresh (s)', 'nearby-refresh-interval-seconds', 60, 3600, 60);
    this._intSpin(section, 'Nearby movement threshold (m)', 'nearby-movement-metres', 0, 1000, 25);
    section.add(Gtk.LinkButton.new_with_label('https://transitous.org/sources/', 'Transitous data sources and attribution'));
    section.add(Gtk.LinkButton.new_with_label('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors'));
    this._intSpin(section, 'Request timeout (s)', 'request-timeout-seconds', 3, 60, 1);
    this._buildModeOverrides(section);
    this._doubleSpin(section, 'Tray walking speed (m/s)', 'tray-walking-speed', 0.3, 3.0, 0.1, 1);
    this._doubleSpin(section, 'Tray walking distance factor', 'tray-walking-distance-factor', 1.0, 3.0, 0.1, 1);
    this._intSpin(section, 'Tray walking margin (min)', 'tray-walking-buffer-minutes', 0, 15, 1);
    this._intSpin(section, 'Minimum departure lead (min)', 'minimum-departure-minutes', 0, 60, 1);
    this._intSpin(section, 'Departures per stop', 'departures-per-stop', 1, 20, 1);
    this._intSpin(section, 'Nearby stops', 'nearby-stops-count', 1, 5, 1);

    this._check(section, 'Show departures near the current location', 'show-nearby-departures');
    this._check(section, 'Show departures of favourite stops', 'show-favourite-departures');
    this._check(section, 'Show connections', 'show-connections');
  }

  /**
   * Edit route-specific display corrections for the current transport provider.
   * @param {Gtk.Box} section General preferences.
   */
  _buildModeOverrides(section) {
    const entry = new Gtk.Entry({ hexpand: true, placeholder_text: 'route-id=SUBWAY' });
    const status = new Gtk.Label({ label: '', xalign: 0, wrap: true });
    const load = () => {
      const provider = this._settings.get_string('provider-base-url');
      entry.set_text(this._settings.get_strv('route-mode-overrides')
        .map(rule => rule.split('|')).filter(parts => parts.length === 3 && parts[0] === provider)
        .map(parts => parts[1] + '=' + parts[2]).join(', '));
    };
    load();
    this._settings.connect('changed::provider-base-url', load);
    const commit = () => {
      const provider = this._settings.get_string('provider-base-url');
      const rules = this._settings.get_strv('route-mode-overrides')
        .filter(rule => rule.split('|')[0] !== provider);
      for (const item of entry.get_text().split(',').map(part => part.trim()).filter(Boolean)) {
        const [id, mode] = item.split('=');
        if (!id || !mode || !Object.prototype.hasOwnProperty.call(PtwFormat.MODE_LABELS, mode.trim())) {
          status.set_text('Use route-id=MODE, for example route-id=SUBWAY. No changes applied.');
          return;
        }
        rules.push(provider + '|' + id.trim() + '|' + mode.trim());
      }
      this._settings.set_strv('route-mode-overrides', rules);
      status.set_text('Vehicle display corrections saved.');
    };
    entry.connect('activate', commit);
    const apply = new Gtk.Button({ label: 'Apply' });
    apply.connect('clicked', commit);
    const row = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
    row.add(entry);
    row.add(apply);
    this._row(section, 'Vehicle mode overrides', row);
    section.add(status);
  }

  /**
   * Build the location settings section.
   * @returns {void}
   */
  _buildLocationSection() {
    const section = this._section('Location');

    const mode = this._combo(section, 'Location source', 'location-mode', LOCATION_MODES);
    const latitude = this._doubleSpin(section, 'Fixed latitude', 'fixed-latitude', -90, 90, 0.0001, 5);
    const longitude = this._doubleSpin(section, 'Fixed longitude', 'fixed-longitude', -180, 180, 0.0001, 5);
    this._addressLookup(section, 'fixed', 'Current address', result => {
      latitude.set_value(result.latitude);
      longitude.set_value(result.longitude);
      mode.set_active_id('fixed');
    });
    this._combo(section, 'GeoClue accuracy', 'geoclue-accuracy', ACCURACY_CHOICES);
    this._textEntry(section, 'GeoClue desktop id', 'geoclue-desktop-id');

    const note = new Gtk.Label({
      label: 'GeoClue requires "Settings -> Privacy -> Location" to be enabled. ' +
        'If GeoClue is unavailable or times out, the widget shows an explicit error; ' +
        'it never switches to the fixed coordinates on its own.',
      xalign: 0,
      wrap: true,
    });
    section.add(note);
  }

  /**
   * Build the stop search and favourites section.
   * @returns {void}
   */
  _buildStopSection() {
    const section = this._section('Stops');

    const searchRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
    this._searchEntry = new Gtk.Entry({
      hexpand: true,
      placeholder_text: 'Stop name, e.g. Bonn Kaufmannstr.',
    });
    this._searchEntry.connect('activate', () => this._doSearch());

    const searchButton = new Gtk.Button({ label: 'Search' });
    searchButton.connect('clicked', () => this._doSearch());

    searchRow.add(this._searchEntry);
    searchRow.add(searchButton);
    section.add(searchRow);

    this._resultsCombo = new Gtk.ComboBoxText();
    this._resultsCombo.set_sensitive(false);
    section.add(this._resultsCombo);

    const actionRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
    const actions = [
      ['Add to favourites', 'favourite'],
      ['Set as home', 'home'],
      ['Set as work', 'work'],
      ['Set centre', 'priority'],
    ];
    actions.forEach(action => {
      const button = new Gtk.Button({ label: action[0] });
      button.connect('clicked', () => this._applyResult(action[1]));
      actionRow.add(button);
    });
    section.add(actionRow);

    this._searchStatus = new Gtk.Label({ label: '', xalign: 0, wrap: true });
    section.add(this._searchStatus);

    const priorityLabel = new Gtk.Label({ xalign: 0, hexpand: true, wrap: true });
    const refreshPriority = () => {
      const centre = PtwFormat.parseStopSpec(this._settings.get_string('priority-stop'));
      priorityLabel.set_text(centre ? centre.name : 'Not configured (use Set centre above)');
    };
    this._endpointRow(section, 'Central station', priorityLabel, 'priority-stop');
    this._settings.connect('changed::priority-stop', refreshPriority);
    refreshPriority();

    const favouriteTitle = new Gtk.Label({ label: 'Favourite stops', xalign: 0 });
    section.add(favouriteTitle);

    this._favouritesBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
    section.add(this._favouritesBox);

    this._settings.connect('changed::favourite-stops', () => this._refreshFavouritesList());
    this._refreshFavouritesList();
  }

  /**
   * Build the connection (home/work) section.
   * @returns {void}
   */
  _buildConnectionSection() {
    const section = this._section('Connections');
    this._intSpin(section, 'Connections per direction', 'connections-per-pair', 1, 6, 1);

    this._homeLabel = new Gtk.Label({ xalign: 0, hexpand: true, wrap: true });
    this._workLabel = new Gtk.Label({ xalign: 0, hexpand: true, wrap: true });

    this._endpointRow(section, 'Home stop', this._homeLabel, 'home-stop');
    this._endpointRow(section, 'Work stop', this._workLabel, 'work-stop');
    const home = this._textEntry(section, 'Home origin (lat,lon)', 'home-origin');
    const work = this._textEntry(section, 'Work origin (lat,lon)', 'work-origin');
    this._addressLookup(section, 'home', 'Home address', result =>
      home.set_text(result.latitude + ',' + result.longitude));
    this._addressLookup(section, 'work', 'Work address', result =>
      work.set_text(result.latitude + ',' + result.longitude));

    this._buildAlertControls(section);
    this._buildWeatherControls(section);

    this._settings.connect('changed::home-stop', () => this._refreshEndpoints());
    this._settings.connect('changed::work-stop', () => this._refreshEndpoints());
    this._refreshEndpoints();
  }

  /**
   * Resolve a typed address through the configured provider and require the
   * user to select a result before changing location settings.
   * @param {Gtk.Box} section Preference section.
   * @param {string} kind "home", "work" or "fixed".
   * @param {string} label Address field label.
   * @param {function(Object): void} applied Update visible coordinate controls.
   */
  _addressLookup(section, kind, label, applied) {
    const row = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
    const entry = new Gtk.Entry({
      text: this._settings.get_string(kind + '-address'),
      placeholder_text: 'Street, house number, city',
      hexpand: true,
    });
    const search = new Gtk.Button({ label: 'Find address' });
    row.add(entry);
    row.add(search);
    this._row(section, label, row);

    const results = new Gtk.ComboBoxText({ hexpand: true, sensitive: false });
    const use = new Gtk.Button({
      label: kind === 'fixed' ? 'Use current address' : 'Use address and nearest stop',
      sensitive: false,
    });
    const choices = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
    choices.add(results);
    choices.add(use);
    section.add(choices);
    const status = new Gtk.Label({ label: 'Search sends the entered address to the configured provider.', xalign: 0, wrap: true });
    section.add(status);
    let candidates = [];
    const makeClient = () => new PtwApi.PtwApiClient(
      this._settings.get_string('provider-base-url'), this._settings.get_int('request-timeout-seconds'));

    // The address is sent only after the user activates Search. Selection
    // remains explicit because street names can be ambiguous across cities.
    const lookup = () => {
      const text = entry.get_text().trim();
      if (!text) {
        status.set_text('Enter a street address first.');
        return;
      }
      entry.set_sensitive(false);
      search.set_sensitive(false);
      use.set_sensitive(false);
      results.remove_all();
      results.set_sensitive(false);
      status.set_text('Searching…');
      let api;
      try {
        api = makeClient();
      } catch (error) {
        status.set_text('Search failed: ' + error.message);
        entry.set_sensitive(true);
        search.set_sensitive(true);
        return;
      }
      api.geocodeAddress(text, 8, (error, addresses) => {
        api.destroy();
        entry.set_sensitive(true);
        search.set_sensitive(true);
        if (error || !addresses.length) {
          status.set_text(error ? 'Address search failed: ' + error.message : 'No matching address found.');
          return;
        }
        candidates = addresses;
        candidates.forEach((address, index) => results.append(String(index), address.name));
        results.set_active(0);
        results.set_sensitive(true);
        use.set_sensitive(true);
        status.set_text('Select the correct street, postcode and city before applying.');
      });
    };
    search.connect('clicked', lookup);
    entry.connect('activate', lookup);
    entry.connect('changed', () => {
      candidates = [];
      results.remove_all();
      results.set_sensitive(false);
      use.set_sensitive(false);
    });

    use.connect('clicked', () => {
      const selected = candidates[results.get_active()];
      if (!selected)
        return;
      const commit = stop => {
        // Batch all settings so the service sees a consistent new origin.
        const settings = loadSettings();
        settings.delay();
        settings.set_string(kind + '-address', selected.name);
        if (kind === 'fixed') {
          settings.set_double('fixed-latitude', selected.latitude);
          settings.set_double('fixed-longitude', selected.longitude);
          settings.set_string('location-mode', 'fixed');
          settings.set_string('station-origin', 'auto');
        } else {
          settings.set_string(kind + '-origin', selected.latitude + ',' + selected.longitude);
          settings.set_string(kind + '-stop', PtwFormat.formatStopSpec(
            kind === 'home' ? 'Home' : 'Work', stop.name, stop.id));
        }
        settings.apply();
        applied(selected);
        entry.set_text(selected.name);
        status.set_text(stop ? 'Saved address and nearest stop: ' + stop.name : 'Saved fixed current location.');
      };
      if (kind === 'fixed') {
        commit(null);
        return;
      }
      let api;
      try {
        api = makeClient();
      } catch (error) {
        status.set_text('Nearest stop lookup failed: ' + error.message);
        return;
      }
      use.set_sensitive(false);
      search.set_sensitive(false);
      entry.set_sensitive(false);
      results.set_sensitive(false);
      api.reverseGeocode(selected.latitude, selected.longitude, 1, (error, stops) => {
        api.destroy();
        search.set_sensitive(true);
        entry.set_sensitive(true);
        results.set_sensitive(true);
        if (error || !stops.length) {
          use.set_sensitive(true);
          status.set_text(error ? 'Nearest stop lookup failed: ' + error.message : 'No stop near the selected address.');
          return;
        }
        commit(stops[0]);
      });
    });
  }

  /**
   * Configure evening commute notifications and explicit provider consent.
   * @param {Gtk.Box} section Connections preferences.
   */
  _buildAlertControls(section) {
    const enable = new Gtk.CheckButton({
      label: 'Evening alerts (send both address coordinates to the configured provider)',
      active: this._settings.get_boolean('alert-enabled'),
    });
    enable.connect('toggled', () => {
      const active = enable.get_active();
      if (active) {
        this._settings.set_string('alert-consented-provider', this._settings.get_string('provider-base-url'));
        this._settings.set_double('alert-last-check', 0);
      }
      this._settings.set_boolean('alert-enabled', active);
    });
    section.add(enable);
    this._intSpin(section, 'Alert start hour (local)', 'alert-start-hour', 0, 23, 1);
    this._intSpin(section, 'Alert check interval (min)', 'alert-interval-minutes', 5, 120, 5);
    this._intSpin(section, 'Time to get ready (min)', 'alert-ready-minutes', 0, 60, 1);
    this._intSpin(section, 'Maximum journey (min)', 'alert-max-duration-minutes', 5, 180, 5);
    this._intSpin(section, 'Maximum transfers', 'alert-max-transfers', 0, 6, 1);
    this._intSpin(section, 'Candidate journeys', 'alert-search-count', 1, 12, 1);
    section.add(new Gtk.Label({
      label: 'Alerts check when Work is selected. If you change providers, turn alerts off and on to approve sending the address coordinates to the new provider.',
      xalign: 0, wrap: true,
    }));
  }

  /**
   * Configure approximate-location weather alerts and provider consent.
   * @param {Gtk.Box} section Connections preferences.
   */
  _buildWeatherControls(section) {
    const enable = new Gtk.CheckButton({
      label: 'Pre-rain alerts (send approximate Home and Work locations to the weather provider)',
      active: this._settings.get_boolean('weather-enabled'),
    });
    enable.connect('toggled', () => {
      const active = enable.get_active();
      if (active) {
        this._settings.set_string('weather-consented-provider', this._settings.get_string('weather-provider-url'));
        this._settings.set_double('weather-last-check', 0);
      }
      this._settings.set_boolean('weather-enabled', active);
    });
    section.add(enable);
    this._textEntry(section, 'Weather provider URL', 'weather-provider-url');
    this._intSpin(section, 'Rain alert start hour', 'weather-start-hour', 0, 23, 1);
    this._intSpin(section, 'Rain check interval (min)', 'weather-check-interval-minutes', 5, 120, 5);
    this._intSpin(section, 'Rain warning lookahead (min)', 'weather-lookahead-minutes', 15, 180, 15);
    this._doubleSpin(section, 'Heavy rain threshold (mm/h equivalent)', 'weather-heavy-rain-rate', 0.5, 100, 0.5, 1);
    this._intSpin(section, 'Arrive before rain (min)', 'weather-arrival-buffer-minutes', 0, 30, 1);
    section.add(new Gtk.Label({
      label: 'Forecasts use coordinates rounded to 0.1°. Rain alerts are independent of evening alerts. Journey suggestions use the authorized commute provider and existing trip constraints. Re-enable rain alerts after changing weather provider.',
      xalign: 0, wrap: true,
    }));
    section.add(Gtk.LinkButton.new_with_label('https://open-meteo.com/', 'Weather data by Open-Meteo (CC BY 4.0)'));
  }

  /**
   * Add a row showing an endpoint with a Clear button.
   * @param {Gtk.Box} parent Section box.
   * @param {string} labelText Row label.
   * @param {Gtk.Label} valueLabel Label showing the endpoint.
   * @param {string} key GSettings key.
   * @returns {void}
   */
  _endpointRow(parent, labelText, valueLabel, key) {
    const clear = new Gtk.Button({ label: 'Clear', valign: Gtk.Align.CENTER });
    clear.connect('clicked', () => this._settings.set_string(key, ''));

    const row = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 12 });
    row.add(new Gtk.Label({ label: labelText, xalign: 0 }));
    row.add(valueLabel);
    row.add(clear);
    parent.add(row);
  }

  /**
   * Refresh the home/work endpoint labels.
   * @returns {void}
   */
  _refreshEndpoints() {
    const render = key => {
      const parsed = PtwFormat.parseStopSpec(this._settings.get_string(key));
      if (!parsed)
        return 'not configured (use "Set as home"/"Set as work" above)';
      return parsed.name + '  [' + parsed.id + ']';
    };

    this._homeLabel.set_text(render('home-stop'));
    this._workLabel.set_text(render('work-stop'));
  }

  /**
   * Rebuild the list of configured favourite stops.
   * @returns {void}
   */
  _refreshFavouritesList() {
    this._favouritesBox.get_children().forEach(child => this._favouritesBox.remove(child));

    const specs = this._settings.get_strv('favourite-stops');
    if (!specs.length) {
      this._favouritesBox.add(new Gtk.Label({
        label: 'No favourite stops configured.',
        xalign: 0,
      }));
    } else {
      specs.forEach((spec, index) => {
        const parsed = PtwFormat.parseStopSpec(spec);
        const text = parsed
          ? parsed.name + '  [' + parsed.id + ']'
          : 'invalid entry: ' + spec;

        const row = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
        row.add(new Gtk.Label({ label: text, xalign: 0, hexpand: true }));

        const remove = new Gtk.Button({ label: 'Remove' });
        remove.connect('clicked', () => {
          const current = this._settings.get_strv('favourite-stops');
          current.splice(index, 1);
          this._settings.set_strv('favourite-stops', current);
        });
        row.add(remove);
        this._favouritesBox.add(row);
      });
    }

    this._favouritesBox.show_all();
  }

  /**
   * Search the provider for stops and fill the result combo box.
   * @returns {void}
   */
  _doSearch() {
    const text = this._searchEntry.get_text().trim();
    if (!text) {
      this._searchStatus.set_text('Enter a stop name first.');
      return;
    }

    let api;
    try {
      api = new PtwApi.PtwApiClient(
        this._settings.get_string('provider-base-url'),
        this._settings.get_int('request-timeout-seconds'));
    } catch (error) {
      this._searchStatus.set_text('Cannot create API client: ' + (error.message || error));
      return;
    }

    this._searchStatus.set_text('Searching\u2026');

    api.geocode(text, 8, null, (error, results) => {
      api.destroy();

      if (error) {
        this._searchStatus.set_text('Search failed: ' + error.message);
        return;
      }
      if (!results.length) {
        this._searchStatus.set_text('No stop found for "' + text + '".');
        return;
      }

      this._results = results;
      this._resultsCombo.remove_all();
      results.forEach((stop, index) => {
        this._resultsCombo.append(String(index), stop.name + '  [' + stop.id + ']');
      });
      this._resultsCombo.set_active(0);
      this._resultsCombo.set_sensitive(true);
      this._searchStatus.set_text(results.length + ' result(s) found.');
    });
  }

  /**
   * Apply the selected search result to the favourites, home or work stop.
   * @param {string} kind One of "favourite", "home", "work".
   * @returns {void}
   */
  _applyResult(kind) {
    const activeId = this._resultsCombo.get_active_id();
    if (activeId === null) {
      this._searchStatus.set_text('Search for a stop first.');
      return;
    }

    const stop = this._results[parseInt(activeId, 10)];
    if (!stop) {
      this._searchStatus.set_text('Selected stop is no longer available, search again.');
      return;
    }

    if (kind === 'favourite') {
      const spec = PtwFormat.formatStopSpec('', stop.name, stop.id);
      const specs = this._settings.get_strv('favourite-stops');
      specs.push(spec);
      this._settings.set_strv('favourite-stops', specs);
      this._searchStatus.set_text('Added "' + stop.name + '" to favourites.');
      return;
    }

    if (kind === 'priority') {
      this._settings.set_string('priority-stop', PtwFormat.formatStopSpec('Centre', stop.name, stop.id));
      this._searchStatus.set_text('Central station set to "' + stop.name + '".');
      return;
    }
    const label = kind === 'home' ? 'Home' : 'Work';
    this._settings.set_string(kind + '-stop',
      PtwFormat.formatStopSpec(label, stop.name, stop.id));
    this._searchStatus.set_text(label + ' stop set to "' + stop.name + '".');
  }
};

/**
 * Extension preferences initialisation (legacy API).
 * @returns {void}
 */
function init() {
}

/**
 * Build the preferences widget shown by GNOME Shell.
 * @returns {Gtk.Widget} Preferences widget.
 */
function buildPrefsWidget() {
  const page = new PtwPrefsPage(loadSettings());
  const scrolled = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vexpand: true,
  });
  scrolled.add(page.box);
  scrolled.show_all();
  return scrolled;
}
