// Command Center desktop window: an Electron shell around the local web console.
//
// It loads the console (CC_URL, default http://127.0.0.1:8420/) with the auth cookie set from the
// Command Center token file, so no token ever sits in a URL. There is no application menu, so every
// key (Ctrl+W, Ctrl+T, Ctrl+N, Ctrl+R, Ctrl+L, ...) reaches the page and the Claude Code terminal.
// Window-level keys: F5 reload, Ctrl+Shift+F5 reload without cache, F11 full screen, F12 devtools,
// Ctrl+0 resets the zoom (Ctrl+wheel zooms; the level is remembered per window).
//
// Flags: --wall opens the wall view (#/wall) in its own window, for a side monitor.
// It never talks to Anthropic and never reads Claude credentials; it is a browser window.

const { app, BrowserWindow, Menu, nativeTheme, screen, session, shell, ipcMain } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CONFIG_DIR = process.env.COMMAND_CENTER_DIR || path.join(os.homedir(), ".config", "command-center");
const BASE = new URL(process.env.CC_URL || "http://127.0.0.1:8420/");
if (BASE.protocol !== "http:" && BASE.protocol !== "https:") throw new Error("CC_URL must be an http or https address");
const STATE_FILE = path.join(CONFIG_DIR, "desktop-state.json");
const ICON = path.join(__dirname, "icon.png");
const BG = { dark: "#0b111c", light: "#eef1f6" };

// Wayland takes the app id from the desktop file name; X11 uses the WM class (the launcher passes --class).
app.setName("Command Center");
app.setDesktopName("command-center.desktop");
app.commandLine.appendSwitch("class", "command-center");

const wantsWall = (argv) => argv.includes("--wall");

if (!app.requestSingleInstanceLock({ wall: wantsWall(process.argv) })) {
  // Another instance runs; it opens or focuses the window we asked for.
  app.quit();
} else {
  app.on("second-instance", (_e, argv, _cwd, data) => open(data?.wall || wantsWall(argv) ? "wall" : "main"));
  app.whenReady().then(start);
  app.on("window-all-closed", () => app.quit());
}

// ---------- window state (bounds, maximized, zoom) per window kind ----------

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) || {};
  } catch {
    return {};
  }
}

let state = {};
let saveTimer;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
      const tmp = `${STATE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
      fs.renameSync(tmp, STATE_FILE);
    } catch (e) {
      console.error("could not save window state:", e.message);
    }
  }, 400);
}

/** Saved bounds, only if they still land on a connected display. */
function savedBounds(kind) {
  const s = state[kind];
  if (!s || !s.width || !s.height) return null;
  const visible = screen.getAllDisplays().some(({ workArea: a }) => s.x < a.x + a.width - 80 && s.x + s.width > a.x + 80 && s.y < a.y + a.height - 80 && s.y + s.height > a.y);
  return visible || s.x === undefined ? s : { width: s.width, height: s.height, maximized: s.maximized };
}

/** First run: the main window maximizes; the wall goes to a display other than the primary when there is one. */
function firstBounds(kind) {
  const primary = screen.getPrimaryDisplay();
  const other = screen.getAllDisplays().find((d) => d.id !== primary.id);
  const d = kind === "wall" && other ? other : primary;
  const a = d.workArea;
  const width = Math.min(a.width, kind === "wall" ? 1200 : 1600);
  const height = Math.min(a.height, 1000);
  return { x: a.x + Math.round((a.width - width) / 2), y: a.y + Math.round((a.height - height) / 2), width, height, maximized: true };
}

// ---------- auth cookie ----------

/**
 * Whether the server on this computer's port is run by this user. Another user could be listening there while
 * Command Center is stopped, and the window would hand over the token. Only for an address on this machine,
 * and only where /proc says who listens; elsewhere CC_URL is the owner's own choice.
 */
function ours() {
  if (process.platform !== "linux" || !/^(127\.\d+\.\d+\.\d+|\[::1\]|localhost|.+\.localhost)$/.test(BASE.hostname)) return true;
  const port = Number(BASE.port || (BASE.protocol === "https:" ? 443 : 80)).toString(16).toUpperCase().padStart(4, "0");
  let seen = false;
  for (const f of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text = "";
    try {
      text = fs.readFileSync(f, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n").slice(1)) {
      const c = line.trim().split(/\s+/);
      if (c[3] !== "0A" || !c[1]?.endsWith(`:${port}`)) continue;
      if (Number(c[7]) !== process.getuid()) return false;
      seen = true;
    }
  }
  return seen;
}

/** Loads the console, or the waiting page while nothing of ours answers. The cookie is set only once it does. */
async function load(win, target) {
  if (win.isDestroyed()) return;
  if (!ours()) {
    win.loadURL(waitingPage(target, "the server is not running"));
    setTimeout(() => load(win, target), 3000);
    return;
  }
  await setCookie().catch((e) => console.error("could not set the auth cookie:", e.message));
  if (!win.isDestroyed()) win.loadURL(target);
}

async function setCookie() {
  let token = "";
  try {
    token = fs.readFileSync(path.join(CONFIG_DIR, "token"), "utf8").trim();
  } catch {
    return; // The page shows how to sign in.
  }
  if (!/^[a-f0-9]+$/.test(token)) return;
  await session.defaultSession.cookies.set({
    url: BASE.origin,
    name: "cc_token",
    value: token,
    path: "/",
    httpOnly: true,
    sameSite: "strict",
    expirationDate: Math.floor(Date.now() / 1000) + 365 * 24 * 3600,
  });
}

// ---------- windows ----------

const windows = new Map();
const sameOrigin = (url) => {
  try {
    return new URL(url).origin === BASE.origin;
  } catch {
    return false;
  }
};
const openExternal = (url) => {
  if (/^https?:\/\//.test(url) || url.startsWith("mailto:")) shell.openExternal(url).catch(() => {});
};

function waitingPage(url, why) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const html = `<!doctype html><meta charset="utf-8"><title>Command Center</title>
<body style="margin:0;display:grid;place-items:center;height:100vh;background:${BG[nativeTheme.shouldUseDarkColors ? "dark" : "light"]};color:${nativeTheme.shouldUseDarkColors ? "#e4e9f2" : "#131d2e"};font:15px system-ui,sans-serif">
<div style="max-width:32em;padding:24px"><h1 style="font-size:19px;margin:0 0 8px">Waiting for Command Center</h1>
<p style="margin:0;opacity:.75">Nothing answers at ${esc(url)} (${esc(why)}). Start it with <code>systemctl --user start command-center</code>; this window retries every 3 seconds.</p></div>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** Shared behaviour for every window, including ones the page opens with window.open. */
function wire(win, target) {
  const wc = win.webContents;

  // Window keys that Claude Code does not use. Everything else goes to the page.
  wc.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    const k = input.key;
    // Every request is checked again (see start()), so a reload cannot reach a server that is not ours.
    if (k === "F5" && (input.control || input.shift)) wc.reloadIgnoringCache();
    else if (k === "F5") wc.reload();
    else if (k === "F11") win.setFullScreen(!win.isFullScreen());
    else if (k === "F12") wc.toggleDevTools();
    else if (k === "0" && input.control && !input.shift && !input.alt) wc.setZoomFactor(1);
    else return;
    e.preventDefault();
  });

  // Links to anything but the console open in the default browser; console pop-outs get their own window.
  wc.setWindowOpenHandler(({ url }) => {
    if (sameOrigin(url)) return { action: "allow", overrideBrowserWindowOptions: windowOptions() };
    openExternal(url);
    return { action: "deny" };
  });
  wc.on("did-create-window", (child) => wire(child, null));
  for (const ev of ["will-navigate", "will-redirect"])
    wc.on(ev, (e, url) => {
      if (sameOrigin(url)) return;
      e.preventDefault();
      openExternal(url);
    });

  // Server down or restarting: show a waiting page and retry.
  if (target) {
    let retry;
    wc.on("did-fail-load", (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3 /* aborted */ || url.startsWith("data:")) return;
      wc.loadURL(waitingPage(target, desc));
      clearTimeout(retry);
      retry = setTimeout(() => load(win, target), 3000);
    });
  }
}

function windowOptions() {
  return {
    icon: ICON,
    autoHideMenuBar: true,
    backgroundColor: BG[nativeTheme.shouldUseDarkColors ? "dark" : "light"],
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  };
}

function open(kind) {
  const existing = windows.get(kind);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return existing;
  }
  const b = savedBounds(kind) || firstBounds(kind);
  const win = new BrowserWindow({
    ...windowOptions(),
    title: kind === "wall" ? "Command Center wall" : "Command Center",
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    minWidth: 360,
    minHeight: 400,
    show: false,
  });
  windows.set(kind, win);
  if (b.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());

  const remember = () => {
    if (win.isDestroyed()) return;
    const prev = state[kind] || {};
    const maximized = win.isMaximized();
    const full = win.isFullScreen();
    // Normal bounds even while maximized or full screen, so un-maximizing next time restores them.
    const nb = full && prev.width ? prev : win.getNormalBounds();
    state[kind] = { ...prev, x: nb.x, y: nb.y, width: nb.width, height: nb.height, maximized, zoom: win.webContents.getZoomFactor() };
    saveState();
  };
  for (const ev of ["resize", "move", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "close"]) win.on(ev, remember);
  win.webContents.on("zoom-changed", (_e, dir) => {
    const z = win.webContents.getZoomFactor();
    win.webContents.setZoomFactor(Math.min(2, Math.max(0.6, Math.round((z + (dir === "in" ? 0.1 : -0.1)) * 10) / 10)));
    remember();
  });
  win.webContents.on("did-finish-load", () => {
    const z = state[kind]?.zoom;
    if (z) win.webContents.setZoomFactor(z);
  });

  const target = new URL(kind === "wall" ? "#/wall" : "", BASE).toString();
  wire(win, target);
  load(win, target);
  return win;
}

async function start() {
  Menu.setApplicationMenu(null);
  state = readState();
  ipcMain.on("cc:theme", (_e, t) => {
    if (t === "light" || t === "dark" || t === "system") nativeTheme.themeSource = t;
  });
  // The page needs two of these: notifications, and the clipboard for copying. Everything else is refused.
  const allowed = new Set(["notifications", "clipboard-sanitized-write", "clipboard-read", "fullscreen"]);
  session.defaultSession.setPermissionRequestHandler((wc, permission, done) => done(allowed.has(permission) && sameOrigin(wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && sameOrigin(origin));
  // Not only the first load: the page reconnects by itself, with its cookie, after the server restarts.
  const here = `${BASE.host}/*`;
  session.defaultSession.webRequest.onBeforeRequest({ urls: [`http://${here}`, `https://${here}`, `ws://${here}`, `wss://${here}`] }, (_d, done) => done({ cancel: !ours() }));
  if (wantsWall(process.argv)) open("wall");
  else open("main");
}
