// SOLACE main process: window management and the Python computation backend.
const { app, BrowserWindow, ipcMain, dialog, nativeTheme, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

let win = null;
let backend = null;
let buffer = '';
let nextId = 1;
let engineState = { state: 'starting' }; // last known engine state (for late subscribers)
const pending = new Map(); // id -> { webContents, channelId }

function pythonCommand() {
  if (process.env.SOLACE_PYTHON) return process.env.SOLACE_PYTHON;
  return process.platform === 'win32' ? 'python' : 'python3';
}

function startBackend() {
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', OMP_NUM_THREADS: '2' };
  if (app.isPackaged) {
    // installed version: self-contained engine and bundled research files
    const engineDir = path.join(process.resourcesPath, 'engine');
    env.SOLACE_PAPERS_ROOT = path.join(process.resourcesPath, 'papers');
    backend = spawn(path.join(engineDir, 'solace-engine.exe'), [], { cwd: engineDir, env, windowsHide: true });
  } else {
    const script = path.join(__dirname, 'backend', 'server.py');
    backend = spawn(pythonCommand(), ['-u', script], { cwd: path.join(__dirname, 'backend'), env, windowsHide: true });
  }
  buffer = '';
  backend.stdout.setEncoding('utf8');
  backend.stdout.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'ready') {
        send('backend-status', { state: 'ready', root: msg.data.root });
        continue;
      }
      send('backend-message', msg);
      if (msg.type === 'result' || msg.type === 'error') pending.delete(msg.id);
    }
  });
  backend.stderr.setEncoding('utf8');
  backend.stderr.on('data', (d) => send('backend-log', d));
  backend.on('error', (err) => send('backend-status', { state: 'error', message: `Could not start Python: ${err.message}` }));
  const proc = backend;
  proc.on('exit', (code) => {
    for (const id of pending.keys()) send('backend-message', { id, type: 'error', data: { message: 'Computation stopped.' } });
    pending.clear();
    if (proc === backend) send('backend-status', { state: 'stopped', code });
  });
  send('backend-status', { state: 'starting' });
}

function send(channel, payload) {
  if (channel === 'backend-status') engineState = payload;
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  const dark = nativeTheme.shouldUseDarkColors;
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    title: 'SOLACE',
    backgroundColor: dark ? '#202020' : '#f3f3f3',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: dark ? '#202020' : '#f3f3f3', symbolColor: dark ? '#ffffff' : '#1b1b1b', height: 40 },
    icon: path.join(__dirname, 'renderer', 'assets', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  // Developer aid: SOLACE_SNAPSHOT=<file.png> [SOLACE_SNAPSHOT_JS=<script>] saves a screenshot and quits.
  if (process.env.SOLACE_SNAPSHOT) {
    win.webContents.once('did-finish-load', async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await wait(Number(process.env.SOLACE_SNAPSHOT_WAIT || 6000));
      if (process.env.SOLACE_SNAPSHOT_JS) {
        try { await win.webContents.executeJavaScript(process.env.SOLACE_SNAPSHOT_JS); } catch (e) { console.error(e); }
        await wait(Number(process.env.SOLACE_SNAPSHOT_AFTER || 3000));
      }
      const img = await win.webContents.capturePage();
      fs.writeFileSync(process.env.SOLACE_SNAPSHOT, img.toPNG());
      app.quit();
    });
  }
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  nativeTheme.on('updated', () => {
    const d = nativeTheme.shouldUseDarkColors;
    try { win.setTitleBarOverlay({ color: d ? '#202020' : '#f3f3f3', symbolColor: d ? '#ffffff' : '#1b1b1b' }); } catch {}
    send('theme-changed', d ? 'dark' : 'light');
  });
}

ipcMain.handle('run', (event, cmd, params) => {
  if (!backend || backend.exitCode !== null) startBackend();
  const id = nextId++;
  pending.set(id, true);
  backend.stdin.write(JSON.stringify({ id, cmd, params }) + '\n');
  return id;
});

ipcMain.handle('restart-backend', () => {
  if (backend) { try { backend.kill(); } catch {} }
  startBackend();
  return true;
});

ipcMain.handle('save-file', async (event, defaultName, content) => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: defaultName,
    filters: [{ name: defaultName.endsWith('.csv') ? 'CSV' : 'JSON', extensions: [defaultName.split('.').pop()] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, content, 'utf8');
  return filePath;
});

ipcMain.handle('engine-state', () => engineState);
ipcMain.handle('theme', () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'));
ipcMain.handle('set-theme', (e, mode) => { nativeTheme.themeSource = mode; return true; });

app.whenReady().then(() => {
  createWindow();
  startBackend();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (backend) { try { backend.kill(); } catch {} }
  if (process.platform !== 'darwin') app.quit();
});
