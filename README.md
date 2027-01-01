# Meridiem

**A complete daily almanac for Obsidian.** Rotating pixel-art wallpapers, one inline-edit HUD, a focus room with a garden, quick capture, additive meal logging, Week/Month/Year reviews, a 365-day Year-in-Pixels heatmap, and a sleek calendar sidebar — while your notes stay pure Markdown.

![A daily note in Meridiem](docs/screenshots/desktop.png)

![Meridiem demo](docs/screenshots/demo.gif)

## Why

Most daily-journal setups glue five or six plugins together and paste a hundred lines of script into every note. When one plugin updates, years of notes break with it.

Meridiem is one self-contained plugin with zero runtime dependencies. Every view, chart, modal, and timer runs cleanly around your files — uninstall it and you still have crisp, readable Markdown.

## New in `0.4.0`

- **A focus room.** Run **Meridiem: Open focus room**, click the sprout in the ribbon, or use the button in the Check-in or the sidebar. It has the countdown, today's open tasks and today's garden on one page.
- **Focus and breaks in turn.** Pick `25 / 5`, `50 / 10` or `90 / 20`, or set your own lengths from 1 to 240 minutes and how many sessions come before a long break. The timer goes by the clock, so it stays right through sleep, a reload or a restart. Nothing starts by itself unless you turn that on.
- **Something grows.** Each session grows from a seed into a small pixel tree. If you end one early you can **Keep going**, **Log** the minutes so far, or **Abandon** it, which leaves a withered plant in the garden and logs no time. Click a plant to see its time, length, task and subject.
- **Today's tasks beside the timer.** Pin an open task from `## Big 3` or `## To-Do`, tick it off, or add a new one, all in your note. With the [Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks) plugin on, ticking goes through it, so done dates and repeats work.
- **Logged once.** A finished or logged session adds its hours to `deepWorkHours` on the day it ended. With a `#subject` and the **Study** section on, it also adds a line such as `- 50m #dsa Graphs` there. If you then tick off that same task and it has its own time, such as `1h #dsa Graphs`, the Review counts what was timed and not both. `deepWorkHours` goes in steps of 0.05 h (3 minutes), and a session counts for at least one step. So 50 minutes is 0.85 h there, off by a minute and a half at most, and a one-minute session counts as 3 minutes. The lines and the garden keep the exact minutes.
- **Safe when Obsidian closes.** A session that can't be written down waits on your device and is finished later, once. While it is being written, the note briefly has a receipt: a `meridiemReceipt` property and a hidden `%%focus:…%%` at the end of its lines. Both are taken out right after, and only stay behind when Obsidian is cut off at that moment, until it is next opened on that device. If the note was changed in between so that Meridiem can't tell whether the session is in it, it asks you instead of guessing. A session keeps to the note it was for when it ended, even if you change the daily notes folder before it is all written. If that note was renamed or deleted halfway, Meridiem doesn't make a new one. It tells you, and the rest waits on your device until the note is back.
- **Quiet sounds, off by default.** Rain, brown noise or a warm drone while the room is open, and a soft bell at the end of a session. They are made on your device, with no audio files and no downloads.
- **Softer notes.** Cards, spacing and type are calmer in the daily note, the reviews, the sidebar and the dialogs, in dark and in Light Paper.

The garden is kept on your device for the day, and your note stays as it is. Turn on **Keep the garden in the note** to add a plain line per session under `## Focus`, which syncs, stays, and draws the same plants on your other devices:

```markdown
## Focus
- 14:05 50m #dsa Graphs
- 16:00 20/50m #os Paging
- 17:10 abandoned 12/50m #os Paging
```

| | |
| :---: | :---: |
| ![The focus room, dark](docs/screenshots/v04-focus-room-dark.png) | ![The focus room in Light Paper](docs/screenshots/v04-focus-room-light-paper.png) |
| ![A daily note before and after, dark](docs/screenshots/v04-note-dark-before-after.png) | ![A daily note before and after, in Light Paper](docs/screenshots/v04-note-light-paper-before-after.png) |

![Today's garden with finished sessions and an abandoned one](docs/screenshots/v04-garden.png)

![The focus room on a phone, dark and in Light Paper](docs/screenshots/v04-focus-room-phone.png)

## What was new in `0.3.1`

- **A card for the journal.** The morning and evening prompts under `## Journal` show as one card that matches the Check-in, in Live Preview and in Reading view. Click an answer to write it, fold **Morning** or **Evening** away, and undo as usual. The note keeps plain `- **Prompt:** answer` lines. If a list has anything else in it, such as a nested line, that part stays an ordinary list.
- **A setup guide** for new vaults: pick a starter profile, dark or Light Paper, and download the wallpapers. It never opens by itself if you already have Meridiem settings or daily notes. **Settings → Re-open setup guide** brings it back.
- **Themes stay out.** Community themes and global CSS snippets no longer change the headings, links, tags, text or buttons in Meridiem's notes, reviews, sidebar and dialogs, and Meridiem's own styles stay inside them. Callouts, the page margins and the small icon behind web links in Reading view still follow your theme.
- **Works beside the Tasks plugin.** The Big 3 numbers keep their look in Reading view when [Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks) is on.

| | |
| :---: | :---: |
| ![The journal card, dark and in Light Paper](docs/screenshots/v031-journal-card.png) | ![The setup guide](docs/screenshots/v031-onboarding.png) |
| ![The same note under a loud theme, before and after](docs/screenshots/v031-themeproof.png) | ![The journal card and the setup guide on a phone](docs/screenshots/v031-phone.png) |

## What's in `0.3.0`

### Daily Note & HUD
- **Seven original pixel-art wallpapers**, one per weekday, fading smoothly into matte charcoal (`#0A0B08`) — or switch to warm **Light Paper (`#ECEBE5`)** in settings.
- **Live accent extraction** from each wallpaper image, clamped to WCAG ≥ 4.5:1 contrast. Body text is never tinted.
- **One unified inline-edit HUD** for weight, steps, calories/protein, and a renameable habit streak. Click any number, type, done.
- **Honest blanks.** Nothing is fabricated. Unlogged days say so and break a streak honestly.
- **Unfinished task rollover.** One-click `Pull in / Dismiss` banner when yesterday still has unchecked `Big 3` or `To-Do` items.
- **Evening Check-in** with deep work quick-picks, optional **sleep & water** tracking, workout toggle, and a `1–10` day rating that starts blank.
- **Native CodeMirror 6 `Enter` handler.** In `To-Do`, Enter always adds the next task (and inserts safely above empty placeholder lines). In `Big 3`, Enter moves down the panel. One undo reverses it.

### Almanac, Charts & Tools
- **Weekly Review / Monthly Atlas / Year in Pixels** (`Meridiem: Open weekly review`, `Open monthly atlas`, `Open year in pixels`):
  - Zero-dependency inline SVG **weight trend + OLS linear regression slope (per week) + projected goal date**.
  - Clickable **daily steps bar chart** vs goal.
  - **Month & 365-day Year-in-Pixels heatmaps** switchable across Rating, Steps, Habit, Deep work, Workout, and Calories.
  - **Highlights feed** collecting every `Win`, `Tomorrow`, alias, rating, and `Big 3` score.
  - One-click **Save Markdown Snapshot**, **CSV export**, and **JSON export**. Saving a snapshot again updates its numbers and keeps anything you wrote in it.
- **Sidebar Calendar** (`Meridiem: Open sidebar calendar`): compact month grid with habit/rating dots, live streak pill, Today summary card, and `Today / Review / Capture` actions.
- **Quick Capture modal** (`Meridiem: Quick capture`): add a `To-Do`, timestamped `Scratchpad` note, or update any metric from anywhere in the vault.
- **Additive Meal Logger** (`+ Meal` right on the Calories card, or `Meridiem: Log a meal`): type `450 32` to add kcal + protein, save one-click **meal presets**, and optionally add your own **Gemini API key** for plain-English meal estimates (off by default; no network calls without a key).
- **Focus Timer & Status Bar**: a deep work countdown (`1–240 min`) inside Check-in and the status bar that keeps running through a restart and logs focused hours into `deepWorkHours`.

### Snap-to-log nutrition (new in `0.3.0`)
- **Meals by photo.** Paste, drop, pick or take a photo in the Meal Logger, add a caption like `hostel dal + 2 rotis, extra ghee`, and press **Analyze**. You get each food with its portion and macros, a total like `770 ± 120 kcal`, how confident the model is, and what it couldn't see. A description on its own works too.
- **Portion pills** from `0.5×` to `2×` rescale every number before you log it. These are estimates, so check them first.
- **Your choice of model.** Use Google Gemini with your own API key, or a vision model on your own computer through any keyless server that speaks the OpenAI chat format, such as Ollama. Both are off until you set them up.
- **Optional carbs and fat.** Quick add takes `450 32 45 14` (kcal, protein, carbs, fat), and `450 32` or `380` still work.
- **Meal history.** Each meal becomes a row in a plain Markdown table under `## Meals`. You can turn this off in settings.
- **Import without a key.** Paste or choose a CSV or TSV export, or paste lines like `protein: 120`, check the preview, then press **Import to day**. It recognises the column names used by Cronometer, MyFitnessPal, HealthifyMe, Health Connect and Apple Health. Only the values it finds are replaced.

| | |
| :---: | :---: |
| ![A meal photo with its estimate](docs/screenshots/v03-meal-vision.png) | ![Importing a CSV export](docs/screenshots/v03-meal-import.png) |
| ![A meal estimate in Light Paper](docs/screenshots/v03-meal-light-paper.png) | ![Meal estimates on a phone](docs/screenshots/v03-phone-vision.png) |

### Multi-habit matrix, recurring tasks, mood & phone widget URIs (new in `0.3.0`)
- **Multi-habit tracking.** Keep your primary habit in the HUD and add up to 5 extra habits in Settings (`habits:` map in frontmatter). Each renders a compact pill below the HUD with its own streak (`Clean → Reset → Clear`), appears in the Review heatmap switcher, and summarizes as `X/Y habits` in Sidebar tooltips.
- **Recurring tasks.** Define daily, weekday, or weekend tasks in Settings. New daily notes auto-seed matching items above blank checkboxes, and **Meridiem: Seed recurring tasks** backfills missing items into today without duplicates.
- **Mood / energy check-in.** One-tap `Locked in | Steady | Tired | Stressed | Low` chips inside Check-in, saved as `mood` frontmatter, shown as badges in the Review Highlights feed, and appended to CSV/JSON exports (so existing column positions stay intact).
- **Phone widget links (`obsidian://meridiem`).** Wire iOS Shortcuts, Android widgets, or desktop launchers directly into Meridiem (also copyable in Settings):
  - `obsidian://meridiem?do=open-today`
  - `obsidian://meridiem?do=add-todo&text=Buy%20milk`
  - `obsidian://meridiem?do=add-note&text=Quick%20thought`
  - `obsidian://meridiem?do=log-metric&field=steps&value=2000&mode=add`
  - `obsidian://meridiem?do=set-habit&id=primary&state=clean`
  - `obsidian://meridiem?do=set-mood&value=locked-in`
  - `obsidian://meridiem?do=start-focus&minutes=50`
  - `obsidian://meridiem?do=start-focus&subject=dsa&task=Graphs` (new in `0.4.0`)
  - `obsidian://meridiem?do=log-focus&minutes=45&subject=dsa&task=Graphs` (new in `0.4.0`)

  Write a space as `%20`. `field` can be `weight`, `steps`, `waterL`, `sleepHours`, `deepWorkHours`, `caloriesIn`, `caloriesTarget`, `proteinG`, `carbsG` or `fatG`; without `mode=add` the value replaces the day's total. A habit's `id` is shown next to it in Settings. `log-focus` is for time you focused somewhere else that ended just now. It needs `minutes` from 1 to 240, and `status=abandoned` plants a withered one and logs no time. Links act on the vault you used last, so add `&vault=My%20vault` if you have more than one.

| | |
| :---: | :---: |
| ![Extra habit pills and calendar sidebar](docs/screenshots/v03-pr2-habits.png) | ![Check-in panel with mood chips](docs/screenshots/v03-pr2-checkin-mood.png) |

![Extra habits and mood on phones, dark and Light Paper](docs/screenshots/v03-pr2-phone.png)

### Sections you can turn on & starter profiles (new in `0.3.0`)
All of these start off, so your new notes stay as they are until you want more.
- **Starter profiles.** Pick **Minimal**, **Athlete**, **Student** or **Full** in Settings to set the sections in one click, then change any of them by hand. A profile also sets the sleep and water row and the meal history table. Notes you already have are never changed; **Meridiem: Add missing sections to today’s note** adds them to today when you ask.
- **`## Schedule`.** Write `09:00–10:30 Graphs` (or `9-10:30`, `1-2:30pm`, or `11-1am` for a late night) and the day appears as a timeline above the list. Blocks that overlap get their own row.
- **`## Study` and `#subject` tags.** Write `1.5h #dsa Graphs`, `45m #os` or `1h30 #dbms`. The Review adds it all up as **Hours by subject**. A tag also counts on a ticked task with a time, and on a scheduled block once it is over, unless you logged that subject yourself that day. The same session under **Study** and as a ticked task counts once, and scheduled blocks that overlap share their time, also when one runs past midnight into the next day.
- **`## Expenses`.** Write the amount first: `120 eggs + chai`. Choose a currency and an optional monthly budget in Settings, and the Review shows what is gone and what each day left can cost, like `₹1,840 / ₹3,000`. Quick Capture gets an **Expense** tab, and there is a **Meridiem: Log an expense** command.
- **`## Journal`.** Your own morning and evening prompts, such as `Intention`, `Gratitude`, `Win`, `Lesson` and `Tomorrow`. If you put `Win` or `Tomorrow` here, new notes no longer ask for it in the Check-in. Answers show up in the Review.
- Saved reviews and CSV/JSON exports include all of it. New export columns come last, so existing ones keep their place.
- Turning a section off only hides it. Your notes and the rows in reviews you already saved stay, and exports still include everything.

| | |
| :---: | :---: |
| ![A schedule timeline, study time and expenses in a daily note](docs/screenshots/v03-pr3-sections.png) | ![Monthly budget and hours by subject in the Review](docs/screenshots/v03-pr3-review.png) |

![Sections, Review and starter profiles on a phone](docs/screenshots/v03-pr3-phone.png)

### Photo strip & Photo Wall (new in `0.3.0`)
Off until you turn on **Pictures** in Settings or pick the **Full** profile.
- **A strip in your note.** The images under `## Pictures` show as one row of thumbnails with their captions, in Live Preview and in Reading view. The note keeps ordinary links, `![[photo.jpg|caption]]` or `![caption](photo.jpg)`. A picture with text beside it also stays in its line, only smaller.
- **A closer look.** Click a photo to see it large. Zoom with the wheel, two fingers or a tap, and move on with the arrow keys or a swipe. In a photo that is zoomed in, the arrow keys look around. **Edit link** goes to its line in the note, and **Open file** to the photo itself. `Ctrl`/`Cmd`-click opens the file straight away.
- **Add photos** by pasting or dropping them into the section, or with the button at the end of the row. Phones get one button for the camera and one for the gallery. A photo is saved first and linked after that, so a save that fails never leaves a broken link behind. A file that isn't a photo is turned away, whatever its name says, and so are a photo that can't be opened and an SVG with scripts in it.
- **Your choice of folder.** New photos go where Obsidian keeps attachments, or into a folder you pick, such as `Photos/Daily`. They are named after the day, like `2026-12-30-canal.jpg`, and never replace a file that is already there. Photos that Obsidian can't show, such as an iPhone's HEIC, are saved as a JPEG if your device can open them.
- **Photo Wall.** The month and year reviews get a **Photos** tab with a tile for every day that has photos: the first one, the date, the day's alias, and how many there are. Click a tile to open that day's note. Thumbnails are made as you scroll and never saved.
- Highlights show how many photos a day has, and exports list them in a new last column.

| | |
| :---: | :---: |
| ![The Pictures strip in a daily note](docs/screenshots/v03-pr4-strip.png) | ![The Photo Wall in the monthly review](docs/screenshots/v03-pr4-wall.png) |

![The strip, a photo up close and the Photo Wall on a phone](docs/screenshots/v03-pr4-phone.png)

### More screenshots

| | |
| :---: | :---: |
| ![Daily note and sidebar](docs/screenshots/v02-daily-and-sidebar.png) | ![Monthly Atlas](docs/screenshots/v02-review-month.png) |
| ![Year in Pixels](docs/screenshots/v02-review-year.png) | ![Quick Capture](docs/screenshots/v02-quick-capture.png) |
| ![Meal Logger](docs/screenshots/v02-meal-modal.png) | ![Light Paper theme](docs/screenshots/v02-light-paper.png) |
| ![Focus timer in the check-in](docs/screenshots/v02-checkin-timer.png) | ![Monthly Atlas in Light Paper](docs/screenshots/v02-review-light-paper.png) |

| | |
| :---: | :---: |
| ![Phone](docs/screenshots/phone.png) | ![Phone check-in](docs/screenshots/phone-check-in.png) |
| ![Review on a phone, dark and Light Paper](docs/screenshots/v02-phone-review.png) | ![Sidebar calendar on a phone](docs/screenshots/v02-phone-sidebar.png) |

![Quick Capture and the Meal Logger on a phone](docs/screenshots/v02-phone-modals.png)

![All seven weekdays](docs/screenshots/weekdays.png)

## Install

### With BRAT (about 30 seconds)

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat) from Obsidian's community plugins.
2. Run **BRAT: Add a beta plugin** and enter `shxrey/meridiem`.
3. Enable **Meridiem** in **Settings → Community plugins**.
4. Pick a starter profile and a look in the setup guide, and press **Download** there for the wallpapers.

### By hand

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/shxrey/meridiem/releases) into `<your vault>/.obsidian/plugins/meridiem/`.
2. Enable **Meridiem** in **Settings → Community plugins**.
3. Press **Download** in the setup guide or in its settings, or copy `assets/wallpapers/` from this repository into the plugin's folder.

Then click the sunset icon in the ribbon, or run **Meridiem: Open today's note**.

## Your notes stay yours

Plain Markdown, no pasted JS, no hidden HTML anchors:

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

`carbsG`, `fatG`, `waterL` and `sleepHours` are added only once logged, and so is the `## Meals` table. `## Schedule`, `## Study`, `## Expenses`, `## Journal` and `## Focus` are ordinary lists too, and only there if you turn them on. `## Pictures` holds ordinary image links, with the strip on or off. `## To-Do` stays an ordinary task list, so phone widgets, shortcuts, and scripts can append lines safely.

## Privacy

No accounts, no telemetry, nothing sent anywhere. Network calls only occur when you explicitly click:
1. **Download**, in the setup guide or in Settings (fetches the 7 wallpapers from this GitHub repo), or
2. **Meal modal → Analyze or Estimate** (only once you've set up a provider in Settings). The photo and description go to the one provider you chose, and nowhere else:
   - **Google Gemini**, with your own API key. The key stays in Obsidian's secret storage on that device, never in your vault or `data.json`. Needs Obsidian 1.11.4 or newer. Note: on Gemini's free tier, Google's terms permit using submitted photos/prompts to improve its products, so photograph food only (no faces, screens, or papers).
   - **The server address you entered**, such as Ollama on your own computer.

Meal photos are shrunk in memory before they are sent, and are never saved in your vault. Imports are read on your device.

Photos you add under `## Pictures` are saved in your vault and go nowhere else. If a note links to a picture on the web, the strip loads it from there, just as Obsidian does without it. The Photo Wall never does.

## Settings on more than one device

Your settings sync as one file, `data.json`. Meridiem reads it again before each save and only changes what you changed, so different settings changed on two devices are normally both kept. Obsidian has no way to save a file only if nobody else changed it meanwhile, though. If two devices change the same setting at the same moment, the last one saved counts, and a change that arrives in the instant another is being saved can be lost. Likewise, if another device turns off **Study** or **Keep the garden in the note** at the very moment a session ends on this one, that session can still land in the note. If a setting isn't what you chose, set it again once both devices have synced.

## Development

```bash
npm ci
npm run dev        # rebuild on change
npm run typecheck
npm run lint
npm test           # Vitest, 100% coverage enforced on src/core/ + store.ts
npm run build      # production main.js (~289 KB, zero runtime dependencies)
```

## License

[MIT](LICENSE). Copyright (c) 2026 Shrey — Engineered by Shrey.

Meridiem is a clean-room project: all code, styles, SVG charts, and wallpapers were built for it, and none come from another template or plugin.
