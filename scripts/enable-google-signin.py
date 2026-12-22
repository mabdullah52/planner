#!/usr/bin/env python3
"""Turn on the native Google provider inside @capacitor-firebase/authentication.

That plugin keeps the Google Sign-In classes (androidx.credentials,
play-services-auth, googleid) out of the APK by default -- its own
android/build.gradle only adds them with `implementation` (actually bundled)
when the root project defines `ext.rgcfaIncludeGoogle = true`; otherwise
they're `compileOnly` (visible to the compiler, absent at runtime). Without
this, signInWithGoogle() can still trigger the system account picker (that
part is Play Services/Credential Manager at the OS level, not our APK), but
turning the picked account into a credential needs classes this build never
packaged, so the sign-in silently goes nowhere after the user taps their
account -- exactly what was reported.

Run this against android/variables.gradle after `npx cap add android`
regenerates it (the android/ directory isn't committed -- it's recreated
from scratch on every CI run).

Usage: python3 scripts/enable-google-signin.py android/variables.gradle
"""
import sys

def main():
    if len(sys.argv) != 2:
        sys.exit("usage: enable-google-signin.py <path-to-variables.gradle>")
    path = sys.argv[1]
    with open(path) as f:
        src = f.read()

    if "rgcfaIncludeGoogle" in src:
        print("rgcfaIncludeGoogle already set, leaving variables.gradle untouched")
        return

    marker = "ext {\n"
    idx = src.find(marker)
    if idx == -1:
        sys.exit("could not find 'ext {' block in variables.gradle")
    insert_at = idx + len(marker)
    src = src[:insert_at] + "    rgcfaIncludeGoogle = true\n" + src[insert_at:]

    with open(path, "w") as f:
        f.write(src)
    print(f"set rgcfaIncludeGoogle = true in {path}")

if __name__ == "__main__":
    main()
