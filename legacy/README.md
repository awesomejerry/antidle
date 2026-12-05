# AntIdle legacy

This folder is the previous browser idle game (vanilla HTML/CSS/JS). It is kept so the old build stays readable in the repo. It is not what the root app runs.

- Open `legacy/index.html` with any static server if you want the old UI.
- The old game stores its save under `localStorage` key `antidle_save` (plus `antidle_rebirth`, `antidle_research`, `antidle_journal`, `antidle-lang`, `antidle-audio`, `antidle-theme`). The new game does not read or write those keys.

The live GitHub Pages site still serves `master` until a future merge. This folder does not change that by itself.
