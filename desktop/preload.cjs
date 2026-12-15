// Tiny bridge for the page: lets the window chrome follow the page theme, and lets the page know it
// runs in the desktop app (the terminal's shortcut help then drops the browser caveats).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ccDesktop", {
  setTheme: (t) => ipcRenderer.send("cc:theme", String(t)),
});
