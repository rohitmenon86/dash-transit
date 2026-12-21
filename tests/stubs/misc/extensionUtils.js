/*
 * Test stub for GNOME Shell's misc/extensionUtils module.
 *
 * In GNOME Shell 3.36 the real module is embedded in libgnome-shell.so and is
 * therefore not importable from a plain gjs process. Only the two functions
 * used by prefs.js are provided; getCurrentExtension() points at the current
 * working directory, which tests run from the repository root.
 */

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;

/**
 * Return a fake extension descriptor pointing at the repository root.
 * @returns {{dir: Gio.File, metadata: Object}} Extension descriptor.
 */
function getCurrentExtension() {
  return {
    dir: Gio.File.new_for_path(GLib.get_current_dir()),
    metadata: null,
  };
}

/**
 * No-op stand-in for opening the preferences window.
 * @returns {void}
 */
function openPrefs() {
}
