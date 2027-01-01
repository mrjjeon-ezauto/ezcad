#!/bin/bash
# Install the offline setup file on a clean Debian 13 desktop with the network off, start EZCAD and take a picture.
# Usage: test-setup.sh <setup.run> <screenshot-dir>   (needs docker and internet for the base image)
set -euo pipefail
run="$(realpath "$1")"; shots="$(realpath -m "$2")"; here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$shots"; chmod 777 "$shots"
# The base stands in for EZRUN/EZOS: Xfce parts, Korean fonts and input, 32-bit libraries for Wine, user ezos.
docker build -q -t ezcad-base - <<'D'
FROM debian:trixie
RUN dpkg --add-architecture i386 && apt-get -q update && DEBIAN_FRONTEND=noninteractive apt-get -q -y --no-install-recommends install \
  xorg xvfb xfwm4 thunar python3-gi gir1.2-gtk-3.0 fonts-noto-cjk fcitx5 fcitx5-hangul fcitx5-frontend-gtk3 \
  sudo locales xdg-utils xdg-user-dirs shared-mime-info desktop-file-utils dbus-x11 libglib2.0-bin cups-client \
  xdotool imagemagick libgl1:i386 libfreetype6:i386 libgnutls30t64:i386 \
  && sed -i 's/# ko_KR.UTF-8/ko_KR.UTF-8/' /etc/locale.gen && locale-gen \
  && useradd -m -s /bin/bash ezos && echo 'ezos ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/ezos && mkdir -p /home/ezos/Desktop && chown ezos: /home/ezos/Desktop \
  && rm -rf /var/lib/apt/lists/*
D
docker run --rm --network none --security-opt seccomp=unconfined -u ezos -e HOME=/home/ezos -e LANG=ko_KR.UTF-8 \
  -v "$run:/home/ezos/setup.run:ro" -v "$here/smoke.sh:/smoke.sh:ro" -v "$shots:/shots" ezcad-base dbus-run-session bash /smoke.sh
