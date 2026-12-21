/*
 * Public Transport Widget - GNOME Shell 3.36 extension entry point.
 *
 * Ubuntu 20.04 ships GNOME Shell 3.36, which uses the legacy extension API
 * (init/enable/disable and imports.*); the ESM extension API requires 45+.
 */

const { Gio, GLib } = imports.gi;

const ExtensionUtils = imports.misc.extensionUtils;
const Main = imports.ui.main;
const MessageTray = imports.ui.messageTray;
const Me = ExtensionUtils.getCurrentExtension();

// Sibling modules live in lib/ and are resolved through the legacy importer.
imports.searchPath.unshift(Me.dir.get_child('lib').get_path());

const Alerts = imports.ptwAlerts;
const Weather = imports.ptwWeather;
const PtwDesktop = imports.ptwDesktop;
const PtwIndicator = imports.ptwIndicator;
const PtwService = imports.ptwService;

const SCHEMA_ID = 'org.gnome.shell.extensions.public-transport-widget';
const PANEL_ROLE = 'ptw';

let _settings = null;
let _service = null;
let _desktop = null;
let _indicator = null;
let _stateHandler = null;
let _alertSource = null;
let _displayTimer = 0;
let _displaySettingId = 0;

/**
 * Load the extension GSettings schema from the bundled schemas/ directory.
 * @returns {Gio.Settings} Settings object.
 * @throws {Error} When the schema is missing or not compiled.
 */
function _loadSettings() {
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
 * Extension initialisation (legacy API).
 * @returns {void}
 */
function init() {
}

/**
 * Create the data service and the panel indicator.
 * @returns {void}
 */
function enable() {
  _settings = _loadSettings();
  _service = new PtwService.PtwService(_settings);
  _indicator = new PtwIndicator.PtwIndicator(_service, _settings, () => ExtensionUtils.openPrefs());

  Main.panel.addToStatusArea(PANEL_ROLE, _indicator);

  _desktop = new PtwDesktop.PtwDesktop(_service, _settings, () => ExtensionUtils.openPrefs());
  _stateHandler = () => {
    _indicator.update();
    _desktop.update();
    _notifyRain();
    _notifyCommute();
  };
  _service.connect(_stateHandler);
  _service.start();
  _displaySettingId = _settings.connect('changed::display-refresh-interval-seconds', _startDisplayTimer);
  _startDisplayTimer();
}

/** Update countdowns locally without querying the provider. */
function _startDisplayTimer() {
  if (_displayTimer)
    GLib.source_remove(_displayTimer);
  _displayTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
    _settings.get_int('display-refresh-interval-seconds'), () => {
      _indicator.update();
      _desktop.update();
      return GLib.SOURCE_CONTINUE;
    });
}

/** Show a qualifying evening journey once through GNOME's notification tray. */
function _notifyCommute() {
  const state = _service.getState();
  const candidate = state.alert;
  if (!candidate || state.loading || !Alerts.atWork(_settings, state) ||
      candidate.trip === _settings.get_string('alert-last-trip'))
    return;
  if (candidate.start - Date.now() < _settings.get_int('alert-ready-minutes') * 60000)
    return;

  _showAlert('DASH · Good connection home', Alerts.message(candidate, _settings));
  _settings.set_string('alert-last-trip', candidate.trip);
}

/** Show a new pre-rain warning, even when no feasible journey was found. */
function _notifyRain() {
  const state = _service.getState();
  const rain = state.rainAlert;
  if (!rain || state.loading || !Weather.atWork(_settings, state) ||
      Weather.alreadyAlerted(_settings, rain.event))
    return;
  const now = Date.now();
  if (rain.event.end <= now)
    return;
  const alert = Object.assign({}, rain);
  if (rain.event.start <= now) {
    alert.candidate = null;
    alert.reason = 'The forecast window may already be underway. Check conditions before leaving.';
  } else if (alert.candidate &&
      alert.candidate.start - now < _settings.get_int('alert-ready-minutes') * 60000) {
    alert.candidate = null;
    alert.reason = 'No recommended departure still allows the configured preparation time.';
  }
  _showAlert('DASH · Heavy rain forecast', Weather.message(alert, now, _settings));
  _settings.set_double('weather-last-alert-start', rain.event.start);
  _settings.set_double('weather-last-alert-end', rain.event.end);
  if (alert.candidate)
    _settings.set_string('alert-last-trip', alert.candidate.trip);
}

/** Display a GNOME notification from the shared DASH source. */
function _showAlert(title, body) {
  if (!_alertSource) {
    _alertSource = new MessageTray.Source('DASH', 'alarm-symbolic');
    _alertSource.connect('destroy', () => { _alertSource = null; });
    Main.messageTray.add(_alertSource);
  }
  const notification = new MessageTray.Notification(_alertSource, title, body);
  _alertSource.showNotification(notification);
}

/**
 * Tear everything down again.
 * @returns {void}
 */
function disable() {
  if (_displayTimer) {
    GLib.source_remove(_displayTimer);
    _displayTimer = 0;
  }
  if (_displaySettingId) {
    _settings.disconnect(_displaySettingId);
    _displaySettingId = 0;
  }
  if (_service) {
    _service.stop();
    if (_stateHandler)
      _service.disconnect(_stateHandler);
    _service.destroy();
    _service = null;
  }

  if (_desktop) {
    _desktop.destroy();
    _desktop = null;
  }

  if (_indicator) {
    _indicator.destroy();
    _indicator = null;
  }

  if (_alertSource)
    _alertSource.destroy();
  _stateHandler = null;
  _settings = null;
}
