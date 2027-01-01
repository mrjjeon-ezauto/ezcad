#!/bin/bash
# Runs inside the test container (see test-setup.sh).
set -euo pipefail
cd ~
if command -v ezcad; then echo 'already installed'; exit 1; fi
before="$(dpkg-query -W -f='${Package}:${Architecture} ${Version}\n' | sort)"
bash ~/setup.run
echo "--- packages changed (must only be additions)"
diff <(echo "$before") <(dpkg-query -W -f='${Package}:${Architecture} ${Version}\n' | sort) | tee /tmp/changed || true
if grep '^<' /tmp/changed; then echo 'an installed package was replaced'; exit 1; fi
ls -la ~/Desktop; test -x ~/Desktop/EZCAD.desktop
same() { echo "$1: $2"; [ "$2" = "$3" ] || { echo "expected $3"; exit 1; }; }
same "DWG opens with" "$(xdg-mime query default image/vnd.dwg)" EZCAD.desktop
desktop-file-validate /usr/share/applications/EZCAD.desktop
{ printf '0\nSECTION\n2\nENTITIES\n'
  for i in 0 20 40 60 80 100; do printf '0\nLINE\n8\n0\n10\n%s\n20\n0\n11\n%s\n21\n100\n0\nLINE\n8\n0\n10\n0\n20\n%s\n11\n100\n21\n%s\n' $i $i $i $i; done
  printf '0\nCIRCLE\n8\n0\n10\n50\n20\n50\n40\n35\n0\nTEXT\n8\n0\n10\n10\n20\n110\n40\n8\n1\n데비안 시험 도면\n0\nENDSEC\n0\nEOF\n'; } > "시험 도면.dxf"
same "DXF file type" "$(gio info -a standard::content-type "시험 도면.dxf" | sed -n 's/.*content-type: //p')" image/vnd.dxf
mkdir -p ~/.config/fcitx5
printf '[Groups/0]\nName=Default\nDefault Layout=us\nDefaultIM=hangul\n[Groups/0/Items/0]\nName=keyboard-us\n[Groups/0/Items/1]\nName=hangul\n[GroupOrder]\n0=Default\n' > ~/.config/fcitx5/profile
export DISPLAY=:7 GTK_IM_MODULE=fcitx XMODIFIERS=@im=fcitx
Xvfb :7 -screen 0 1440x900x24 >/dev/null 2>&1 & sleep 2
xfwm4 --compositor=off >/dev/null 2>&1 &
fcitx5 -d >/dev/null 2>&1; sleep 2
ezcad "$HOME/시험 도면.dxf" > /shots/ezcad.log 2>&1 & app=$!
for i in $(seq 30); do sleep 1; w="$(xdotool search --name '^EZCAD v.*시험 도면' | tail -1)" && [ -n "$w" ] && break; done
[ -n "$w" ]; sleep 3
xdotool windowactivate "$w"; sleep .5; xdotool key Return; sleep 1 # "설치 완료" window of the first start
import -window root /shots/1-open.png
# a web view that fails to draw leaves the window one plain colour: look for the white lines of the drawing
white="$(convert /shots/1-open.png -crop 1000x500+200+220 -fuzz 15% -fill black +opaque white -fill white -opaque white -format '%[fx:int(mean*w*h)]' info:)"
echo "white pixels in the drawing: $white"; [ "$white" -gt 2000 ]
xdotool windowactivate "$w"; sleep 1
say() { xdotool type --delay 60 "$1"; xdotool key Return; sleep .4; }
say TEXT; say 0,-30; say 8; say 0
fcitx5-remote -o; sleep .5; xdotool type --delay 80 gksrmf; sleep .5
import -window root /shots/2-hangul.png
kill -0 $app
echo "--- picture (base64 jpg)"; convert /shots/1-open.png /shots/2-hangul.png -resize 50% -append -quality 60 jpg:- | base64 -w 0; echo
echo OK
