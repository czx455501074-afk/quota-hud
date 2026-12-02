'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('hud', {
  init: () => ipcRenderer.invoke('hud:init'),
  refresh: () => ipcRenderer.invoke('hud:refresh'),
  getSettings: () => ipcRenderer.invoke('hud:settings:get'),
  patchSettings: (p) => ipcRenderer.invoke('hud:settings:patch', p),
  resetSettings: () => ipcRenderer.invoke('hud:settings:reset'),
  openSettings: () => ipcRenderer.invoke('hud:settings:open'),
  windowAction: (action, payload) => ipcRenderer.invoke('hud:window', action, payload),
  power: (uuid, action) => ipcRenderer.invoke('hud:power', uuid, action),
  pickBackground: () => ipcRenderer.invoke('hud:pick-background'),
  openExternal: (url) => ipcRenderer.invoke('hud:open-external', url),
  copyText: (text) => ipcRenderer.invoke('hud:copy', text),
  autosize: (height) => ipcRenderer.invoke('hud:autosize', height),
  scanLogins: () => ipcRenderer.invoke('hud:logins:scan'),
  checkinRun: (only) => ipcRenderer.invoke('hud:checkin:run', only),
  checkinStatus: () => ipcRenderer.invoke('hud:checkin:status'),
  debugWindow: () => ipcRenderer.invoke('hud:debug:window'),
  log: (level, scope, message, extra) => ipcRenderer.send('hud:log', { level, scope, message, extra }),
  logPath: () => ipcRenderer.invoke('hud:logs:path'),
  logInfo: () => ipcRenderer.invoke('hud:logs:info'),
  openLogs: () => ipcRenderer.invoke('hud:logs:open'),
  backdropGet: () => ipcRenderer.invoke('hud:backdrop:get'),
  onState: on('hud:state'),
  onProgress: on('hud:progress'),
  onSettings: on('hud:settings'),
  onCollapsed: on('hud:collapsed'),
  onDock: on('hud:dock'),
  onCheckin: on('hud:checkin'),
  onBackdrop: on('hud:backdrop'),
});
