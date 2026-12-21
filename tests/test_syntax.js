/*
 * Syntax and export checks for the extension sources.
 *
 * Every JavaScript file is compiled with `new Function` (syntax only, nothing
 * is executed), then the headless-loadable modules are imported to verify that
 * they really export their public symbols under the GJS legacy module rules
 * (only top-level `var` / `function` declarations are exported).
 *
 * ptwIndicator.js and extension.js depend on imports.ui.*, which requires a
 * running GNOME Shell, so they are syntax-checked only.
 *
 * Run from the repository root:
 *   gjs tests/test_syntax.js
 */

const GLib = imports.gi.GLib;
const System = imports.system;

const FILES = [
  'extension.js',
  'prefs.js',
  'lib/ptwAlerts.js',
  'lib/ptwWeather.js',
  'lib/ptwBoard.js',
  'lib/ptwCache.js',
  'lib/ptwDesktop.js',
  'lib/ptwApi.js',
  'lib/ptwFormat.js',
  'lib/ptwIndicator.js',
  'lib/ptwIcons.js',
  'lib/ptwLocation.js',
  'lib/ptwService.js',
];

let passed = 0;
let failed = 0;

/**
 * Record one assertion.
 * @param {string} name Test name.
 * @param {boolean} condition Assertion result.
 * @param {string} [detail] Extra information printed on failure.
 * @returns {void}
 */
function check(name, condition, detail) {
  if (condition) {
    passed++;
    print('  ok    ' + name);
    return;
  }

  failed++;
  print('  FAIL  ' + name + (detail ? '  -> ' + detail : ''));
}

print('# syntax check');
FILES.forEach(path => {
  const result = GLib.file_get_contents(path);
  if (!result[0]) {
    check(path + ' readable', false, 'file not found');
    return;
  }

  const source = imports.byteArray.toString(result[1]);
  try {
    // Compiles the source without executing it.
    new Function(source);
    check(path + ' compiles', true);
  } catch (error) {
    check(path + ' compiles', false, String(error));
  }
});

print('\n# module exports (GJS legacy importer)');
imports.searchPath.unshift('lib');

let PtwFormat = null;
let PtwApi = null;
let PtwLocation = null;
let PtwService = null;

try {
  PtwFormat = imports.ptwFormat;
  PtwApi = imports.ptwApi;
  PtwLocation = imports.ptwLocation;
  PtwService = imports.ptwService;
  check('headless modules import', true);
} catch (error) {
  check('headless modules import', false, String(error));
}

if (PtwFormat) {
  check('ptwFormat.parseStopSpec', typeof PtwFormat.parseStopSpec === 'function');
  check('ptwFormat.formatStopSpec', typeof PtwFormat.formatStopSpec === 'function');
  check('ptwFormat.formatCountdown', typeof PtwFormat.formatCountdown === 'function');
  check('ptwFormat.formatClock', typeof PtwFormat.formatClock === 'function');
  check('ptwFormat.formatDuration', typeof PtwFormat.formatDuration === 'function');
  check('ptwFormat.modeLabel', typeof PtwFormat.modeLabel === 'function');
  check('ptwFormat.lineLabel', typeof PtwFormat.lineLabel === 'function');
  check('ptwFormat.departureRow', typeof PtwFormat.departureRow === 'function');
  check('ptwFormat.itineraryRow', typeof PtwFormat.itineraryRow === 'function');
  check('ptwFormat.MODE_LABELS', typeof PtwFormat.MODE_LABELS === 'object');
}

if (PtwApi) {
  check('ptwApi.PtwApiClient', typeof PtwApi.PtwApiClient === 'function');
  check('ptwApi.PtwApiError', typeof PtwApi.PtwApiError === 'function');
  check('ptwApi.normalizeStopTimes', typeof PtwApi.normalizeStopTimes === 'function');
  check('ptwApi.normalizeItineraries', typeof PtwApi.normalizeItineraries === 'function');
}

if (PtwLocation) {
  check('ptwLocation.PtwLocationProvider', typeof PtwLocation.PtwLocationProvider === 'function');
  check('ptwLocation.PtwLocationError', typeof PtwLocation.PtwLocationError === 'function');
}

if (PtwService) {
  check('ptwService.PtwService', typeof PtwService.PtwService === 'function');
}

print('\npassed: ' + passed + ', failed: ' + failed);
if (failed > 0)
  System.exit(1);
