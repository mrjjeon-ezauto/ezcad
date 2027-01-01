#!/bin/bash
# Build the offline setup file. Run as root inside a clean debian:trixie container with internet access.
# Usage: make-setup.sh <ezcad.deb> <version> <out.run>
set -euo pipefail
deb="$(realpath "$1")"; ver="$2"; out="$(realpath -m "$3")"; here="$(cd "$(dirname "$0")" && pwd)"
export DEBIAN_FRONTEND=noninteractive
apt-get -q update
# EZRUN and EZOS are both Xfce desktops: GTK 3 and X are there already, so leave them out of the bundle.
apt-get -q -y --no-install-recommends install dpkg-dev xorg libgtk-3-0t64 python3-gi gir1.2-gtk-3.0 >/dev/null
w="$(mktemp -d)"; mkdir -p "$w/pkgs"
cp "$deb" "$w/pkgs/"
apt-get clean
apt-get -q -y --no-install-recommends --download-only install "$deb"
cp /var/cache/apt/archives/*.deb "$w/pkgs/"
(cd "$w/pkgs" && dpkg-scanpackages -m . > Packages)
cp "$here/install.sh" "$w/"; echo "$ver" > "$w/VERSION"
ls -la "$w/pkgs"
tar -C "$w" -cJf "$w.tar.xz" install.sh VERSION pkgs
{
  cat <<'H'
#!/bin/bash
# EZCAD 설치 파일. 터미널에서: bash 이파일
d="$(mktemp -d)" || exit 1
trap 'rm -rf "$d"' EXIT
chmod 755 "$d"
echo "설치 파일을 푸는 중입니다..."
n="$(grep -a -n -m1 '^__ARCHIVE__$' "$0" | cut -d: -f1)"
tail -n +"$((n + 1))" "$0" | tar -xJ -C "$d" || { echo "설치 파일이 손상되었습니다. 다시 받아 주세요."; exit 1; }
bash "$d/install.sh"
exit $?
__ARCHIVE__
H
  cat "$w.tar.xz"
} > "$out"
chmod +x "$out"; ls -la "$out"
