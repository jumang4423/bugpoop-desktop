# bugpoop-desktop

A tiny desktop pet for macOS. The living-code bug — a soft-bodied caterpillar
that wanders, nibbles, poops and gets angry — now lives directly on your
desktop instead of inside a code editor.

It is **not a window you have to manage**: the pet runs on a transparent,
frameless, click-through overlay that sits on every Space. There is no title
bar, no background rectangle, and no dock icon — only the bug itself and a menu
bar tray icon. Each display gets its own overlay and its own independent bug
session, so on a multi-monitor setup every screen has its own pet.

Nothing on your desktop is ever touched. The bug nibbles empty space; no files,
icons, clipboard, or other apps are modified.

The bug also pulses its whole body on a **130 BPM** beat, the same rhythm
reaction text.management runs on every musical cycle.

## What it does

- **Wanders** — rests, picks a random spot, crawls there with the original soft
  body and its decentralized stepping legs, then rests again.
- **Nibbles** — pauses over an empty spot, chews, then swallows.
- **Poops** — wiggles its rear and drops a 💩 that stays put. Hover the cursor
  over it and it **spins and vanishes**.
- **Gets angry** — when the cursor comes close it shows 💢 and bolts away.

## Running it

```sh
npm install
npm start        # the real pet: transparent, click-through, all Spaces
```

Development builds a normal, resizable window with a visible background so you
can watch the bug without it covering your screen:

```sh
npm run dev
```

The app has no dock icon; it lives in the menu bar. Use the tray menu to
open **Settings…**, **Mute** the chewing sounds, or **Quit**.

### Install it as a desktop app

```sh
npm run app
```

This builds a real macOS `Bugpoop.app` — renderer, assets and a pixel-art icon
generated from the bug's face — and installs it to `~/Applications`, where
Spotlight-style launchers (e.g. [Simple Spotlight](https://github.com/jumang4423/simple-spotlight))
pick it up by name. Run it again any time to rebuild and replace the installed
copy. The first run downloads Electron once and caches it; later runs are quick.

```sh
BUGBUG_SYSTEM_APPS=1 npm run app   # install to /Applications instead
```

The bundle is tray-only (`LSUIElement`), so it still has no dock icon. It is
built locally and ad-hoc signed, so it launches without a Gatekeeper prompt;
if you copy it to another Mac, open it once via **right-click → Open**.

### Settings

- **虫のかず / bugs** — how many creatures wander *each* display (1–50). Every
  screen runs its own independent session, so the overall total is
  `bugs × number of displays`.
- **空腹スピード / hunger speed** — `0` freezes appetite (the bug just
  wanders), `35` is the original pace, and `100` makes every meal immediate:
  as soon as a bite ends it is hungry again, so it eats → poops → eats again.
- **Reel mode** — resizes the overlay into a narrow, full-height strip on the
  **left quarter of the screen**, for capturing phone-shaped video. It changes
  nothing else.
- **Mute** — silences the chewing and poop sounds. The menu bar `Mute` item
  stays in sync.

Settings are saved to the app's user-data folder and applied live.

Other scripts:

```sh
npm run typecheck
npm test
npm run build
```

## How it works

The creature is the **original bug code** from
[text.management](https://github.com/mindofmatthew/text.management), written by
jumang4423, ported into `src/bug/`:

```
src/bug/body.ts        the soft body and its reflex legs
src/bug/brain.ts       rest / roam / forage / chew / toilet / flee state machine
src/bug/renderer.ts    the low-resolution, nearest-neighbour pixel renderer
src/bug/world.ts       chewing, digestion, droppings, cursor contact
src/bug/math.ts        vector + seeded-random helpers
src/bug/spring.ts      damped-spring helper used by the renderer
```

Only the editor is replaced. `src/adapters/desktopHabitat.ts` implements the
same `HabitatAdapter` interface the CodeMirror habitat did, but on a screen
instead of a document: it hands the bug a few invisible bite sites on the
desktop, and `eat()` simply removes one of them — it edits nothing.

### Locomotion smoothing

The original gait capped out around 380 px/s. As the requested speed rose the
rear legs over-extended, the reach brake throttled the whole body, and the
motion pulsed (per-step speed CV up to ~1.0). The fix scales the **whole leg
cycle** (swing + stance) with the requested speed and plants each foot with
headroom, so the body never outruns its own steps. Speed is now linear with the
request and the per-step speed CV is ~0.01.

`tests/locomotion.test.ts` measures this headlessly — mean speed, per-step
speed ripple (CV) and sideways wobble — across 60–260 px/s, so the gait can be
tuned without watching it by eye.

```
electron/main.ts       transparent, click-through, all-Spaces overlays (one per
                       display) + tray
electron/preload.ts    cursor / mute / reset / settings bridge
src/main.ts            canvas bootstrap and pointer plumbing
src/settings.ts        the settings window form
src/hunger.ts          maps the hunger-speed slider to a metabolism multiplier
src/adapters/...       the desktop habitat
src/audio.ts           plays the sc-dotfiles mc_eat / funny sample banks
src/sounds/            the original wav samples, bundled at build time
```

Because a click-through window cannot receive mouse events on macOS, the main
process polls the global cursor position and streams it to the renderer, so the
pet can still notice — and get angry at — the cursor without ever stealing a
click.

## Credits

- The entire creature implementation (`src/bug/`) is by **jumang4423** and was
  written for [text.management](https://github.com/mindofmatthew/text.management).
- The face and poop artwork (`assets/`) is original work by jumang4423.
- The munch and poop sounds (`src/sounds/`) are jumang4423's SuperDirt samples
  from `sc-dotfiles` (`mc_eat`, `funny`).

## License

[MIT](LICENSE).
