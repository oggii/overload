// Renderer bridge: one request channel, one event channel. No Node access in the page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overload', {
  call: (name, args) => ipcRenderer.invoke('call', name, args),
  on: (cb) => {
    const fn = (_e, name, payload) => cb(name, payload);
    ipcRenderer.on('event', fn);
    return () => ipcRenderer.removeListener('event', fn);
  },
});
