# Meridiem

**A quiet daily journal for Obsidian.** A wallpaper for every weekday, one strip of numbers you edit where you read them, and notes that stay plain Markdown.

![A daily note in Meridiem](docs/screenshots/desktop.png)

![Ten seconds with Meridiem: the wallpaper and accent change from day to day, the week strip and On this day open, steps are typed in place, and Clean, Workout and the day rating are pressed](docs/screenshots/demo.gif)

## Why

Most daily-journal setups are a template that needs five or six plugins, plus a hundred lines of script pasted into every note. When one of those plugins changes, years of notes can break with it.

Meridiem is one small plugin with no required dependencies. The interface is drawn around your note and never written into it. Uninstall it and you still have clean, readable Markdown.

## What you get

- **Seven original pixel-art wallpapers**, one per weekday, fading into a matte charcoal page. Or use your own folder of images.
- **An accent colour taken from each wallpaper**, always kept at a contrast of 4.5:1 or better. Body text is never tinted.
- **One strip for weight, steps, calories and a habit.** Click a number, type, done.
- **Honest blanks.** Nothing is filled in for you. An unlogged day says so, and it breaks a streak.
- **A check-in for the evening:** deep work, workout, and a day rating that starts empty.
- **On this day:** what you wrote a month ago and in earlier years.
- **An Enter key that keeps up.** In To-Do it always gives you the next task. In Big 3 it moves you down the list. One undo takes it back.

| | |
| :---: | :---: |
| ![Phone](docs/screenshots/phone.png) | ![Phone check-in](docs/screenshots/phone-check-in.png) |

![All seven weekdays](docs/screenshots/weekdays.png)

## Install

### With BRAT (about 30 seconds)

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat) from Obsidian's community plugins.
2. Run **BRAT: Add a beta plugin** and enter `shxrey/meridiem`.
3. Turn on Meridiem in **Settings → Community plugins**.
4. In Meridiem's settings, press **Download** next to *Built-in wallpapers*.

Step 4 is there because Obsidian and BRAT only install a plugin's code and styles, never its images. Until you press it, you get a plain gradient.

### By hand

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/shxrey/meridiem/releases) into `<your vault>/.obsidian/plugins/meridiem/`.
2. Turn on Meridiem in **Settings → Community plugins**.
3. Press **Download** in its settings, or copy `assets/wallpapers/` from this repository into the plugin's folder yourself.

Then click the sunset icon in the ribbon, or run **Meridiem: Open today's note**.

## Your notes stay yours

This is the whole file, exactly as it is saved:

```markdown
---
date: 2027-01-01
type: meridiem-daily
cssclasses:
  - meridiem-daily
alias: ""
weight:
steps:
habit:
caloriesIn:
caloriesTarget:
proteinG:
deepWorkHours:
workoutDone:
dayRating:
---

# Friday, January 1, 2027

## Big 3
- [ ] **01** 
- [ ] **02** 
- [ ] **03** 

## To-Do
- [ ] 

## Scratchpad
- 

## Check-in
- **Win:** 
- **Tomorrow:** 

## Pictures
```

`## To-Do` is an ordinary task list, so widgets, shortcuts and scripts can add lines to it safely. Delete a section you don't use and its controls go with it.

Good to know:

- Obsidian's properties panel is hidden on these notes because the strip replaces it. Source mode still shows every property.
- `alias` is the day's name. It is separate from Obsidian's own `aliases`, so it won't appear in link suggestions.
- Changing the folder or path pattern doesn't move notes you already have.

## Settings

| Setting | Default | What it does |
| :--- | :--- | :--- |
| Daily notes folder | `Daily` | Where new days are created |
| Note path pattern | `YYYY/MM-MMMM/YYYY-MM-DD-dddd` | Folders and file name inside that folder |
| Wallpaper folder | *(built-in set)* | Any vault folder with your own images |
| Wallpaper order | By weekday | Match names like `monday.webp`, or step through every image, one a day |
| Accent from wallpaper | On | Take the accent colour from the image |
| Fallback accent | `#D3AD58` | Used when that is off, or an image has no clear colour |
| Weight goal | *(none)* | Shows the distance to it, in whichever unit you log |
| Step goal | `10000` | Shows progress towards it |
| Default calorie target | *(none)* | Written into each new note, where you can change it for the day |
| Habit name | `Habit` | The habit whose streak you track |

## Privacy

No accounts, no telemetry, nothing sent anywhere. Meridiem uses the network for one thing: pressing **Download** fetches the seven wallpapers from this repository on GitHub.

## Status

`v0.1.0` is an early release. It has been tested with Obsidian 1.16 on Windows, and at phone sizes in Obsidian's mobile emulation. It has not been tested on a physical phone yet, so reports are welcome.

Weekly, monthly and yearly views with real averages are planned for `v0.2.0`.

## Development

```bash
npm ci
npm run dev        # rebuild on change
npm run typecheck
npm run lint
npm test           # Vitest, with 100% coverage required on the core logic
npm run build      # production main.js
```

The logic in `src/core/` knows nothing about Obsidian or the DOM, so it can be tested on its own.

## License

[MIT](LICENSE). Engineered by Shrey.

Meridiem is a clean-room project: all code, styles and wallpapers were made for it, and none come from another template or plugin.
