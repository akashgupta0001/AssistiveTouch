#!/bin/bash
# Installs the APK on an emulator, opens sample documents and fails on any crash.
set -e
PKG=com.docreader.offline
mkdir -p ci/shots
adb install -r DocReader.apk
adb logcat -c
adb shell am start -W -n $PKG/.MainActivity
sleep 12; adb exec-out screencap -p > ci/shots/00-home.png
for f in ci/samples/*; do
  n=$(basename "$f")
  adb push "$f" "/sdcard/Download/$n"
  adb shell content call --method scan_file --uri content://media --arg "/sdcard/Download/$n" || true
  sleep 2
  id=$(adb shell "content query --uri content://media/external/file --projection _id:_display_name" | tr -d '\r' | grep "_display_name=$n\$" | sed -E 's/.*_id=([0-9]+).*/\1/' | tail -1)
  echo "$n -> id $id"
  adb shell am start -W -a android.intent.action.VIEW -d "content://media/external/file/$id" -t application/octet-stream --grant-read-uri-permission -n $PKG/.MainActivity
  sleep 8; adb exec-out screencap -p > "ci/shots/$n.png"
done
adb shell input keyevent BACK; sleep 3; adb exec-out screencap -p > ci/shots/zz-recents.png
adb logcat -d > logcat.txt
grep -E "chromium.*(CONSOLE|ERROR)" logcat.txt | tail -20 || true
adb shell pidof $PKG
if grep -A12 "FATAL EXCEPTION" logcat.txt | grep -q "$PKG"; then grep -A25 "FATAL EXCEPTION" logcat.txt | head -40 | while IFS= read -r l; do echo "::error::$l"; done; exit 1; fi
