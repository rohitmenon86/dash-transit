/*
 * GUI smoke test for prefs.js.
 *
 * Requires a running X/Wayland display because it builds real GTK widgets.
 * It stubs ExtensionUtils.getCurrentExtension() so prefs.js can locate the
 * repository as the extension directory, then calls buildPrefsWidget() exactly
 * as GNOME Shell would.
 *
 * Requires schemas/gschemas.compiled (run: glib-compile-schemas schemas).
 * Run from the repository root:
 *   gjs tests/test_prefs_build.js
 */

imports.gi.versions.Gtk = '3.0';

const GLib = imports.gi.GLib;
const Gtk = imports.gi.Gtk;
const System = imports.system;

const WORKSPACE = GLib.get_current_dir();

// tests/stubs provides a stand-in for GNOME Shell's misc/extensionUtils module,
// which is embedded in libgnome-shell.so and not importable from plain gjs.
// The stub's getCurrentExtension() resolves to the repository root.
imports.searchPath.unshift('tests/stubs');
imports.searchPath.unshift(WORKSPACE);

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

/**
 * Count all widgets in a widget subtree.
 * @param {Gtk.Widget} widget Root widget.
 * @returns {number} Number of widgets including the root.
 */
function countWidgets(widget) {
  let count = 1;
  const child = widget.get_child ? widget.get_child() : null;
  if (child)
    count += countWidgets(child);

  if (widget.get_children) {
    widget.get_children().forEach(kid => {
      if (kid !== child)
        count += countWidgets(kid);
    });
  }

  return count;
}

Gtk.init(null);

const Prefs = imports.prefs;
check('prefs.js exports init()', typeof Prefs.init === 'function');
check('prefs.js exports buildPrefsWidget()', typeof Prefs.buildPrefsWidget === 'function');

let widget = null;
try {
  widget = Prefs.buildPrefsWidget();
  check('buildPrefsWidget() returns a widget', !!widget, String(widget));
} catch (error) {
  check('buildPrefsWidget() returns a widget', false, String(error));
}

if (widget) {
  // Gtk.ScrolledWindow wraps a non-scrollable child in a GtkViewport.
  let page = widget.get_child();
  if (page instanceof Gtk.Viewport)
    page = page.get_child();

  check('prefs widget contains a page', !!page, 'no child widget');

  if (page) {
    const total = countWidgets(page);
    check('prefs page built many widgets', total > 30, 'widget count=' + total);

    // The page is a vertical box; every section is a Gtk.Frame.
    let frames = 0;
    page.get_children().forEach(child => {
      if (child instanceof Gtk.Frame)
        frames++;
    });
    check('prefs page has four sections', frames === 4, 'frame count=' + frames);
  }
}

print('\npassed: ' + passed + ', failed: ' + failed);
if (failed > 0)
  System.exit(1);
