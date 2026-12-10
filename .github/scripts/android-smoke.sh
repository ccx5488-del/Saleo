#!/usr/bin/env bash
set -euo pipefail
adb wait-for-device
ready=0
for attempt in 1 2 3 4 5; do
  if adb shell cmd package list packages >/dev/null 2>&1; then ready=1; break; fi
  echo "Android package manager not ready; retry ${attempt}/5"
  sleep 15
  adb wait-for-device
done
if [ "$ready" -ne 1 ]; then
  echo "Android package manager did not become available"
  adb devices -l || true
  adb logcat -d -t 2000 | tail -300 || true
  exit 1
fi
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.saleo.app/.MainActivity
sleep 90
echo "=== Android/WebView logs ==="
timeout 30s adb logcat -d -t 5000 | grep -Ei "SALEO|Capacitor|SQLite|chromium|FATAL EXCEPTION|Process: com.saleo.app|Uncaught|TypeError|Error:" | tail -200 || true
adb shell run-as com.saleo.app test -s databases/saleo_localSQLite.db
if adb logcat -d -t 5000 | grep -E "FATAL EXCEPTION|Process: com.saleo.app"; then
  echo "SALEO crashed during local SQLite startup"; exit 1
fi
adb shell am force-stop com.saleo.app
adb shell monkey -p com.saleo.app 1
sleep 8
adb shell run-as com.saleo.app test -s databases/saleo_localSQLite.db
