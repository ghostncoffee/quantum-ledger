'use strict';

const { app, BrowserWindow, nativeTheme, shell, dialog } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');

// Single instance lock — focus existing window if user double-launches
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// The user asked to delete everything, and the app closed for that. Must come before
// anything in the folder is opened.
if (app.isPackaged) {
  const { finishDeletion } = require('./server-dist/lib/deleteData.js');
  const folder = app.getPath('userData');
  const deletion = finishDeletion(folder);
  if (deletion?.left.length) {
    dialog.showErrorBox('Some files could not be deleted', deletion.dataLeft
      ? `Another program is using them:\n\n${deletion.left.join('\n')}\n\nClose that program and open Quantum Ledger again to delete the rest, or delete the files yourself.`
      : `Your data is deleted, but these files are still there:\n\n${deletion.left.join('\n')}\n\nYou can delete them yourself.`);
  }
  if (deletion && (deletion.dataLeft || !deletion.reopen)) {
    app.releaseSingleInstanceLock();
    // Only works if it is empty by now.
    try { fs.rmdirSync(folder); } catch { /* something is left, or the system removes its own file later */ }
    app.exit(0);
    process.exit(0);
  }
}

// Windows only shows notifications from an app whose ID matches its Start menu
// shortcut. The installer gives the shortcut the appId from package.json.
app.setAppUserModelId('io.quantumledger.app');

const PORT = 3001;
let mainWindow = null;
// Finishes an update that was downloaded but not installed yet. Set once the server runs.
let installOnClose = null;

// Disable any Google Safe Browsing or update pings — we want 100% offline
app.commandLine.appendSwitch('disable-features', 'AutoupgradeMixedContent,CertificateTransparencyComponentUpdater');
app.commandLine.appendSwitch('no-proxy-server');

function waitForServer(maxAttempts = 40) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    function check() {
      const req = http.get(`http://127.0.0.1:${PORT}/api/health`, (res) => {
        if (res.statusCode === 200) return resolve();
        retry();
      });
      req.on('error', retry);
      req.setTimeout(500, () => { req.destroy(); retry(); });
    }
    function retry() {
      if (++attempts >= maxAttempts) return reject(new Error(`Server did not start after ${maxAttempts} attempts`));
      setTimeout(check, 300);
    }
    check();
  });
}

/** Returns true if something is already listening on the given url */
function isReachable(url) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(url);
      const req = http.get(
        { hostname: parsed.hostname, port: Number(parsed.port) || 80, path: parsed.pathname || '/', timeout: 800 },
        () => resolve(true)
      );
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
    } catch {
      resolve(false);
    }
  });
}

/** Changes the user's own shortcuts on the desktop, in the Start menu (also those that start with Windows) and on the taskbar. */
function moveShortcuts(isOld, file) {
  const appData = app.getPath('appData');
  const folders = [
    [app.getPath('desktop'), false],
    [path.join(appData, 'Microsoft', 'Windows', 'Start Menu'), true],
    [path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch'), true],
  ];
  for (const [folder, recursive] of folders) {
    let names = [];
    try { names = fs.readdirSync(folder, { recursive }); } catch { /* not every system has it */ }
    for (const name of names) {
      if (!name.toLowerCase().endsWith('.lnk')) continue;
      const shortcut = path.join(folder, name);
      try {
        const { target, icon, iconIndex } = shell.readShortcutLink(shortcut);
        if (!isOld(target)) continue;
        const ownIcon = icon && isOld(icon) ? { icon: file, iconIndex: iconIndex ?? 0 } : {};
        const changed = shell.writeShortcutLink(shortcut, 'update', { target: file, ...ownIcon });
        if (!changed) console.error('[update] Could not change', shortcut);
      } catch { /* not a shortcut to a file */ }
    }
  }
}

app.whenReady().then(async () => {
  // Data lives in the OS user-data folder so it survives app updates
  const dataDir = path.join(app.getPath('userData'), 'data');
  process.env.DATA_DIR = dataDir;
  // For CSV exports: the region decides how Excel reads them, not the language
  process.env.SYSTEM_LOCALE = app.getSystemLocale();

  const isPackaged = app.isPackaged;

  // ── Determine client source and load URL ─────────────────────────────────
  let clientDist = null;
  let loadUrl;

  if (isPackaged) {
    // Production: Express serves the client from the resources folder
    clientDist = path.join(process.resourcesPath, 'client');
    process.env.CLIENT_DIST = clientDist;
    loadUrl = `http://127.0.0.1:${PORT}`;
  } else {
    // Development: prefer Vite (hot-reload); fall back to built client/dist
    const viteUrl = process.env.VITE_URL || 'http://127.0.0.1:5173';
    const viteUp = await isReachable(viteUrl);

    if (viteUp) {
      // Vite dev server is running — use it (hot-reload works)
      loadUrl = viteUrl;
    } else {
      // No Vite — serve the built React app directly from Express
      const builtDist = path.join(__dirname, '..', 'client', 'dist');
      if (fs.existsSync(path.join(builtDist, 'index.html'))) {
        clientDist = builtDist;
        process.env.CLIENT_DIST = clientDist;
      }
      loadUrl = `http://127.0.0.1:${PORT}`;
    }
  }

  // ── Start the Express server ─────────────────────────────────────────────
  // If a server is already listening on PORT (e.g. npm run dev:server), skip
  // starting a second instance so both can coexist without a port conflict.
  const serverAlreadyUp = await isReachable(`http://127.0.0.1:${PORT}/api/health`);

  if (!serverAlreadyUp) {
    const serverEntry = isPackaged
      ? path.join(__dirname, 'server-dist', 'index.js')
      : path.join(__dirname, '..', 'server', 'dist', 'index.js');

    try {
      const server = require(serverEntry);
      await server.startServer(PORT, clientDist ?? undefined, isPackaged ? {
        quit: () => app.quit(),
        openAfterQuit: (file) => app.relaunch({ execPath: file, args: process.argv.slice(1) }),
        moveShortcuts,
      } : undefined);
      installOnClose = server.installOnClose;
    } catch (err) {
      await dialog.showErrorBox('Startup error', String(err));
      app.quit();
      return;
    }

    // Wait until the server is accepting connections
    try {
      await waitForServer();
    } catch (err) {
      await dialog.showErrorBox('Server timeout', String(err));
      app.quit();
      return;
    }
  }

  // Match the title bar and menu to the app, which only has a dark theme
  nativeTheme.themeSource = 'dark';

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0a0e1a',
    title: 'Quantum Ledger',
    icon: isPackaged
      ? path.join(process.resourcesPath, 'icon.png')
      : path.join(__dirname, 'build-assets', 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      // Block any web-accessible resource from making external requests
      webSecurity: true,
    },
  });

  mainWindow.loadURL(loadUrl);

  // Open links that explicitly target _blank in the system browser, not in-app.
  // Only http(s) links are forwarded — other schemes (file:, custom protocol
  // handlers, etc.) are silently dropped.
  mainWindow.webContents.setWindowOpenHandler(({ url: href }) => {
    if (href.startsWith('http://') || href.startsWith('https://')) {
      shell.openExternal(href);
    }
    return { action: 'deny' };
  });

  // Block any navigation away from the app's own pages (defence-in-depth)
  mainWindow.webContents.on('will-navigate', (event, href) => {
    if (!URL.canParse(href) || new URL(href).origin !== new URL(loadUrl).origin) {
      event.preventDefault();
    }
  });

  // Windows is shutting down or signing out, which would cut an installation short.
  mainWindow.on('session-end', () => { installOnClose = null; });

  mainWindow.on('closed', () => { mainWindow = null; });
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('will-quit', () => { installOnClose?.(); });

app.on('window-all-closed', () => {
  app.quit();
});
