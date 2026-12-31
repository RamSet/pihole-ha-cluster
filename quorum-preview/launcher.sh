#!/bin/bash
set -euo pipefail
umask 077
test "$EUID" = 0
case ${1:-} in init|check|stage|activate|verify) test "$#" = 2 ;; *) echo 'Usage: bash pihole-ha.run init|check|stage|activate|verify inventory.json';exit 2;; esac
inventory=$(realpath "$2")
exec 9>/run/lock/pha-coordinator.lock
flock -n 9
work=$(mktemp -d /var/tmp/pha.XXXXXXXX)
trap '[[ $work == /var/tmp/pha.???????? ]] && rm -rf -- "$work"' EXIT
tail -n +$(awk '/^__DATA__$/{print NR+1;exit}' "$0") "$0" >"$work/bundle"
cd "$work"
echo 'ARCHIVE_HASH  bundle'|sha256sum -c -
tar xzf bundle
python3 coordinator.py "$1" "$inventory"
exit 0
