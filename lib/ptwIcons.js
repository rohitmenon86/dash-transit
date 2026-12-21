/** Original bundled vehicle pictograms for the GNOME Shell views. */
const { Clutter, Gio, St } = imports.gi;
const ExtensionUtils = imports.misc.extensionUtils;
const Format = imports.ptwFormat;
const Me = ExtensionUtils.getCurrentExtension();

/**
 * Create a mode icon with the actual mode exposed to accessibility tools.
 * @param {string} mode Provider transit mode.
 * @param {number} size Logical pixels.
 * @returns {St.Widget} Icon or glyph for other transport modes.
 */
function create(mode, size) {
  const name = Format.modeAsset(mode);
  if (!name)
    return new St.Label({
      text: Format.modeIcon(mode), style_class: 'ptw-mode-icon',
      accessible_name: Format.modeLabel(mode), y_align: Clutter.ActorAlign.CENTER,
    });
  const file = Me.dir.get_child('icons').get_child(name);
  if (!file.query_exists(null))
    throw new Error('DASH transport icon is missing: ' + name);
  return new St.Icon({
    gicon: new Gio.FileIcon({ file }), icon_size: size,
    style_class: 'ptw-mode-icon', accessible_name: Format.modeLabel(mode),
    y_align: Clutter.ActorAlign.CENTER,
  });
}
