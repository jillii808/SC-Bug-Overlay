<p align="center"><img src="docs/icon.png" alt="SC Bug Overlay icon" width="128"></p>

# SC Bug Overlay

A Windows companion for collecting Star Citizen bug reports: capture a screenshot, the previous minute of screen video, and Game.log; group repeated incidents; then prepare evidence for the Issue Council.

**Early user-testing release.** Windows x64 only. Community-made; not affiliated with or endorsed by Cloud Imperium Games.

## Quick install (3 steps)

1. Go to the [**latest release**](https://github.com/jillii808/SC-Bug-Overlay/releases/tag/v1.1.12) and scroll down to **Assets**.
2. Download **SC-Bug-Overlay-Setup-*.exe** and run it. If Windows warns the app is unsigned, click **More info** then **Run anyway**.
3. Launch **SC Bug Overlay** from the Start menu, set your StarCitizen folder, and press **F6** in game to capture a bug.

Do **not** download "Source code (zip)" or "Source code (tar.gz)"; those are not the app. The Chrome extension is optional and included in the installer (see below).

## Download and install (details)

**[Download the Windows installer](https://github.com/jillii808/SC-Bug-Overlay/releases/download/v1.1.12/SC-Bug-Overlay-Setup-1.1.12.exe)** · [Release notes and other downloads](https://github.com/jillii808/SC-Bug-Overlay/releases/tag/v1.1.12) · [Report a bug](https://github.com/jillii808/SC-Bug-Overlay/issues/new?template=bug_report.md)

Open this repository's **Releases**, choose the newest testing release, and download **SC-Bug-Overlay-Setup-1.1.12.exe**. Run that one installer, then launch SC Bug Overlay from the Start menu. The installer is unsigned, so Windows may show an unknown-publisher warning. Do not disable Windows security protections.

1. Choose whether to enable recording at first launch. Recording captures the selected display, including other apps, without audio.
2. Right-click the floating bug or tray icon (or use the form's **…** menu). Set your **StarCitizen game folder** and **Record display**. Select the StarCitizen folder containing LIVE/PTU, or a channel folder containing build_manifest.id.
3. If recording is paused, choose **Resume recording**. Allow about a minute to build the video buffer.
4. Press **F6** to capture and describe an incident. **Shift+F6** saves a quick capture.
5. **Document this incident** saves locally. **Save & prepare for Issue Council** prepares evidence and opens the browser; the desktop reporter hides to leave the browser accessible.

## Optional browser helper

The desktop recorder works without the browser extension. Automatic Issue Council filling requires one additional setup step:

1. In the app menu choose **Optional browser extension folder**.
2. Open `chrome://extensions`, `brave://extensions`, or `edge://extensions` in that browser.
3. Enable **Developer mode**, select **Load unpacked**, and choose the extension folder opened by the app.
4. After an update, reload **SC Bug Filler** in the extensions page, then refresh Issue Council. Preserve any browser-only edits before refreshing.

The helper fills supported fields and advances through ordinary Next/Continue steps. Review possible duplicates, choose ambiguous categories, and review the final report yourself. It never submits a report.

When you open **Add evidence**, the helper adds supported files from the prepared pack to the upload control. The site may upload these immediately. Check the site's upload results and choose **Save evidence** yourself. The helper temporarily hides while a dialog is open, then returns. A file being added to the form is not confirmation of successful server upload.

## What stays on your computer

Reports default to your Windows Documents folder under **SC Bug Reports** (which may be in OneDrive). You can choose another folder in the app. Incidents include descriptions, screenshots, game logs, optional system specs, and video when available. Review these before sharing: screenshots can contain other apps and logs may contain account/session details.

Local-only documentation does not activate the browser helper. Preparing a report makes its selected evidence available to the extension through a local-only bridge on `127.0.0.1:47213`. The helper operates on the Issue Council website. The app does not automatically post reports or upload video to a hosting service.

The evidence pack excludes video files: Issue Council's observed upload form accepts JPG/PNG/GIF and TXT/XML/LOG/INI, up to 25 MB per file. Large text/log files are split conservatively; clips remain local and can be shared through a YouTube/Vimeo URL. Site limits and form structure may change.

## Testing and feedback

Please start with a genuine incident and review the evidence before submitting anything. Use this repository's **Issues → Bug report** template for problems with this tool. Include app/extension versions, Windows version, browser, expected behavior, and steps to reproduce. Redact private information; do not post raw Game.log or screenshots containing personal data by default.

Useful checks:
- First install: enable/pause recording and select the correct game folder/display.
- Capture: verify screenshot, log, build, and roughly one minute of video after buffering.
- Save two incidents under one issue and prepare a combined evidence pack.
- Check title/category filling, manual edits, duplicate review, and attachment handling.
- Quit, restart, and confirm settings and saved incidents remain available.

## Known limitations

- This is an unsigned testing build, not a Microsoft Store or browser-store release.
- Browser extension installation and reloading are manual.
- Build detection chooses the installed channel with the most recently modified Game.log; confirm it is the channel you used.
- Server information is the last observation in the log, not a guaranteed live server lookup.
- Website changes, upload errors, file limits, and unsupported form fields may require manual correction.
- Closing the form collapses it; choose **Quit** in its menu to stop the app and recorder.
- Uninstall through Windows **Installed apps**. Saved reports are retained.

## Develop

Install Node.js/npm and use a Windows x64 machine:

```powershell
npm ci
npm start
npm run dist
```

The installer is written to `dist/`. `npm run selftest` records the desktop briefly to test the recorder; use only when that capture is intended. For category inference tests run `node extension/test/category.test.cjs`. The browser fixtures in `extension/test/` use synthetic reports; `node extension/test/regression-server.cjs` serves them locally at `http://127.0.0.1:47832`.

See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for bundled dependencies and upstream source information.
