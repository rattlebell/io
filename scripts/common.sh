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

# Sets bell to the bell that package.json pins, and fails unless node_modules holds exactly that version.
find_bell() {
  bell="$root/node_modules/.bin/bell"
  [ -x "$bell" ] || fail "no bell at node_modules/.bin/bell: run pnpm install --frozen-lockfile"
  pinned=$(node -p 'require(process.argv[1]).devDependencies.rattlebell' "$root/package.json")
  installed=$(node -p 'require(process.argv[1]).version' "$root/node_modules/rattlebell/package.json")
  if [ "$installed" != "$pinned" ]; then
    fail "bell $installed is installed, but package.json pins $pinned: run pnpm install --frozen-lockfile"
  fi
}

# Prints the image that the constant $1 in the code of the installed bell names. No command of bell prints it.
read_image_of_bell() {
  image=$(sed -nE "s/^[[:space:]]*$1 = \"(.*)\";\$/\1/p" "$root/node_modules/rattlebell/dist/bell.mjs")
  [ -n "$image" ] || fail "the installed bell names no $1"
  echo "$image"
}

# Prints the folder of each program of the repository below root, one a line.
list_programs() {
  for main in "$root"/examples/*/src/main.rt "$root"/tests/src/main.rt "$root"/tests/*/src/main.rt; do
    # Without a main it is no program, such as tests/kit, which is built and checked with those that use it.
    [ -f "$main" ] || continue
    program=${main#"$root/"}
    echo "${program%/src/main.rt}"
  done
}
