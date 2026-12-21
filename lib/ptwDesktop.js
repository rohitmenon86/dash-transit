/** Shared desktop and panel-popup cards for GNOME Shell 3.36. */
const { Clutter, Pango, St } = imports.gi;
const Main = imports.ui.main;
const Board = imports.ptwBoard;
const Format = imports.ptwFormat;
const Icons = imports.ptwIcons;

function _box(parent, style, vertical = false) {
  const box = new St.BoxLayout({ vertical, style_class: style, x_expand: true });
  parent.add_child(box);
  return box;
}

function _label(parent, text, style = '', expand = false) {
  const label = new St.Label({
    text, style_class: style, x_expand: expand, y_align: Clutter.ActorAlign.CENTER,
  });
  label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
  parent.add_child(label);
  return label;
}

function _button(parent, text, action, callback) {
  const button = new St.Button({
    label: text, accessible_name: action, can_focus: true, style_class: 'ptw-action',
  });
  button.connect('clicked', callback);
  parent.add_child(button);
  return button;
}

/** Shared card presentation using the same service and settings. */
var PtwDesktop = class PtwDesktop {
  /** @param {Object} service Shared service. @param {Gio.Settings} settings Widget settings. @param {function(): void} openPreferences Preferences action. @param {?St.Widget} parent Popup container. */
  constructor(service, settings, openPreferences, parent = null) {
    this._service = service;
    this._settings = settings;
    this._openPreferences = openPreferences;
    this._expanded = new Set();
    this._embedded = !!parent;
    this._root = new St.BoxLayout({ vertical: true, style_class: 'ptw-desktop', reactive: true });
    if (this._embedded) {
      parent.add_child(this._root);
    } else {
      this._group = Main.layoutManager._backgroundGroup;
      this._group.add_child(this._root);
      // Keep controls above the desktop icon grid when monitors change.
      this._added = this._group.connect('actor-added', () =>
        this._group.set_child_above_sibling(this._root, null));
      this._areas = global.display.connect('workareas-changed', () => this.update());
      this._monitors = Main.layoutManager.connect('monitors-changed', () => this.update());
    }
  }

  /** Release desktop actors and Shell signals. @returns {void} */
  destroy() {
    if (!this._embedded) {
      this._group.disconnect(this._added);
      global.display.disconnect(this._areas);
      Main.layoutManager.disconnect(this._monitors);
    }
    this._root.destroy();
  }

  /** Refresh both cards from the last published snapshot. @returns {void} */
  update() {
    const layout = Main.layoutManager;
    this._root.destroy_all_children();
    this._root.hide();
    if (layout.primaryIndex < 0)
      return;

    const area = layout.getWorkAreaForMonitor(layout.primaryIndex);
    const state = this._service.getState();
    const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
    const inset = this._settings.get_int('desktop-margin') * scale;
    const width = Math.min(this._settings.get_int('desktop-width') * scale, area.width - 2 * inset);
    this._root.set_width(width);
    if (!this._embedded)
      this._root.set_position(area.x + area.width - width - inset, area.y + inset);

    // Keep the journey visible while a long station list scrolls independently.
    if (this._settings.get_boolean('show-connections'))
      this._journey(state);
    if (this._settings.get_boolean('show-nearby-departures') ||
        this._settings.get_boolean('show-favourite-departures')) {
      const popupSpace = this._embedded ? 100 * scale : 0;
      const remaining = area.height - 2 * inset - popupSpace - this._root.get_preferred_height(width)[1];
      this._stations(state, remaining / scale);
    }
    if (this._root.get_n_children())
      this._root.show();
  }

  _choose(key) {
    this._settings.set_string('station-origin', key);
  }

  _journey(state) {
    const card = _box(this._root, 'ptw-card', true);
    const header = _box(card, 'ptw-endpoints');
    const auto = Board.direction(state);
    const origin = this._settings.get_string('station-origin');
    const key = origin === 'auto' ? auto : origin;
    const pair = state.connections.find(c => c.key === key);
    const problem = state.connections.find(c => c.key === 'config');
    const earliest = Date.now() + this._settings.get_int('minimum-departure-minutes') * 60000;
    const nextJourney = connection => connection.itineraries.find(journey => Date.parse(journey.startIso) >= earliest);

    if (pair) {
      const names = _box(header, 'ptw-names', true);
      _label(names, '◉   ' + pair.from.name, '', true);
      _label(names, '◎   ' + pair.to.name, 'ptw-bold', true);
      _button(header, '⇅', 'Swap direction', () =>
        this._choose(key === 'home-work' ? 'work-home' : 'home-work'));
    } else {
      _label(header, 'Home ↔ Work', 'ptw-bold', true);
    }

    // An unknown origin requires a deliberate choice, never an assumed location.
    const body = _box(card, 'ptw-body', true);
    if (problem || (pair && pair.error)) {
      _label(body, (problem || pair).error, 'ptw-warning', true);
    } else if (!pair && state.connections.length) {
      for (const connection of state.connections) {
        const option = _box(body, 'ptw-choices');
        const next = nextJourney(connection);
        const text = connection.error || (next ? Format.itineraryRow(next).timeRange : 'No connection');
        const label = connection.key === 'home-work' ? 'From home' : 'From work';
        _button(option, label, label, () => this._choose(connection.key));
        _label(option, text, connection.error ? 'ptw-warning' : 'ptw-bold', true);
      }
    } else if (pair && nextJourney(pair)) {
      this._timeline(body, nextJourney(pair));
    } else {
      _label(body, state.loading ? 'Loading…' : state.errors[0] || 'No upcoming journey in last search', '', true);
    }

    const footer = _box(card, 'ptw-footer');
    const manual = origin !== 'auto';
    const source = manual ? (origin === 'home-work' ? 'Home' : 'Work') :
      (state.coordinates ? state.coordinates.source : 'No location');
    _label(footer, source, '', true);
    if (manual)
      _button(footer, 'Auto', 'Use automatic location', () => this._choose('auto'));
    const checks = state.connections.map(connection => connection.checkedAt).filter(Boolean);
    const checkedAt = pair ? pair.checkedAt : (checks.length ? Math.min(...checks) : null);
    const stamp = checkedAt ? Format.formatClock(new Date(checkedAt).toISOString()) : '—';
    _button(footer, state.loading ? 'Refreshing…' : '↻  Checked ' + stamp,
      'Check for new departures and connections when due', () => this._service.refresh());
  }

  _timeline(body, journey) {
    const row = Board.journeyRow(journey);
    const clocks = _box(body, 'ptw-clocks');
    _label(clocks, row.start, 'ptw-time', true);
    _label(clocks, row.duration, 'ptw-muted', true);
    _label(clocks, row.end, 'ptw-time');

    const line = _box(body, 'ptw-timeline');
    _box(line, 'ptw-dot').x_expand = false;
    row.legs.forEach(() => _box(line, 'ptw-segment'));
    _box(line, 'ptw-dot').x_expand = false;
    const modes = _box(body, 'ptw-journey-modes');
    journey.legs.forEach((leg, index) => {
      if (index)
        _label(modes, '›', 'ptw-muted');
      modes.add_child(Icons.create(Format.displayMode(leg, this._settings), 17));
      _label(modes, leg.line || Format.modeLabel(Format.displayMode(leg, this._settings)), 'ptw-muted');
    });
  }

  _stations(state, remaining) {
    const card = _box(this._root, 'ptw-card', true);
    const title = _box(card, 'ptw-stations');
    const key = this._settings.get_boolean('show-connections') ?
      this._settings.get_string('station-origin') : 'auto';
    const name = key === 'home-work' ? 'Home' : key === 'work-home' ? 'Work' : '';
    _label(title, name ? 'Stations · ' + name : 'Stations', 'ptw-bold', true);
    _button(title, '⚙', 'Preferences', this._openPreferences);
    const stationChecks = state.favourites.map(entry => entry.checkedAt)
      .concat(state.nearby ? state.nearby.stops.map(entry => entry.checkedAt) : []).filter(Boolean);
    if (stationChecks.length)
      _label(title, Format.formatClock(new Date(Math.min(...stationChecks)).toISOString()));
    _button(title, '↻', 'Check for new departures when due', () => this._service.refresh());

    // Constrain the list to the primary work area, including at high DPI.
    const scroll = new St.ScrollView({
      style: 'max-height: ' + Math.floor(Math.max(0, remaining - 72)) + 'px;',
      overlay_scrollbars: true,
    });
    scroll.set_policy(St.PolicyType.NEVER, St.PolicyType.AUTOMATIC);
    card.add_child(scroll);
    const list = new St.BoxLayout({ vertical: true, x_expand: true });
    scroll.add_actor(list);
    const now = Date.now();
    const rows = Board.stations(state, key, this._settings, now);
    const errors = state.errors.filter(error => key === 'auto' || !error.startsWith('Location:'));
    errors.forEach(error => {
      const message = _label(list, error, 'ptw-error-row', true);
      message.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
      message.clutter_text.line_wrap = true;
    });
    if (!rows.length && !errors.length)
      _label(list, state.loading ? 'Loading…' : 'No stations configured', 'ptw-body', true);
    rows.forEach(row => this._station(list, row, now));
  }

  _station(list, row, now) {
    const button = new St.Button({
      style_class: 'ptw-station-button', can_focus: true, x_expand: true,
      accessible_name: 'Departures from ' + row.name,
    });
    list.add_child(button);
    const station = new St.BoxLayout({ vertical: true, style_class: 'ptw-station', x_expand: true });
    button.set_child(station);
    const title = _box(station, 'ptw-row');
    if (row.starred)
      _label(title, '★', 'ptw-star');
    _label(title, row.name, 'ptw-bold', true);
    _label(title, row.range, 'ptw-muted');

    if (!row.departures.length) {
      _label(station, row.error || (row.cancelled ? 'Cancelled' :
        'No departures at least ' + this._settings.get_int('minimum-departure-minutes') + ' min away'),
        row.error ? 'ptw-warning' : 'ptw-muted', true);
      return;
    }

    // Keep the first departure visible. Additional rows expand in place.
    const matchingCount = row.commuteDepartures.length;
    const preferredCount = row.priorityDepartures.length;
    const group = index => index < matchingCount ? row.commuteName :
      index < matchingCount + preferredCount ? 'Via ' + row.priorityName : 'Other departures';
    if (matchingCount || preferredCount)
      _label(station, group(0), 'ptw-preferred');
    this._departure(station, row.departures[0], now);
    const extra = _box(station, 'ptw-extra', true);
    row.departures.slice(1, 3).forEach((entry, index) => {
      if (group(index + 1) !== group(index))
        _label(extra, group(index + 1), group(index + 1) === 'Other departures' ? 'ptw-muted' : 'ptw-preferred');
      this._departure(extra, entry, now);
    });
    if (row.departures.length < 3)
      _label(extra, 'Only ' + row.departures.length + ' departures available', 'ptw-muted');
    const chevron = _label(title, '⌄', 'ptw-muted');
    const setExpanded = expanded => {
      extra.visible = expanded;
      chevron.text = expanded ? '⌃' : '⌄';
    };
    setExpanded(this._expanded.has(row.id));
    button.connect('clicked', () => {
      if (this._expanded.has(row.id))
        this._expanded.delete(row.id);
      else
        this._expanded.add(row.id);
      setExpanded(this._expanded.has(row.id));
    });
  }

  _departure(station, entry, now) {
    // Use the route colour as an accent; text contrast stays independent of feed colours.
    const detail = _box(station, 'ptw-row');
    detail.add_child(Icons.create(Format.displayMode(entry, this._settings), 22));
    const badge = _label(detail, entry.line || Format.modeLabel(Format.displayMode(entry, this._settings)), 'ptw-badge');
    if (entry.colour)
      badge.set_style('border-color: #' + entry.colour + ';');
    _label(detail, '→ ' + entry.headsign, '', true);
    _label(detail, entry.realtime ? Board.delay(entry) : 'scheduled', 'ptw-delay');
    _label(detail, Format.formatCountdown(entry.departureIso, now), 'ptw-bold');
  }
};
