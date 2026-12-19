# Keesidian for Android

A native Kotlin shell (package `com.keesidian.app`, minSdk 24, targetSdk 34) that hosts the bundled
Keesidian web app in a full-screen WebView at `https://appassets.androidplatform.net/`
(androidx.webkit `WebViewAssetLoader`, so the origin is secure: IndexedDB, service workers and
clipboard work). The web app talks to your self-hosted Keesidian server (`http://lan-ip:port`);
cleartext and mixed content are allowed.

## Build

Requirements: JDK 17, Android SDK (platform 34, build-tools 34), Node. `local.properties` holds `sdk.dir`
(edit it if your SDK lives elsewhere).

    # Windows
    powershell -File android\build-apk.ps1
    # Git Bash / Linux / macOS
    android/build-apk.sh

Both scripts run `npm run build:android` in `../web`, copy `web/dist-android` to
`app/src/main/assets/www`, run `gradlew assembleDebug` and write `../dist/Keesidian.apk`
(pass `-SkipWeb` / `--skip-web` to reuse an existing web build). The APK is signed with the debug key.

## Sideload

1. On the phone: Settings -> Security (or Apps -> Special access) -> allow "Install unknown apps" for your
   file manager / browser.
2. Copy `Keesidian.apk` to the phone and open it, or over USB with debugging enabled:
   `adb install -r dist/Keesidian.apk`
3. Open Keesidian and enter your server address on the "Connect to server" screen, e.g.
   `http://192.168.1.20:8080` (the phone must reach the server; use the LAN IP, not `localhost`).

## Native bridge

`window.KeesidianNative` is defined before the page scripts run:

| Member | Description |
|---|---|
| `isNative` | `true` |
| `platform` | `"android"` |
| `appVersion` | e.g. `"1.0.0"` |
| `openExternal(url)` | open http(s)/mailto/tel in the system app |
| `setStatusBarColor(hex, isLight)` | colours the area behind the system bars; `isLight` = background is light (dark icons) |
| `share(text)` | Android share sheet |
| `onBackPressed` | optional hook assigned by the web app: `() => boolean`; return `true` if it consumed the back press. Otherwise the shell uses `history.back()` / WebView history, then sends the app to the background |

Safe areas: the shell pads the WebView by status/navigation bars, display cutout and the on-screen keyboard
natively, so `env(safe-area-inset-*)` is `0` inside the page and the viewport already excludes the bars.
File inputs open the system picker plus a camera capture option for images (no runtime permission needed).
Non-app links (`target=_blank`, other hosts) open in the browser.
