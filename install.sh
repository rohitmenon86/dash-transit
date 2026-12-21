#!/bin/sh
# Install, uninstall or inspect the Public Transport Widget GNOME Shell extension.
#
# Target: Ubuntu 20.04 / GNOME Shell 3.36 (legacy extension API).
set -eu

UUID="public-transport-widget@rohit.local"
SRC_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DEST_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"

usage() {
    cat <<EOF
Usage: $(basename "$0") [install|uninstall|status]

  install    copy the extension to ${DEST_DIR},
             compile its GSettings schema and print activation steps
  uninstall  remove the installed extension directory
  status     show installation state and gnome-extensions info
EOF
}

install_extension() {
    mkdir -p "${DEST_DIR}"
    rm -rf "${DEST_DIR}/lib" "${DEST_DIR}/schemas" "${DEST_DIR}/icons"
    cp -R "${SRC_DIR}/stylesheet.css" "${SRC_DIR}/metadata.json" "${SRC_DIR}/extension.js" "${SRC_DIR}/prefs.js" "${DEST_DIR}/"
    cp -R "${SRC_DIR}/lib" "${SRC_DIR}/schemas" "${SRC_DIR}/icons" "${DEST_DIR}/"

    # --strict turns schema warnings into errors so a broken schema fails here.
    glib-compile-schemas --strict --targetdir="${DEST_DIR}/schemas" "${DEST_DIR}/schemas"

    echo "Installed to ${DEST_DIR}"
    echo
    echo "Next steps:"
    echo "  1. Reload the shell: on X11 press Alt+F2 and type 'r'; on Wayland log out and back in."
    echo "  2. Enable the extension:  gnome-extensions enable ${UUID}"
    echo "  3. Open the preferences:   gnome-extensions prefs ${UUID}"
    echo "  4. Optional Bonn preset:   sh ${SRC_DIR}/scripts/apply-bonn-preset.sh"
}

uninstall_extension() {
    if [ -d "${DEST_DIR}" ]; then
        rm -rf "${DEST_DIR}"
        echo "Removed ${DEST_DIR}"
    else
        echo "Not installed (${DEST_DIR} does not exist)"
    fi
}

show_status() {
    if [ -d "${DEST_DIR}" ]; then
        echo "Installed: ${DEST_DIR}"
        if [ -f "${DEST_DIR}/schemas/gschemas.compiled" ]; then
            echo "Schema:    ${DEST_DIR}/schemas/gschemas.compiled (present)"
        else
            echo "Schema:    missing, run: glib-compile-schemas ${DEST_DIR}/schemas"
        fi
    else
        echo "Not installed"
    fi

    if command -v gnome-extensions >/dev/null 2>&1; then
        echo
        echo "gnome-extensions info:"
        gnome-extensions info "${UUID}" 2>&1 || true
    fi
}

case "${1:-install}" in
    install)   install_extension ;;
    uninstall) uninstall_extension ;;
    status)    show_status ;;
    -h|--help|help) usage ;;
    *) usage >&2; exit 2 ;;
esac
