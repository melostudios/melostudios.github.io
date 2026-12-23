# Design guide

Melo Studios should feel obvious to somebody who has never opened a studio, and complete to somebody who has.

## Principles

1. **Voice first.** Recording a voice, and making it sound good, is always one click away.
2. **Show a control when it is useful.** Clip actions appear when a clip is selected; mute, solo and record appear on the current track or under the pointer. A control that is on always stays visible.
3. **Keep the shared landmarks.** Tracks on the left, time from left to right, transport in the center, a red record button, the space bar to play, M and S for mute and solo. Musicians should not have to relearn them.
4. **One gesture, one undo step.** Everything can be undone, so nothing needs a warning.
5. **Plain words.** "Voice style", not "vocal chain preset". Errors say what happened and what to do.
6. **Original work.** Layout, icons, colors, words and sounds are our own. Do not copy another product.

## Screens

| Screen | Purpose |
| --- | --- |
| Home | Continue a project, or discover the studio and create one |
| Arrange | Record and edit on the timeline |
| Mix | Balance the tracks with faders |
| Stage | Same balance, seen as a room: left to right is pan, back to front is volume |
| Selected track | One row of voice styles. **Adjust** opens tuning, the EQ, the other effects and pan |

## Looks

Four looks share the same layout, each with a day and a night mode. One icon in the top bar, on every screen, goes from day (the default) to night, then to the mode of the computer. **Minimal** is the default; the others are there to collect opinions.

| Look | Character | Fonts |
| --- | --- | --- |
| Minimal | White by day, near black at night, as on the home page | Geist |
| Clips | Cocoa, lilac, orange | Gabarito, Figtree |
| Wave | Blue with a coral accent | Sora |
| Reel | Plum and yellow, rounded | Unbounded, Instrument Sans |

The studio keeps what the home page promises: the same track colors, and the same rounded bars for the sound. Only what is chosen or under the pointer has a background. Menus and lists float, with rounded corners and a check mark. Areas are told apart by wide, light shadows rather than lines: `--lift` for cards and clips, `--shadow` for what floats, `--edge` for the side of a large area. At night, a thin highlight at the top does the same work.

Colors are variables at the top of `src/style.css`. Track colors are in `src/ui/look.tsx`. Logos are in `design/logo/`. The fonts are served by the app, so nothing is loaded from another site.

## Home page

The home page is a tool first: somebody who comes back sees their projects before anything else. Somebody new sees one sentence, one main button, and the song "Night Bus" drawn as a wave.

- White by day, black at night. It always uses the Minimal look.
- **One strong moment.** Scrolling takes the wave apart until each bar sits on its track in a picture of the studio. Everything else stays still. People who ask their device to reduce motion see the wave and the picture, without movement.
- Show the real studio, and only announce what is online. `node design/home-images.mjs` makes the pictures again, along with the data of the wave: run it when the studio changes.
- No invented numbers, quotes or logos.

## Languages

The studio speaks French and English. It starts in the language of the browser, and a quiet “FR” or “EN”, always the other language, changes everything at once. The code and the documentation stay in English.

```tsx
import { mark, t, useLanguage } from '../i18n'

<h2>{t('Free music')}</h2>
t('Delete {name}', { name: track.name })   // no text built from pieces
n === 1 ? t('1 take') : t('{n} takes', { n })
const STYLES = [{ name: mark('Warm') }]     // a table: t(style.name) when it is shown
t('High|voice')                             // the note after the bar tells two meanings apart
```

- **Add the French** in `src/i18n/fr/`, in the file of your screen or a new one: it is found by itself. Each line is `'English text': 'Texte français'`.
- `npm test` lists the texts that have no translation, or are not in `t()`. Until then, the English text is shown. `e2e/language.mjs` opens every screen in each language: it lists what is still in English, and fails when a text is cut off.
- **The engine speaks English.** Show its errors with `explain(error)` and its problems with `translateMessage(text)`. Their French is in `messages.ts`, with a name for each part that changes: `'A project can hold {n} tracks at most.'`.
- `useLanguage()` returns `'fr'` or `'en'`, for what depends on the reader, such as phonetics.
- Do not store a translated text in a project, except for a name the artist can change. Do not use one as an identifier.
- **French tone:** the words of a studio, short, with "tu". Keep the English words that musicians use: mix, reverb, solo, clip.
- **To add a language:** one line in `LANGUAGES` in `src/i18n/index.ts`, and a folder.

## Icons

Icons are drawn for this project on a 24 by 24 grid, in `src/ui/icons.tsx`. Track icons exist in four sets: Solid (default), Line, Blocks and Dots. A track gets an icon from its name, until somebody clicks it to choose another one.

## Design preview

`public/mockup/` is a self-contained page that shows where the design is going, including features that the studio does not have yet: harmonies, a beat machine, a note editor. It plays an original demo song, "Night Bus", generated by the code. It is a sketch: do not reuse its code in the app.
