# GitHub Client for Supernote Nomad

A lightweight GitHub WebView client for the Supernote Nomad e-ink tablet.

## Features

- GitHub web UI: issues, pull requests, notifications and code review
- A full-width Copilot workspace, with an expandable menu for GitHub, feedback,
  back, forward and persistent web text-size controls
- A private feedback editor for observations and ideas; save locally, then copy
  into a chat or explicitly share via another app
- Persistent login via cookie storage (no re-authentication after reboot)
- Back-button navigation within the app
- Horizontal progress bar — minimal e-ink refresh disturbance
- No background services or polling — zero battery drain when idle

## Chat and feedback

Tap **Sign in** and use the same GitHub account that owns your Copilot plan.
Then tap **Chat**. **Your plan** opens GitHub's Copilot settings so you can
check your access. A personal subscription is attached to your GitHub account;
there is no separate Nomad invitation or subscription. For an organization plan,
an administrator must assign you a Copilot seat. The app cannot verify your plan.

Tap **Menu** to reveal the workspace rail. Use **Chat** and **GitHub** to switch
pages, and **A-** / **A+** to
adjust web text size (80–160%). Back and Forward navigate the web history.
Chat history, repository selection and available agent actions are provided by
GitHub's site, not by native VS Code agents.

Chat availability, usage limits and
features depend on your GitHub account, GitHub's website and the device's Android
System WebView. This is GitHub's web experience, not a native GitHub Mobile app
or an offline chatbot. Internet access is required.

Some Nomads ship with an old Android System WebView. The app supplies two
missing JavaScript features used by GitHub at page startup on github.com only;
this is not a substitute for a current WebView, and future GitHub changes may
require an update. The app reports when its WebView cannot install this
compatibility script. It does not change the device's system WebView.

Tap **Feedback** to write observations as you use your Nomad. **Save** keeps the
text in the app's private, non-backed-up storage; it survives app restarts but
is deleted when the app is uninstalled or its data is cleared. Save before
leaving the editor. **Save & copy** puts the text on the Android clipboard so
you can paste it into Copilot Chat; **Save & share** opens Android's share
chooser. Clipboard contents may be accessible to other apps or the system.
Feedback is never sent automatically, and Copilot cannot access these notes
until you explicitly paste or share them. Sending feedback does not automatically
change the app or train Copilot: ask for a change in chat and review any resulting
code and installation steps. Do not include passwords or other secrets.

## Build

```bash
cd github-client
./gradlew assembleDebug --no-daemon
# APK: app/build/outputs/apk/debug/app-debug.apk
```

The compatibility checks can be run with `node tests/github-compat.test.js`.

## Sideload to Supernote Nomad

### Via `adb-install.ps1` (Windows, from repo root)

```powershell
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App github -Variant debug
```

### Manual ADB

1. Enable *Developer options* and *USB debugging* on the Nomad.
2. Connect via USB cable to your laptop.
3. Run:
   ```bash
   adb install app/build/outputs/apk/debug/app-debug.apk
   ```
4. Launch **GitHub** from the Nomad app drawer.

## E-ink optimisations

| Setting | Value | Reason |
|---|---|---|
| `hardwareAccelerated` | `false` | Avoids GPU activity on e-ink |
| Window animations | disabled | Prevents ghost-image artefacts |
| Background polling | none | Zero drain when idle |
| Cookie persistence | on | Avoids repeated authentication |

The native workspace uses a black-and-white palette and static controls. On
github.com, the app requests GitHub's light theme for the current page without
changing your account's appearance setting. GitHub controls its web content;
some pages, images or animations may still be dark or coloured.
The GitHub mark is from [Octicons](https://github.com/primer/octicons); its MIT
license is included in the app as `assets/octicons-license.txt`.
