#!/bin/bash
# EZCAD installer for Debian 13 based systems (EZRUN, EZOS). Runs from the unpacked setup file.
# Needs no internet: every package it may need is in the pkgs folder next to it.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
ver="$(cat "$here/VERSION")"
fail() { echo; echo "설치하지 못했습니다: $*"; exit 1; }

[ "$(uname -m)" = x86_64 ] || fail "인텔·AMD 64비트 컴퓨터용입니다. (이 컴퓨터: $(uname -m))"
command -v apt-get >/dev/null || fail "데비안 계열(EZRUN, EZOS, Debian 13, Ubuntu 24.04 이상)에서만 설치할 수 있습니다."
have="$(dpkg-query -W -f='${Version}' libc6 2>/dev/null)"
dpkg --compare-versions "$have" ge 2.39 || fail "운영체제가 오래되었습니다. Debian 13 또는 Ubuntu 24.04 이상이 필요합니다."

if [ "$(id -u)" = 0 ]; then user="${SUDO_USER:-}"; root=(); else user="$(id -un)"; root=(sudo); fi
echo "EZCAD $ver 을 설치합니다."
[ ${#root[@]} = 0 ] || sudo -n true 2>/dev/null || echo "이 컴퓨터의 암호를 물으면 입력하고 Enter 를 누르세요. (입력하는 글자는 보이지 않습니다)"

# A private package list made only of this folder: installed packages stay as they are, missing ones come from here.
work="$(mktemp -d)" || fail "임시 폴더를 만들 수 없습니다."
trap 'rm -rf "$work" 2>/dev/null || "${root[@]}" rm -rf "$work"' EXIT
chmod 755 "$work"
mkdir -p "$work/lists/partial" "$work/cache/archives/partial"
echo "deb [trusted=yes] file:$here/pkgs ./" > "$work/sources.list"
opt=(-o Dir::Etc::sourcelist="$work/sources.list" -o Dir::Etc::sourceparts=/dev/null -o Dir::Etc::preferencesparts=/dev/null
     -o Dir::State::lists="$work/lists" -o Dir::Cache="$work/cache" -o APT::Sandbox::User=root
     -o APT::Install-Recommends=false -o DPkg::Lock::Timeout=120 -o Dpkg::Options::=--force-confold)
apt_run() { "${root[@]}" env DEBIAN_FRONTEND=noninteractive apt-get "${opt[@]}" -y -q "$@" >> "$work/log" 2>&1 || { tail -n 25 "$work/log"; fail "위의 오류를 확인해 주세요."; }; }
[ ${#root[@]} = 0 ] || sudo -v || fail "관리자 암호가 필요합니다."
echo "설치하는 중입니다. 1~2분 걸립니다..."
apt_run update
apt_run --no-remove --reinstall install ezcad

# Desktop shortcut and "open DWG/DXF with EZCAD" for the person who installs.
if [ -n "$user" ] && [ "$user" != root ]; then
  as=(); [ "$(id -u)" = 0 ] && as=(runuser -u "$user" --)
  home="$(getent passwd "$user" | cut -d: -f6)"
  "${as[@]}" env HOME="$home" bash -s <<'U'
app=/usr/share/applications/EZCAD.desktop
desk="$(xdg-user-dir DESKTOP 2>/dev/null)"
[ -n "$desk" ] || for d in "$HOME/바탕화면" "$HOME/Desktop"; do [ -d "$d" ] && desk="$d" && break; done
if [ -n "$desk" ] && [ -d "$desk" ] && [ "$desk" != "$HOME" ]; then
  cp "$app" "$desk/EZCAD.desktop" && chmod +x "$desk/EZCAD.desktop"
  # Xfce asks "untrusted launcher?" unless the checksum is stored with the file
  gio set -t string "$desk/EZCAD.desktop" metadata::xfce-exe-checksum "$(sha256sum "$desk/EZCAD.desktop" | cut -d' ' -f1)" 2>/dev/null
  gio set "$desk/EZCAD.desktop" metadata::trusted true 2>/dev/null
fi
command -v xdg-mime >/dev/null && xdg-mime default EZCAD.desktop image/vnd.dwg image/vnd.dxf 2>/dev/null
exit 0
U
fi
echo
echo "설치가 끝났습니다. 시작 메뉴나 바탕화면의 EZCAD 를 실행하세요."
