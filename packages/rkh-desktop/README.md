# RingKo Desktop

Electron host for the RingKo agent harness.

- Package: `@ringko-ai/rkh-desktop` (`private: true`).
- One window pointed at the shared WebUI served by a local backend.
- Reuses the shared backend and WebUI; owns windows, native integration, the
  backend process lifecycle, and packaging.

## What the host does

- Starts the RingKo web frontend for a workspace and waits for the loopback URL
  it announces. Candidate order: configured CLI, CLI staged beside the app,
  `ringko` on `PATH` (including the npm batch shim on Windows), then a source
  checkout under Bun while developing.
- Stops the previous backend before a restart, so one workspace never ends up
  with two servers; closing the window releases the frontend lease.
- Keeps window geometry, workspace, CLI path, config path, and an optional
  explicit server URL in `%APPDATA%/RingKo/desktop.json` (atomic writes).
- Paints the native window, the startup page, and the failure page in the
  system theme (`nativeTheme`), so neither startup nor a dark/light switch
  flashes the wrong background.
- Writes backend output to `%APPDATA%/RingKo/logs/backend.log` with one rotated
  predecessor, and shows the captured output on the failure page.
- Restricts the renderer: no Node integration, context isolation, sandboxed,
  all permission requests denied except clipboard writes, external links handed
  to the system browser, and one instance per user.
- Lives in the system tray: closing the window can ask, minimize to the tray,
  or quit (`closeAction`); the tray menu also controls the window, the backend,
  and quitting.

## Tray and window lifecycle

- Closing the window follows `closeAction` (default `ask`): the app prompts
  with **Minimize to Tray** and **Quit**. `minimize` hides without asking, and
  `quit` closes the app. Minimizing keeps the backend and its frontend lease
  alive; **Quit RingKo** from the tray stops them. The first time a window is
  hidden this way a native notification explains where it went (`trayHintShown`
  is remembered).
- Before hiding or quitting, the app asks the backend which sessions are still
  running (`/api/sessions`). The close prompt names them, `quit` asks for
  confirmation before interrupting them, and a minimize raises a notification
  that the work continues in the tray. A backend that cannot answer (down,
  timeout, malformed reply) is treated as idle so closing never hangs.
- The tray menu shows the backend state (starting, running with its URL, failed,
  stopped), toggles the window, opens the URL in a browser, copies the URL,
  restarts the backend, picks the close action (**Ask Each Time**, **Minimize to
  Tray**, **Quit**), opens the log or the preferences file, and quits.
- On Windows and Linux a left click on the tray icon toggles the window; on
  macOS a click opens the menu, as the platform expects.
- `--hidden` starts the app straight in the tray. The installer's login item
  (`openAtLogin`, packaged Windows/macOS builds only) registers that switch, so
  a login launch never steals focus. macOS login launches are detected through
  `wasOpenedAtLogin`.
- A quit asks the backend to stop through its own endpoint first, but only
  when the desktop holds the only frontend lease; a shared backend keeps serving
  other clients and the web child just drops its lease. The child is then waited
  for and killed after 5s if it stays up. A quit also cancels an in-flight
  backend start and waits for it to settle, so quitting during startup cannot
  orphan the spawned server.
- Backend failures that happen while the window is hidden also raise a
  notification; clicking it restores the window.
- On macOS a fullscreen window leaves fullscreen before it is hidden; hiding it
  directly would leave an empty black space over the desktop.
- A system shutdown or log-out is never blocked by a close prompt: macOS and
  Linux report it through `powerMonitor.shutdown`, Windows through the window's
  `session-end` event. The backend is still stopped, but without the HTTP drain
  so log-out is not delayed.
- A quit requested from the tray menu asks the same running-session question as
  the window; the dialog has no owner window, so a hidden window stays hidden.
- If the tray icon cannot be loaded (missing asset, unsupported session) the
  window is the only entry point: `--hidden` is ignored and closing quits.
- Tray and window icons are rasterized from `icon/ringko.svg` by
  `pnpm --filter @ringko-ai/rkh-desktop icons`; packaging ships them as
  `resources/icons`. Windows gets a multi-resolution `ringko.ico`
  (16-256 px) whose small frames thicken the brand stroke so the ring stays
  legible in a taskbar slot.
- Windows shell identity is `ai.ringko.desktop` for packaged builds (the same
  id the installer writes into its shortcuts) and `ai.ringko.desktop.dev` in
  development. Keeping them apart stops a development window — hosted by
  `electron.exe` — from seeding the packaged app's taskbar icon in the shell
  icon cache.

## Development

```bash
pnpm --filter @ringko-ai/rkh-desktop build   # bundle the main process
pnpm --filter @ringko-ai/rkh-desktop start   # launch with the real Electron runtime
pnpm --filter @ringko-ai/rkh-desktop test    # unit tests
```

## Packaging

```bash
pnpm build:npm:local                              # build the standalone CLI into dist/
pnpm --filter @ringko-ai/rkh-desktop dist         # installer (dmg / AppImage equivalent per target)
```

`scripts/prepare-backend.mjs` stages the CLI **with its `webui` (and `native`)
sidecars** as an extra resource, so an installed app does not depend on a
separate global install. The sidecar is the WebUI build that shipped with the
CLI, so rebuild the CLI (`pnpm build:npm:local`, or `compile.mjs`) after
changing the web client; the newest `dist/ringko*.exe` wins when several exist. A binary without its asset directory answers 404, which
is why the launcher only accepts a bundled CLI whose `webui/index.html` exists. Packaging fails when
no binary exists for the target platform; set `RINGKO_DESKTOP_CLI` to stage a
specific build. Installers are written to `dist/installers`.

If unpacking the cached Electron distribution stalls (observed behind some
antivirus or proxy setups), point the packer at the already installed copy:

```bash
node scripts/prepare-backend.mjs
./node_modules/.bin/electron-builder --dir -c.electronDist=node_modules/electron/dist
```

## Troubleshooting

### The app exits immediately with code -2147483645 / 0x80000003

Chromium refuses to start when its own files carry a **Low integrity** mandatory
label (a Windows sandbox leftover). The browser process aborts with
`STATUS_BREAKPOINT` before any JavaScript runs, so nothing is logged and no
window appears. Restore the normal Medium label on the Electron tree:

```powershell
$me = whoami
$dist = "packages/rkh-desktop/node_modules/electron/dist"
icacls $dist /grant "${me}:(OI)(CI)(WO)" /T /C
icacls $dist /setintegritylevel "(OI)(CI)Medium" /T /C
```

The same command with `E:\Code` (or another tagged root) cleans a whole
workspace; it only rewrites the integrity label and leaves the DACL intact.
Installs into a normal user directory are not affected.

### The window stays invisible or blank

The window is revealed on first paint, with a 1.5 s fallback so a stalled
compositor cannot leave it hidden. A blank page after that means the renderer
never started; check the Electron tree label above.

## CLI distribution boundary

The published `@ringko-ai/rkh` CLI is built independently by
`packages/tui/scripts/pack-npm.mjs`. It publishes an explicit file allowlist and
does not depend on this workspace or Electron. Global CLI installation therefore
does not install the desktop host, while the desktop installer ships its own CLI
resource. Dependencies point from the desktop host toward shared packages, never
the other way around.