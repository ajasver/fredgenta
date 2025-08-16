const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  getAudioDevices: () => ipcRenderer.invoke('get-audio-devices'),
  generateSmartName: (prompt, type) => ipcRenderer.invoke('generate-smart-name', prompt, type),
  // Add more secure API methods as needed
});