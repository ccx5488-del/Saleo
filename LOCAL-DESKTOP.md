# SALEO local desktop bootstrap

## What this adds

- A Windows launcher for the existing Bun + SQLite server.
- Builds the client and server before launching; it refuses to start if the build fails.
- Stores the SQLite database under `%LOCALAPPDATA%\SALEO\data\saleo.sqlite`, outside the source folder, so replacing application files does not overwrite the database.
- Opens the local app at `http://127.0.0.1:8787/`. The desktop browser uses the same-origin `/actions` API and does not ask for a server URL.

## Important scope and limitations

This is a local desktop bootstrap, not a completed Android embedded-server implementation. The current Android app still requires a central server URL because the backend uses Bun's `bun:sqlite` runtime and is not packaged as an Android native service. Do not install this branch as a final APK or claim offline Android support.

The launcher requires Bun and PowerShell. It is intended for supported modern Windows versions; Windows 7 compatibility is not claimed. A first launch needs internet access to download npm packages. After dependencies are installed, the application database is local and the server itself does not require internet access.

## Launch

Run `Start-SALEO.bat`. The script installs dependencies, builds the app, starts the local server, checks `/health`, and opens the browser.

## Data safety

Back up `%LOCALAPPDATA%\SALEO\data\saleo.sqlite` (and its SQLite WAL/SHM files only after the app is stopped). Never delete this folder when updating the application.

## Not yet delivered

- Android embedded local backend / SQLite migration.
- Multi-device internet sync and a durable hosted server.
- Verified APK and Windows installer artifacts.
- Automated build/test results for this branch.
