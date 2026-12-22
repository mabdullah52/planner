#!/usr/bin/env python3
"""Declare location permissions so the WebView can actually grant them.

The app asks for the user's location the ordinary web way --
navigator.geolocation.getCurrentPosition() in www/index.html -- to work out
live prayer times. Capacitor's own WebView bridge already handles that
prompt correctly (BridgeWebChromeClient.onGeolocationPermissionsShowPrompt
requests ACCESS_COARSE_LOCATION/ACCESS_FINE_LOCATION at runtime), but it can
only ask for permissions the manifest actually declares. The Capacitor
template ships with no location permission at all, so that runtime request
is silently refused before any system dialog appears, and the app falls
back to "Could not get your location" every time.

Run this against android/app/src/main/AndroidManifest.xml after
`npx cap add android` regenerates it (the android/ directory isn't
committed -- it's recreated from scratch on every CI run).

Usage: python3 scripts/add-location-permission.py android/app/src/main/AndroidManifest.xml
"""
import sys

PERMS = (
    '    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />\n'
    '    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />\n'
)

def main():
    if len(sys.argv) != 2:
        sys.exit("usage: add-location-permission.py <path-to-AndroidManifest.xml>")
    path = sys.argv[1]
    with open(path) as f:
        src = f.read()

    if "ACCESS_FINE_LOCATION" in src:
        print("location permissions already present, leaving AndroidManifest.xml untouched")
        return

    marker = '<uses-permission android:name="android.permission.INTERNET" />'
    idx = src.find(marker)
    if idx == -1:
        sys.exit("could not find the INTERNET permission line to anchor the insert on")
    insert_at = idx + len(marker) + 1
    src = src[:insert_at] + PERMS + src[insert_at:]

    with open(path, "w") as f:
        f.write(src)
    print(f"added ACCESS_COARSE_LOCATION/ACCESS_FINE_LOCATION to {path}")

if __name__ == "__main__":
    main()
