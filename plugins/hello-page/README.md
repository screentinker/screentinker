# Hello page

Sample ScreenTinker plugin for **dashboard pages**: it adds a "Hello page" link under a **Plugins**
group in the dashboard sidebar, and opens `public/hello.html` inside the dashboard.

## Install

1. Enable plugins on the server (off by default) and restart:

   ```
   PLUGINS_ENABLED=true
   ```

2. On a git checkout the bundled copy under `plugins/hello-page` is already discovered. Otherwise copy
   this folder to `$DATA_DIR/plugins/hello-page`.

3. Sign in as a platform admin, **Platform** > **Plugins**, enable **Hello page**. Restart again.

4. Reload the dashboard. **Plugins** > **Hello page** shows the context the dashboard sends a page:
   workspace id, your role, the theme and the language. Switch the theme in **Settings** and the page
   follows.

## What it shows

- `plugin.json` declares the page under `dashboard.pages`. Nothing is registered at runtime.
- `public/hello.html` loads `/plugins/_sdk.js`, which does the handshake with the dashboard and links
  the dashboard's theme variables (`var(--bg-primary)`, `var(--accent)`, ...).
- The context is shown with `textContent`.

Plugin pages are **not sandboxed**: the frame is same-origin with the dashboard and runs with the same
trust as the plugin's server code. Read [`docs/plugins.md`](../../docs/plugins.md) "Dashboard pages"
before you write one, and do not enable a folder you have not read.
