# Third-party components

The Windows distribution includes Electron and Chromium notices in its installation directory. JavaScript dependency versions and upstream package references are recorded in package-lock.json. Dependencies retain their own licenses.

## FFmpeg

Screen recording uses the standalone FFmpeg executable distributed by ffmpeg-static 5.3.0, binary release b6.1.1. The bundled Windows x64 executable identifies itself as FFmpeg 6.1.1-essentials_build-www.gyan.dev, GPL v3.

- Binary distributor and build metadata: https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1
- FFmpeg source revision: https://github.com/FFmpeg/FFmpeg/commit/e38092ef93
- Build provider: https://www.gyan.dev/ffmpeg/builds/
- Package source: https://github.com/eugeneware/ffmpeg-static

The upstream build README (including configuration and external-library versions) and license are copied into third-party/ for reference, and shipped beside ffmpeg.exe in the application resources. FFmpeg is a separate process; it has not been modified by this project.
