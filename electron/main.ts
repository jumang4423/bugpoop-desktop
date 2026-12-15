import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  ipcMain,
  nativeImage,
  screen,
} from "electron";
import { cursorChange, type Cursor } from "./cursor";
import fs from "node:fs";
import path from "node:path";

const DEV = process.env.BUGBUG_DEV === "1";
const projectRoot = path.join(__dirname, "..");

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

if (app.dock) app.dock.hide();

/**
 * One overlay window per display, each running its own independent bug world.
 *
 * A single window spanning every display cannot be composited correctly on
 * macOS: with displays at different scales (Retina + non-Retina) the window has
 * one backing scale factor, so only one screen ends up showing the pet and the
 * buffer is the wrong size. Giving each display its own window means each
 * screen gets its own correctly-sized session, keyed by Electron display id.
 */
const overlays = new Map<number, BrowserWindow>();
/** Last target bounds applied per display, so we only resize on real changes. */
const appliedTargets = new Map<number, string>();
/** Sentinel id for the single development window. */
const DEV_WINDOW_ID = -1;
let tray: Tray | null = null;
let cursorTimer: NodeJS.Timeout | null = null;
let settingsWindow: BrowserWindow | null = null;

interface Settings {
  /** How many bugs wander the desktop (1..50). */
  bugCount: number;
  /** Metabolism multiplier 0..100. 0 = never hungry, 100 = instant meals. */
  hungerSpeed: number;
  /** Video mode: a narrow, full-height strip on the left quarter of the screen. */
  reelMode: boolean;
  /** Silence the chewing / poop sounds. */
  muted: boolean;
  /** WebAudio sink id for the bug sounds; "" follows the system default. */
  outputDeviceId: string;
}

const DEFAULT_SETTINGS: Settings = {
  bugCount: 1,
  hungerSpeed: 35,
  reelMode: false,
  muted: false,
  outputDeviceId: "",
};

function settingsFile(): string {
  return path.join(app.getPath("userData"), "settings.json");
}

function clampSettings(input: Partial<Settings>): Settings {
  const bugCount = Math.round(Number(input.bugCount));
  const hungerSpeed = Math.round(Number(input.hungerSpeed));
  return {
    bugCount: Number.isFinite(bugCount)
      ? Math.max(1, Math.min(50, bugCount))
      : DEFAULT_SETTINGS.bugCount,
    hungerSpeed: Number.isFinite(hungerSpeed)
      ? Math.max(0, Math.min(100, hungerSpeed))
      : DEFAULT_SETTINGS.hungerSpeed,
    reelMode:
      typeof input.reelMode === "boolean"
        ? input.reelMode
        : DEFAULT_SETTINGS.reelMode,
    muted:
      typeof input.muted === "boolean" ? input.muted : DEFAULT_SETTINGS.muted,
    outputDeviceId:
      typeof input.outputDeviceId === "string"
        ? input.outputDeviceId
        : DEFAULT_SETTINGS.outputDeviceId,
  };
}

function loadSettings(): Settings {
  try {
    const raw = JSON.parse(
      fs.readFileSync(settingsFile(), "utf8")
    ) as Partial<Settings>;
    return clampSettings(raw);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

let settings: Settings = { ...DEFAULT_SETTINGS };

function saveSettings(): void {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch {
    // Ignore persistence failures; the pet still works for this session.
  }
}

function broadcastSettings(): void {
  for (const window of overlayWindows()) {
    window.webContents.send("settings", settings);
  }
}

function broadcastMute(): void {
  for (const window of overlayWindows()) {
    window.webContents.send("mute", settings.muted);
  }
}

/**
 * Output devices are enumerated by the overlay, because device ids are salted
 * per origin. The settings window only ever displays the list and hands the
 * chosen id back, so a single window owns both ends of the round trip.
 */
interface AudioOutput {
  id: string;
  label: string;
}

let pendingOutputs: ((devices: AudioOutput[]) => void) | null = null;
let pendingOutputsTimer: NodeJS.Timeout | null = null;

function requestAudioOutputs(): Promise<AudioOutput[]> {
  const window = representativeOverlay();
  if (!window) return Promise.resolve([]);
  return new Promise((resolve) => {
    // A newer request supersedes an older one.
    if (pendingOutputs) pendingOutputs([]);
    if (pendingOutputsTimer) clearTimeout(pendingOutputsTimer);
    pendingOutputs = resolve;
    pendingOutputsTimer = setTimeout(() => {
      pendingOutputs = null;
      pendingOutputsTimer = null;
      resolve([]);
    }, 4000);
    window.webContents.send("audio:list");
  });
}

function resolveAudioOutputs(devices: AudioOutput[]): void {
  if (pendingOutputsTimer) clearTimeout(pendingOutputsTimer);
  pendingOutputsTimer = null;
  const resolve = pendingOutputs;
  pendingOutputs = null;
  if (resolve) resolve(devices);
}

function openSettings(): void {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 460,
    height: 490,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: "Bugpoop Settings",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  // Sit above the always-on-top pet so the form is never drawn over.
  settingsWindow.setAlwaysOnTop(true, "screen-saver");
  settingsWindow.loadFile(path.join(projectRoot, "settings.html"));
  settingsWindow.once("ready-to-show", () => settingsWindow?.show());
  settingsWindow.on("closed", () => {
    settingsWindow = null;
  });
}

/**
 * Reel mode is a narrow vertical strip on the left quarter of the primary
 * display, at full height, for capturing phone-shaped video.
 */
function reelBounds(display: Electron.Display): Electron.Rectangle {
  return {
    x: display.bounds.x,
    y: display.bounds.y,
    width: Math.max(200, Math.round(display.bounds.width / 4)),
    height: display.bounds.height,
  };
}

/**
 * The overlays we want right now: one per display, each covering its display
 * exactly. Reel mode narrows the primary display to a strip and drops the
 * other displays, since it is a single-screen capture mode.
 */
function overlayTargets(): Map<number, Electron.Rectangle> {
  if (DEV) {
    return new Map([
      [DEV_WINDOW_ID, { x: 140, y: 140, width: 960, height: 640 }],
    ]);
  }
  const targets = new Map<number, Electron.Rectangle>();
  if (settings.reelMode) {
    const primary = screen.getPrimaryDisplay();
    targets.set(primary.id, reelBounds(primary));
    return targets;
  }
  for (const display of screen.getAllDisplays()) {
    targets.set(display.id, { ...display.bounds });
  }
  return targets;
}

function overlayWindows(): BrowserWindow[] {
  const windows: BrowserWindow[] = [];
  for (const window of overlays.values()) {
    if (!window.isDestroyed()) windows.push(window);
  }
  return windows;
}

/**
 * One window to own the audio-device round trip, because device ids are salted
 * per origin and the settings window cannot enumerate them itself.
 */
function representativeOverlay(): BrowserWindow | null {
  const primary = overlays.get(screen.getPrimaryDisplay().id);
  if (primary && !primary.isDestroyed()) return primary;
  return overlayWindows()[0] ?? null;
}

function createOverlay(id: number, bounds: Electron.Rectangle): void {
  const window = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: !DEV,
    backgroundColor: DEV ? "#20242b" : "#00000000",
    hasShadow: false,
    resizable: DEV,
    movable: DEV,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: DEV,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      backgroundThrottling: false,
    },
  });

  if (!DEV) {
    // Click-through, above everything, on every macOS Space.
    window.setIgnoreMouseEvents(true);
    window.setAlwaysOnTop(true, "screen-saver");
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  }

  overlays.set(id, window);

  window.loadFile(path.join(projectRoot, "index.html"));
  // Each window is its own bug session, so it needs the current settings.
  window.webContents.on("did-finish-load", () => {
    lastCursor.delete(window);
    window.webContents.send("settings", settings);
    window.webContents.send("mute", settings.muted);
  });
  window.once("ready-to-show", () => {
    if (window.isDestroyed()) return;
    if (DEV) window.show();
    else window.showInactive();
  });
  window.on("closed", () => {
    if (overlays.get(id) === window) overlays.delete(id);
  });
}

function targetKey(bounds: Electron.Rectangle): string {
  return `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`;
}

/**
 * Reconcile the overlays with the current displays: create windows for new
 * displays, drop windows for removed ones, and resize the rest. Called at
 * startup, when reel mode changes, and whenever the display layout changes.
 */
function syncOverlays(): void {
  const targets = overlayTargets();

  for (const [id, window] of [...overlays]) {
    if (targets.has(id) && !window.isDestroyed()) continue;
    if (!window.isDestroyed()) window.destroy();
    overlays.delete(id);
    appliedTargets.delete(id);
  }

  for (const [id, bounds] of targets) {
    const window = overlays.get(id);
    const key = targetKey(bounds);
    if (window && !window.isDestroyed()) {
      // The dev window is user-resizable; leave it alone. Elsewhere, only
      // resize when the display's geometry actually changed, so a window that
      // the OS clamps to the work area cannot bounce events back at us.
      if (DEV || appliedTargets.get(id) === key) continue;
      window.setBounds(bounds);
      appliedTargets.set(id, key);
    } else {
      createOverlay(id, bounds);
      appliedTargets.set(id, key);
    }
  }
}

const lastCursor = new WeakMap<BrowserWindow, Cursor>();

function startCursorStream(): void {
  if (cursorTimer) clearInterval(cursorTimer);
  cursorTimer = setInterval(() => {
    const point = screen.getCursorScreenPoint();
    for (const window of overlays.values()) {
      if (window.isDestroyed()) continue;
      const change = cursorChange(point, window.getBounds(), lastCursor.get(window));
      if (!change) continue;
      lastCursor.set(window, change);
      window.webContents.send("cursor", change);
    }
  }, 16);
}

function createTray(): void {
  const icon = nativeImage
    .createFromPath(path.join(projectRoot, "assets", "bug-dropping.png"))
    .resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip("Bugpoop");

  const rebuild = (): void => {
    if (!tray) return;
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: settings.muted ? "Unmute" : "Mute",
          click: () => {
            settings = { ...settings, muted: !settings.muted };
            saveSettings();
            broadcastMute();
            rebuild();
          },
        },
        {
          label: "Settings…",
          click: () => openSettings(),
        },
        { type: "separator" },
        { role: "quit" },
      ])
    );
  };
  rebuild();
}

app.whenReady().then(() => {
  settings = loadSettings();

  ipcMain.handle("settings:get", () => settings);
  ipcMain.handle("audio:devices", () => requestAudioOutputs());
  ipcMain.on("audio:outputs", (_event, devices: AudioOutput[]) => {
    resolveAudioOutputs(Array.isArray(devices) ? devices : []);
  });
  ipcMain.on("settings:set", (_event, partial: Partial<Settings>) => {
    const previous = settings;
    settings = clampSettings({ ...settings, ...partial });
    saveSettings();
    if (settings.reelMode !== previous.reelMode) syncOverlays();
    if (settings.muted !== previous.muted) broadcastMute();
    broadcastSettings();
  });

  syncOverlays();
  startCursorStream();
  createTray();

  screen.on("display-added", syncOverlays);
  screen.on("display-removed", syncOverlays);
  screen.on("display-metrics-changed", syncOverlays);

  app.on("activate", () => syncOverlays());
});

// A pet lives in the tray, so closing the overlay must not quit the app.
app.on("window-all-closed", () => {});

app.on("before-quit", () => {
  if (cursorTimer) clearInterval(cursorTimer);
  cursorTimer = null;
});
