#!/usr/bin/env python3
"""Point the generated Android project's release build at the persistent
release keystore, using the keystore path/passwords/alias the CI workflow
puts in the environment (ANDROID_KEYSTORE_PATH, ANDROID_KEYSTORE_PASSWORD,
ANDROID_KEY_ALIAS). Run this against android/app/build.gradle after
`npx cap add android` regenerates it and before the Gradle build, since the
android/ directory is not committed to the repo -- it's recreated from
scratch on every CI run and the Capacitor template ships with no
signingConfig at all, so a release build would otherwise come out unsigned.

Usage: python3 scripts/wire-android-signing.py android/app/build.gradle
"""
import sys

SIGNING_CONFIG = """    signingConfigs {
        release {
            storeFile file(System.getenv("ANDROID_KEYSTORE_PATH") ?: "release.keystore")
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
        }
    }
"""

def main():
    if len(sys.argv) != 2:
        sys.exit("usage: wire-android-signing.py <path-to-app-build.gradle>")
    path = sys.argv[1]
    with open(path) as f:
        src = f.read()

    if "signingConfigs" in src:
        print("signingConfigs block already present, leaving build.gradle untouched")
        return

    marker = "android {\n"
    idx = src.find(marker)
    if idx == -1:
        sys.exit("could not find 'android {' block to insert signingConfigs into")
    insert_at = idx + len(marker)
    src = src[:insert_at] + SIGNING_CONFIG + src[insert_at:]

    # Match whatever whitespace the template actually uses for the release block.
    needle = "release {\n            minifyEnabled true"
    if needle not in src:
        sys.exit("could not find the release buildType block to attach signingConfig to")
    # Every prior build of this app (always assembleDebug) ran unminified, so
    # this is the first time R8 would touch it. Capacitor's own plugin bridge
    # relies on reflection to discover plugin classes at runtime, and without
    # carefully audited keep rules for every plugin (including third-party
    # ones like @capacitor-firebase/authentication), R8 shrinking/obfuscation
    # can silently break native plugin calls and page layout while still
    # producing an app that installs and partially renders -- exactly what
    # broke the UI and native Google Sign-In button in the first minified
    # build. There's no real benefit to shrinking a thin WebView wrapper
    # whose actual logic lives in www/index.html, so turn it off rather than
    # chase keep-rule gaps one plugin at a time.
    src = src.replace(
        needle,
        "release {\n            signingConfig signingConfigs.release\n            minifyEnabled false",
        1,
    )

    with open(path, "w") as f:
        f.write(src)
    print(f"wired release signingConfig into {path}")

if __name__ == "__main__":
    main()
