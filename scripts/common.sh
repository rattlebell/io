# What the bash scripts of this folder share. Each sources it right behind its set -eu, as
# . "$(dirname "$0")/common.sh", or peer.sh, which does so for it. It does nothing by itself but to set root, the folder
# of the checkout. It keeps to the bash 3.2 of macOS.

# Without the CDPATH of the caller, under which cd may find another folder and print it.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)

# Ends the script with the message $1 on stderr, behind the name of the script, and the status 1.
fail() {
  echo "${0##*/}: $1" >&2
  exit 1
}
