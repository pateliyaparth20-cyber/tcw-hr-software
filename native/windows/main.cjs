const { app, BrowserWindow, dialog, session, shell } = require('electron');
const path = require('node:path');

const productName = 'TCW HR Software';
const productionUrl = 'https://hr.techcyberwarrior.in/';
const portalUrl = new URL((!app.isPackaged && process.env.TCW_APP_URL) || productionUrl);
const optionalPermissions = new Map([
  ['media', 'the camera for face verification'],
  ['geolocation', 'your location for attendance and field work'],
]);
const standardPermissions = new Set(['clipboard-sanitized-write', 'fullscreen', 'web-printing']);
const grantedPermissions = new Set();

function isPortal(url) {
  return URL.canParse(url) && new URL(url).origin === portalUrl.origin;
}

function configurePermissions() {
  session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) => (
    isPortal(origin) && isPortal(details.embeddingOrigin || contents?.getURL()) &&
    details.mediaType !== 'audio' &&
    (standardPermissions.has(permission) || grantedPermissions.has(permission))
  ));
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!isPortal(contents.getURL()) || !isPortal(details.requestingUrl) || details.mediaTypes?.includes('audio')) {
      callback(false);
      return;
    }
    if (standardPermissions.has(permission) || grantedPermissions.has(permission)) {
      callback(true);
      return;
    }
    const purpose = optionalPermissions.get(permission);
    const parent = BrowserWindow.fromWebContents(contents);
    if (!purpose || !parent) {
      callback(false);
      return;
    }
    void dialog.showMessageBox(parent, {
      type: 'question',
      title: productName,
      message: `Allow ${productName} to access ${purpose}?`,
      buttons: ['Allow', 'Deny'],
      defaultId: 1,
      cancelId: 1,
    }).then(({ response }) => {
      const allowed = response === 0 && !contents.isDestroyed() && isPortal(contents.getURL());
      if (allowed) grantedPermissions.add(permission);
      callback(allowed);
    }, () => callback(false));
  });
}

function openExternal(url) {
  if (URL.canParse(url) && ['https:', 'http:', 'mailto:', 'tel:'].includes(new URL(url).protocol)) {
    void shell.openExternal(url).catch(() => {});
  }
}

function configureNavigation(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isPortal(url)) return { action: 'allow' };
    openExternal(url);
    return { action: 'deny' };
  });
  contents.on('did-create-window', child => configureNavigation(child.webContents));
  function restrictNavigation(event) {
    if (isPortal(event.url)) return;
    event.preventDefault();
    openExternal(event.url);
  }
  contents.on('will-navigate', restrictNavigation);
  contents.on('will-redirect', event => {
    if (event.isMainFrame) restrictNavigation(event);
  });
}

async function loadPortal(window) {
  while (!window.isDestroyed()) {
    try {
      await window.loadURL(portalUrl.href);
      return;
    } catch {
      if (window.isDestroyed()) return;
      const { response } = await dialog.showMessageBox({
        type: 'error',
        title: productName,
        message: 'The HR portal could not be reached.',
        detail: 'Check your connection and try again.',
        buttons: ['Retry', 'Close'],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 1 && !window.isDestroyed()) window.close();
    }
  }
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 480,
    minHeight: 520,
    title: productName,
    icon: path.join(__dirname, 'tcw.ico'),
    backgroundColor: '#f4f7fb',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  configureNavigation(window.webContents);
  window.once('ready-to-show', () => window.show());
  void loadPortal(window);
}

app.whenReady().then(() => {
  configurePermissions();
  createWindow();
}).catch(error => {
  dialog.showErrorBox(productName, error.message);
  app.quit();
});
app.on('window-all-closed', () => app.quit());
