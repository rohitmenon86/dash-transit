/** Live Open-Meteo service smoke test using only public city-level coordinates. */
const { GLib, Gio } = imports.gi;
const System = imports.system;
imports.searchPath.unshift('lib');
const Weather = imports.ptwWeather;
const Service = imports.ptwService;

const schemaDir = GLib.getenv('PTW_SCHEMA_DIR');
if (!schemaDir)
  throw new Error('PTW_SCHEMA_DIR is required');
const source = Gio.SettingsSchemaSource.new_from_directory(
  schemaDir, Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({
  settings_schema: source.lookup('org.gnome.shell.extensions.public-transport-widget', false),
});
settings.set_boolean('weather-enabled', true);
settings.set_boolean('show-connections', true);
settings.set_string('station-origin', 'work-home');
settings.set_string('work-origin', '50.731956,7.0973644');
settings.set_string('home-origin', '50.738205,7.1278625');
settings.set_int('weather-start-hour', 0);
settings.set_string('weather-consented-provider', settings.get_string('weather-provider-url'));
settings.set_double('weather-last-check', 0);

let passed = 0;
let failed = 0;
function check(name, condition) {
  if (condition) {
    passed++;
    print('  ok    ' + name);
  } else {
    failed++;
    print('  FAIL  ' + name);
  }
}

const request = Weather.request(settings);
check('public station coordinates reduced to a single coarse grid',
  request.count === 1 && request.params.latitude === '50.7' && request.params.longitude === '7.1');

const service = new Service.PtwService(settings);
const state = { errors: [], connections: [], rainAlert: null };
const loop = new GLib.MainLoop(null, false);
let completed = false;
let timeout = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
  timeout = 0;
  loop.quit();
  return GLib.SOURCE_REMOVE;
});
// There is deliberately no Transitous address-planner consent in this test.
// The weather check may warn even if no route recommendation is authorized.
service._checkRain(null, state, service._generation, () => {
  completed = true;
  if (timeout) {
    GLib.source_remove(timeout);
    timeout = 0;
  }
  loop.quit();
});
if (!completed)
  loop.run();
check('forecast service completes the actual provider query', completed);
check('forecast request produced no provider error', state.errors.length === 0);
if (state.errors.length)
  print(state.errors.join('\n'));
check('forecast attempt time persisted', settings.get_double('weather-last-check') > 0);
const previous = settings.get_double('weather-last-check');
let cached = false;
service._checkRain(null, state, service._generation, () => { cached = true; });
check('immediate subsequent refresh does not query again', cached &&
  settings.get_double('weather-last-check') === previous);
service.destroy();

print('\npassed: ' + passed + ', failed: ' + failed);
if (failed)
  System.exit(1);
