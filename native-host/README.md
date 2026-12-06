# YouTube Cacher native download helper (Windows)

The MV3 extension cannot launch a command-line program or install one by itself. This separately installed Windows helper provides the Chrome Native Messaging bridge. It downloads after the extension marks a video eligible and the user enables automatic downloading.

## Install

1. From this folder, run `powershell -ExecutionPolicy Bypass -File .\install.ps1`. The script compiles the small helper with the Windows .NET Framework compiler and registers it for your Windows user; it does not need administrator rights. If your extension ID differs from the default for this workspace, pass it with `-ExtensionId` (find it at `chrome://extensions`).
2. Reload the unpacked extension in Chrome and restart Chrome.
3. In the extension dashboard, use **Choose download folder** to pick any writable folder in Windows. The helper creates a `videos` subfolder and writes a persistent `.youtube-cacher-folder-id` marker there.
4. Use **Connect download folder** in the extension dashboard and select that exact same folder so Chrome can verify the identity marker.
5. Optionally enable automatic downloads.

The helper first looks for `yt-dlp.exe` on `PATH`. If absent, it installs the standalone Windows binary into `%LOCALAPPDATA%\YouTube Cacher\bin` from the official yt-dlp GitHub release on the first queued download. It uses a single-file MP4/WebM-compatible format selection and does not pass cookies, extract browser credentials, or invoke a shell.

Downloads are written as `videos/<YouTube ID>.<extension>` beneath the selected native folder. The extension records the matching relative path in IndexedDB, and local playback opens it only if the user selected the same library folder and granted its read permission.

The helper does not use browser cookies or credentials to access private videos.

## Uninstall

Run `powershell -ExecutionPolicy Bypass -File .\uninstall.ps1` to remove the Chrome native-host registration. It leaves downloaded videos and the helper files untouched.
