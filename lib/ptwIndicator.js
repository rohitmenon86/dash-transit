/** GNOME Shell 3.36 panel button opening the shared transit cards. */
const { Clutter, GObject, St } = imports.gi;
const PanelMenu = imports.ui.panelMenu;
const PopupMenu = imports.ui.popupMenu;
const Desktop = imports.ptwDesktop;
const Board = imports.ptwBoard;
const Format = imports.ptwFormat;

/** Compact panel label with the same cards used on the desktop. */
var PtwIndicator = GObject.registerClass(
  class PtwIndicator extends PanelMenu.Button {
    /** @param {Object} service Shared service. @param {Gio.Settings} settings Settings. @param {function(): void} openPreferences Preferences action. */
    _init(service, settings, openPreferences) {
      super._init(0.0, 'DASH');
      this._service = service;
      this._settings = settings;
      this._panelLabel = new St.Label({
        text: 'Transit', y_align: Clutter.ActorAlign.CENTER,
      });
      this.add_child(this._panelLabel);

      // Embed the reusable view without a menu-item activation that closes
      // the popup when a station or direction button is clicked.
      const content = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
      content.actor.add_style_class_name('ptw-popup-content');
      this.menu.addMenuItem(content);
      this._view = new Desktop.PtwDesktop(service, settings, () => {
        this.menu.close();
        openPreferences();
      }, content.actor);
      this._openStateId = this.menu.connect('open-state-changed', (menu, open) => {
        if (open)
          this._view.update();
      });
    }

    /** Update the panel label and visible popup. */
    update() {
      const state = this._service.getState();
      const key = this._settings.get_boolean('show-connections') ?
        this._settings.get_string('station-origin') : 'auto';
      const now = Date.now();
      const rows = Board.stations(state, key, this._settings, now);
      const preferred = rows.flatMap(row => row.priorityDepartures);
      const entries = preferred.length ? preferred : rows.flatMap(row => row.departures);
      entries.sort((a, b) => Date.parse(a.departureIso) - Date.parse(b.departureIso));
      const next = entries[0];
      this._panelLabel.text = next ?
        Format.modeIcon(next.mode) + ' ' + Format.departureRow(next, now).title + ' · ' +
        Format.formatCountdown(next.departureIso, now) :
        (state.loading ? 'Transit …' : 'Transit');
      if (this.menu.isOpen)
        this._view.update();
    }

    /** Release the embedded view and panel button. */
    destroy() {
      this.menu.disconnect(this._openStateId);
      this._view.destroy();
      super.destroy();
    }
  });
