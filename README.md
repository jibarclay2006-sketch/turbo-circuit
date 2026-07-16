# Turbo Circuit

Turbo Circuit is a complete top-down arcade racing campaign built with plain HTML, CSS, JavaScript, Canvas, and the Web Audio API. It has no runtime dependencies and no external assets—the visuals and sound effects are generated in the browser.

**Play online:** [jibarclay2006-sketch.github.io/turbo-circuit](https://jibarclay2006-sketch.github.io/turbo-circuit/)

## Play

Open the GitHub Pages link for this repository, or run it locally:

```bash
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

## Controls

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Accelerate | W / Up Arrow | RT / A |
| Brake / Reverse | S / Down Arrow | LT |
| Steer | A and D / Arrow Keys | Left Stick |
| Drift | Space | B |
| Nitro | Shift | X / LB |
| Pause | P / Escape | — |
| Mute | M | — |

Touch controls appear automatically on phones and tablets. The controls support simultaneous inputs, suppress accidental double-tap zoom and text selection, and provide native touch feedback in Safari on supported iPhones. Vibration feedback is also used on compatible browsers and gamepads.

## Features

- Nine large career circuits across three cups, escalating from fast sweepers to 28-corner technical finales
- Three replayable event types on every track: eight-car Grand Prix, one-lap Time Attack, and three-lap Endurance
- 81-star career progression with level unlocks, seven driver ranks, event ratings, and persistent records
- Seven AI rivals with three difficulty levels, overtaking, and track-aware braking
- Arcade handling with grip, drifting, off-road slowdown, wall and vehicle collisions
- Rechargeable nitro, boost pads, drift scoring, skid marks, dust, sparks, and screen shake
- Synthesized engine, tire, collision, countdown, pickup, lap, and finish sounds
- Position tracking, lap timing, calibrated medal targets, best-time records, and final standings
- Keyboard, gamepad, and multi-touch controls with supported haptic feedback
- Responsive menus and HUD, fullscreen mode, mute control, pause/restart, and color selection
- Installable/offline-ready web app support

## Development

The game deliberately avoids a build step. Run the checks with:

```bash
npm test
npm run check
```

The track generation and geometry helpers live in `src/core.js`; the race simulation, rendering, audio, AI, and UI are in `src/game.js`.

## License

MIT
