// Secure bridge between the user interface and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const listeners = new Map(); // request id -> { onProgress, resolve, reject }

ipcRenderer.on('backend-message', (_e, msg) => {
  const l = listeners.get(msg.id);
  if (!l) return;
  if (msg.type === 'progress') l.onProgress && l.onProgress(msg.data);
  else if (msg.type === 'result') { listeners.delete(msg.id); l.resolve(msg.data); }
  else if (msg.type === 'error') { listeners.delete(msg.id); l.reject(msg.data); }
});

contextBridge.exposeInMainWorld('solace', {
  run: async (cmd, params = {}, onProgress = null) => {
    const id = await ipcRenderer.invoke('run', cmd, params);
    return new Promise((resolve, reject) => listeners.set(id, { onProgress, resolve, reject }));
  },
  restartBackend: () => ipcRenderer.invoke('restart-backend'),
  saveFile: (name, content) => ipcRenderer.invoke('save-file', name, content),
  theme: () => ipcRenderer.invoke('theme'),
  setTheme: (mode) => ipcRenderer.invoke('set-theme', mode),
  onBackendStatus: (fn) => { ipcRenderer.on('backend-status', (_e, s) => fn(s)); ipcRenderer.invoke('engine-state').then(fn); },
  onThemeChanged: (fn) => ipcRenderer.on('theme-changed', (_e, t) => fn(t)),
  onLog: (fn) => ipcRenderer.on('backend-log', (_e, t) => fn(t)),
});
