# HTC Emulator

A browser emulator for a Hanover Displays HTC bus announcement system: the interior
next-stop LED sign, the front destination sign and the audio announcements, driven by
a simulated drive along a journey or by replaying a real GPS trip log.

**Live page:** https://xanderccc.github.io/HTC-Emulator/

Personal hobby project, not affiliated with Hanover Displays.

## No Hanover files in this repo

This repository contains only the emulator's own code. It never contains the HTC's
database, Lua scripts, audio or trip logs, or anything copied from them. You pick the
`htc` folder from your own card in the browser, and everything is read locally with the
File API. Nothing is uploaded. `.gitignore` blocks `*.db`, `*.mp3`, `*.lua` and `*.csv`
as a safety net.

## Using it

1. Open the page and press **Pick HTC folder**. Choose the card's `htc` folder (the one
   holding `database/HTC.db` and `media/`). A parent folder works too.
2. Pick a journey: key a destination code into the driver controller and press ENT, or
   type a route or destination in the journey box.
3. **Simulated drive:** press **Start drive**. The bus drives straight lines between the
   journey's stops at the set speed and opens its doors at each stop. **Doors** lets you
   hold them open or shut.
4. **Replay trip log:** choose one or more `datalog/*.csv` files from card 1 and press
   **Start replay**. The log's destination code, GPS and door state drive the emulator,
   and the stop the real HTC logged is shown beside the emulated one.
5. **Clock** speeds up time (audio still plays in real time).

## How triggering works

The emulator reads the HTC's own configuration at runtime instead of hard-coding it:

- `database/HTC.db`: journeys (line, destination, destination codes, node list), nodes
  (stop type, transition radius, cue list) and points (name, locality, position).
- `database/cue_interpreter.lua`: each cue's kind (approaching, at stop, after stop,
  door closed, idle, journey selected), its radius, stop types and the event it raises.
- `database/presentation.lua` and `presentation_manager.lua`: the audio playlists and LED
  pages for each event, and the table that maps events to them.

The engine (`js/engine.js`) then follows the HTC's rules:

- The destination code selects the journey whose `DestinationCode` lists it (leading
  zeros ignored).
- A later node of the journey becomes the current stop once the bus is inside its
  `TRANSITION_RADIUS`, provided its dependency nodes were visited and the doors are not
  open at the current stop.
- The current node's cues are then checked every second: *approaching* (in range, doors
  not opened since arriving), *at stop* (doors opening in range), *after stop* (left the
  range after being inside). Closing the doors during a journey raises *door closed*.

`tests/check-logs.mjs` replays trip logs through the engine in Node and compares the stop
it tracks with the `CURRENT_NODE` the real HTC logged (99.7% of rows agree on the card 1
logs; the rest are one-row timing lag):

    node tests/check-logs.mjs /path/to/htc/database /path/to/datalog/*.csv

## Publishing changes

Run `python3 tools/stamp.py` before committing. It stamps `index.html` with a hash of the
scripts and styles so a browser never mixes cached old files with new ones.

## Layout

| File | Role |
| --- | --- |
| `js/loader.js` | Folder picking, sql.js database load |
| `js/model.js` | Journeys, nodes and points from the database |
| `js/config.js` | Reads cues, scripts and the Events table from the Lua |
| `js/engine.js` | Stop tracking and cue triggering |
| `js/presenter.js` | Template expansion, LED pages, audio playlist |
| `js/led.js`, `js/font.js` | Dot-matrix interior and destination signs, original LED font |
| `js/tfttemplate.js` | Interior TFT: renders Template Editor `.template` pages, plus the card's boot screens and test pattern |
| `templates/passenger-sc.template` | The passenger next-stop page, in the HTC's template format (built by `tools/make_passenger_template.py`) |
| `js/sources.js`, `js/triplog.js` | Simulated drive and trip-log replay |
| `vendor/sqljs` | [sql.js](https://github.com/sql-js/sql.js) 1.13.0 (MIT) |

Planned: a fuller DG3-style driver controller.

The passenger TFT page is a Template Editor-format template styled after Stagecoach's 2025 dark-blue look, using the freely licensed Nunito Sans font (`vendor/fonts`, OFL). Its `EMU_*` symbols are display values the emulator supplies; edit the template or load your own `.template` from the page. The repo holds no operator logos or artwork: a logo and strapline can be added in the page and are kept only in your browser.
