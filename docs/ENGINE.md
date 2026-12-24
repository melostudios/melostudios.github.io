# Studio engine

`src/studio` holds the whole studio without any interface, so the UI can change freely.

```ts
import { Studio } from './studio/studio'
import * as edit from './studio/edit'

const studio = await Studio.create()
await studio.importFiles(files)            // one new track per file
studio.edit((p) => edit.updateTrack(p, id, { gain: 0.8 }))
await studio.play()
```

## Connecting a UI

- **State:** `studio.state` is immutable. In React: `useSyncExternalStore(studio.subscribe, () => studio.state)`.
- **Every frame:** read `studio.position`, `studio.level(trackId)`, `studio.level()` for the mix, and `studio.recordingPeaks` while recording. They do not trigger `subscribe`.
- **Waveforms:** `studio.peaks(assetId)` returns `[min, max]` pairs and their rate per second. A clip shows the part from `offset` to `offset + duration`.
- **Edits:** pass any function of `edit.ts` to `studio.edit`. Undo comes for free.
- **Gestures:** for a drag or a fader, pass the same group name each time and compute from the start of the gesture, then call `endGesture()`. The whole gesture is one undo step:

```ts
studio.edit((p) => edit.moveClips(p, ids, totalDelta), 'move')  // on each pointer move
studio.endGesture()                                             // on release
```

- **Browser rule:** audio starts only after a click or key press, so call `play`, `record` or `openMicrophone` from one.

## Recording a voice

```ts
await studio.openMicrophone(deviceId)       // from a click
await studio.detectInputChannel()           // while the singer sings, on an interface with several inputs
await studio.calibrate()                    // headphones against the microphone; opens it if needed
await studio.record(trackId, { countInBars: 1 })
await studio.stop()
studio.edit((p) => edit.useTake(p, trackId, takeId, from, to))
```

- **Devices:** `state.inputs` and `state.outputs` list them. `setInputChannel` picks one channel, and `inputLevel(channel)` shows which one is live. `setOutput` works in Chrome and Edge only (`canChooseOutput`).
- **Delay:** `calibrate()` fills `state.calibration` and keeps the result in the settings with the names of the microphone and of the output. The next visit finds it again (`kept: true`) when both are the same. A browser does not always start with the same delay: expect up to about 15 ms of error until it is measured again. `delayIsUnknown` tells whether to offer the measurement.
- **Takes:** every pass is kept in `track.takes`. With the loop on, each loop makes a take. `useTake` puts a take, or a part of it, on the track.
- **Hearing yourself:** `setMonitoring(trackId)` plays the microphone through the effects of the track. The browser adds a delay (`monitoringDelayMs`), so prefer the direct monitoring of the microphone or interface when it has one.
- **Presets:** `VOICE_PRESETS` in `presets.ts` replace `track.effects`.

### Two devices, two clocks

A microphone and headphones plugged into different devices drift apart, slowly but without limit. When `state.suggestedOutput` is set, the microphone has its own headphone output: offer it, because one device has one clock. Otherwise ask the singer to calibrate again from time to time.

## Pitch correction

`track.tune` holds the key, the scale (`SCALES` in `tune.ts`), the amount and the speed: 0 ms sounds robotic, 100 ms keeps a natural vibrato. It is separate from `track.effects`, so voice presets do not change it.

```ts
studio.edit((p) => edit.updateTrack(p, id, { tune: { ...track.tune, on: true, key: 9, scale: 'minor' } }))
```

- It is prepared in the background, about 3 seconds per minute of singing the first time, then almost at once. `state.tuning` is true meanwhile, and the track plays its previous version. Exports wait for it.
- **Harmonies:** set the key first, then `edit.addHarmony(p, trackId, 2, 'High voice')` adds a track that sings a third above the lead, in its key. `tune.harmony` counts steps of the scale, up or down.
- `await studio.findKey(trackId?)` finds the key of a track, or of the whole song, with its tuning. `edit.setKey(project, found)` applies it to every voice. Below a `confidence` of about 0.5, show the `alternatives` too.
- It works on one voice at a time, not on chords or a full song.
- With `setMonitoring`, singers hear a live version of it, about 3 ms later than without (`live-tune.worklet.js`). The recording stays untouched: the take is corrected afterwards, more precisely, with the same settings. A `harmony` is not heard live.

## Key and speed of a song

```ts
await studio.changeKeyAndSpeed(-2, 0.9)   // two semitones down, at 90 %
await studio.changeKeyAndSpeed(0, 1)      // as imported
```

- It applies to the imported songs (`songAssets`), never to takes, beats or notes. Both values count from the songs as imported: changing them again starts from the originals.
- `stretch.ts` runs [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) (MIT) in an offline audio context; new sound files are stored next to the originals, which stay.
- The original stays part of the project (`usedAssets`): loaded, saved, copied to the folder and put in the `.melo` file. Such a project is stored as format 10.
- The tune key follows the semitones. When nothing else is in the project, the tempo, loop, lyrics and curves follow the speed; otherwise recordings stay where they are.

## Tempo of a song

```ts
const found = await studio.findTempo()            // of the longest recording, or null
studio.edit((p) => edit.lineUp(withTempo(p, found.bpm), found.clipId, found.firstBar))
```

- The song must have a steady tempo. Below a `confidence` of 0.3, say that no beat was heard.
- It may hear half or double the tempo: offer `alternatives`.
- `lineUp` moves the recordings and the words by less than a bar, so that the first beat of a bar falls on a bar line. Beats and notes follow the tempo by themselves.

## Automation

```ts
studio.edit((p) => edit.setPoints(p, trackId, 'volume', [{ time: 0, value: 1 }, { time: 4, value: 0 }]))
```

- Two curves per track, `RIDES` in `model.ts`: `volume` multiplies the fader (1 is unchanged, 2 is twice as loud), `reverb` adds reverb on top of the track's own.
- Between two points the value moves in a straight line. Before the first and after the last, it holds.
- They act after the fader, so the reverb and the meter follow them, live and in exports alike. A change while playing glides over 5 ms.
- While stopped, the setting rests on the value at the playhead, so a monitored voice matches the song there.
- They follow the music when the tempo or the grid is changed, and are stored as format 8.

## The room and the echo

All tracks send to one reverb. `Project.room` picks its impulse (`ROOMS`, format 13; none is the studio, as songs have always sounded). The echo stays per track; `shareEcho` copies the time and repeats of one to the others.

## Sampler

A part whose instrument is `sample` names a piece of a recording (`Part.sample`: asset, start, length, root note, whole). `sample.ts` plays it at another speed for each note; the sound is computed like the other patterns. The recording is kept, saved and merged with the project although no clip plays it (`usedAssets`). Format 15.

## Amps

`amp.ts` builds a guitar or bass amp from filters and one `WaveShaper`, between the EQ and the dynamics, only for tracks that use it (`Effects.amp`, format 14). The output gain keeps the level of a plugged instrument.

## Under the voice

A track with `duck` set is lowered while a voice track sounds. `duck.ts` reads the loudness of the voices in blocks of 50 ms and gives a curve of points; the transport and the export schedule it on a gain of its own, before the automation. Voice tracks are what was recorded, their copies and the voice taken out of a song (`voiceTracks`). Format 12.

## A melody turned into notes

```ts
const { notes, clarity } = await studio.findMelody(trackId, clipIds)  // all the clips without `clipIds`
studio.edit((p) => edit.addMelody(p, trackId, notes, newTrack('Voice notes')))
```

- It hears the track with its pitch correction, so a corrected voice or a harmony gives the notes that are heard.
- `clarity` goes from 0 to 1. Below about 0.5, the sound was probably not a single voice or instrument.
- Notes keep the timing of the singer. `snapNotes` in `notes.ts` moves them to the grid.
- Singers a little under or over the usual tuning still get the notes they meant.
- The same note held again without any dip, consonant or attack becomes one long note: nothing in the sound tells them apart.

## Splitting a song into its parts

```ts
const made = await studio.separateVoice(trackId)                  // voice and instruments
const four = await studio.separateVoice(trackId, undefined, 'band')  // voice, drums, bass and the rest
studio.cancelSeparation()
```

It adds a track per part under the song, and mutes the song. `state.separation` gives the progress, and `asset.stem` tells the parts from whole songs. The song can be played and edited meanwhile; the work pauses during a take.

- **Everything happens on the device.** The first use downloads about 21 MB for two parts, or 40 MB for four, kept by the browser for later, network or not.
- **All parts together are exactly the original**, because the last one is the song minus the others.
- **Time and memory:** two parts take about a ninth of the duration on two processor cores, and up to 400 MB per core used (four at most). Four parts take about twice as long. No graphics card is needed.
- **Length:** 15 minutes at most for all the sounds of a track with two parts, 8 minutes with four. The decoded sound stays in memory.
- **Quality:** on three complete songs with a known voice, the voice comes out at 5.5 to 10.8 dB (signal to distortion). Drums and bass were only checked on their levels, not by ear. Instrumental pieces leave the voice almost silent. Good enough to play along or to work on an arrangement, not to replace the original recording.
- **Space:** each part is stored without loss, about 16 MB per minute of stereo song.
- **Limits:** some of each part is always heard in the others. What is above 16.5 kHz stays with the instruments or the rest. Backing vocals count as voice.

The networks are the "2stems" and "4stems" models of [Spleeter](https://github.com/deezer/spleeter), by Deezer. Its authors state that the [code and the pre-trained models are distributed under the MIT license](https://joss.theoj.org/papers/10.21105/joss.02154); they were trained on their own catalogue, which they cannot publish. We rejected better known models whose weights are restricted to research or have no license. `tools/separation-model.py` converts the original files. Do not replace one without checking the license of the **weights**, not only of the code.

## Tracks from another copy

```ts
const other = await studio.readOtherCopy(file)     // a complete .melo; changes nothing
await studio.importTracks(other, ids, (name) => `${name} (theirs)`)
```

`merge.ts` lists the tracks that are new or changed (`compareTracks`) and adds the chosen ones. Nothing is replaced: a changed track comes in under yours. The tempo and key of your project stay: beats and notes follow your tempo, and recordings keep their place in seconds.

## A song made by several people

No account and no server: the `.melo` file goes back and forth.

```ts
const file = await studio.invitation(name)   // saves the name, puts it on unsigned tracks, packs the project
studio.keepTracks(from, addedIds)             // goes in the history of the song
studio.ignoreTracks(addedIds)                 // one undo step
```

The name of the musician is the setting `Artist name`. Each track can carry an `author`, and the project a `history` of who brought what (format 11). Names go in `CREDITS.txt` and in the comment of exported files. They are declared by the people, never checked.

## Saying where AI is used

`ai.ts` lists the tools that rely on a neural network and how to recognise the sounds they made. The badge in the interface, the summary of the project and the exported files all read it, and [AI.md](AI.md) explains it to musicians. A tool that is not listed there must not ship.

- `aiIn(project, heard, range)` gives the tools behind what is heard. A mix leaves out muted tracks, an excerpt what is outside it, and each separate track speaks for itself.
- `aiStatement(tools)` is the sentence written in the comment of the file (WAV, FLAC, MP3, Opus, M4A). It never contains the name of a song or a track.
- An exported file that is imported again is an ordinary sound: its comment is not read back.

## Mastering

```ts
await studio.setMastering(true)   // measures the whole song, a few seconds, then one undo step
```

- **The chain:** a low cut at 25 Hz, a gentle compressor, then the limiter at -1.1 dB, which also watches the wave between its samples. It is the same live and in exports, and adds no delay.
- **The level:** -14 LUFS with peaks under -1 dB, [as Spotify asks](https://support.spotify.com/artists/article/loudness-normalization/). `loudness` follows ITU-R BS.1770.
- **Very dynamic music stays a little quieter:** peaks are never pushed down by more than 6 dB. `project.mastering.loudness` tells what the song reaches.
- **It replaces the master volume**, which comes back when mastering is turned off.
- **Exports measure the song again** when it changed since. Live, the gain stays the one of the last measure.
- Separate tracks are exported without it, and an excerpt sounds as it does in the mastered song.
- Checked against ffmpeg (`ebur128`) on eight pieces of music, among them a drum loop: seven reach -14 LUFS within 0.1, a solo drum loop -14.5. WAV peaks stay under -0.9 dB; MP3 can add up to 0.7 dB.

## Where projects live

By default in the browser's own storage. In Chrome and Edge (`folderSupported`), the artist can choose a folder of the computer instead:

```ts
await studio.chooseFolder()      // from a click; browser projects move to the folder
await studio.reconnectFolder()   // from a click, when state.folderNeedsPermission is true
await studio.forgetFolder()      // back to the browser's storage
```

`listProjects`, `openProject`, `createProject` and saving then use the folder. Each project is a readable subfolder:

```
Melo Studios.md                            settings of the app
My song/
  My song.melo                             the project (JSON)
  My song.md                               a summary, for people
  audio/Lead voice 1b4e28ba-….wav          the recordings, as they were
  exports/My song.mp3                      finished mixes
  backup/previous.json                     an earlier version of the project
  backup/Before a deletion ….json          versions that held more recordings
```

Everything is an open format, works without a network, and can be copied, synchronised or backed up like any folder.

- **`Melo Studios.md`** holds lines such as `- Day or night: Night`. `studio.saveSettings({ 'Day or night': 'Night' })` changes them, and `state.settings` holds what was read. People can edit the file: check every value before using it. Lines we do not know are kept. Every setting is in the file, with its current value and a table of what can be written: `Studio.create({ settings })` takes the name, value and choices of those of the interface (`src/ui/preferences.ts`), and those missing from the file are added when the folder opens. The file has the last word over the browser, except for what the artist changed on the screen before the folder was open. Without a folder, settings stay in the browser. The microphone, its input and the output are remembered here by name, because identifiers change from one browser to the next: `openMicrophone()` without an argument finds them again.
- **`My song.md`** is written at each save and never read. Once somebody changes it, it is theirs, and the summary goes to `My song - summary.md`.
- **`exports`**: `studio.saveExport(file)` puts an export there without overwriting anything, and returns its path, or null without a folder.

- **The `.melo` file is the project.** `studio.importProject(file)` returns `'reopened'` when it belongs to a project of the chosen folder, and `'added'` when it is a complete backup made by `exportProject()`. Older folders with a `project.json` still open.
- Renaming a project renames its folder and its file shortly after. Everything is copied and compared before the originals are removed. A folder the artist named by hand keeps its name.
- `toStored(project)` writes the oldest format version able to read the project: 1, 2 when it has a beat, 3 when it has notes, 5 when it has lyrics, 6 when it has music with a license, or 7 when it is mastered. An older page then refuses the project instead of losing them. Do the same for anything new that would be missed.
- Before a save that takes recordings out of the project, such as deleting a track, the version that held them is kept in `backup`, with its date. The last 30 stay. To go back, copy one over the `.melo` file while the app is closed.
- `backup` also holds an earlier version, reopened by itself if the project file is damaged. Without one, the project is listed with `damaged: true` and its files are left alone.

- Changes are saved by themselves, about half a second after each edit.
- A project folder copied by hand becomes a separate project.
- When saving fails, the work stays in memory (`state.saving` is `failed`), can still be exported with `exportProject()` or `unsavedTakeFile(assetId)` for each of `state.unsavedTakes`, and is saved again by itself.
- Unused recordings stay in `audio` until someone deletes them by hand. In the browser's storage, they are deleted after two weeks. Other files are never touched.
- A take in progress is protected in the browser's storage, then written to the folder when it ends.

Times are in seconds, gains are linear (1 is unchanged), pan goes from -1 to 1.

## Music by other authors

`studio.importFiles(files, 0, credit)` keeps the author, license and source page of downloaded music in `asset.credit`, and `edit.setCredit` corrects them later.

- `conditions(creditsOf(project))` says what the licenses ask for before publishing, and `creditsText` gives the credits to paste. Separate tracks are exported with a `CREDITS.txt`.
- A license that is missing or unknown is never taken for a permission.
- Links are typed by people or read from files: pass them through `webAddress`, which only accepts web pages.
- The music served with the studio is in `public/music`, with its sources. It is loaded on demand and needs a network.
- The studio does not contact any of the music sites. They open in their own tab. The list is the line `Music sites` of the settings file (`src/ui/sites.ts`): a name and an address per site, separated by semicolons.

## Files

| File | Role |
| --- | --- |
| `model.ts` | Project data, validation of untrusted files |
| `edit.ts` | Pure editing functions: move, trim, split, duplicate, fades |
| `history.ts` | Undo and redo |
| `mixer.ts`, `dynamics.worklet.js` | Gate, EQ, de-esser, compressor, saturation, doubling, chorus, delay, pan, fader, reverb send |
| `limiter.worklet.js` | Master limiter |
| `mastering.ts`, `src/audio/loudness.ts` | One-click mastering, and the loudness and true peak of a song |
| `schedule.ts`, `transport.ts` | Clip scheduling, playback, loop, metronome, count-in |
| `codecs.ts` | Import and export formats |
| `credit.ts` | Licenses, credits and conditions to publish |
| `storage.ts` | Projects, audio and takes in progress, in IndexedDB |
| `tune.ts`, `tuner.ts`, `tune.worker.ts` | Pitch correction, and its preparation in the background |
| `separation/` | Separation of the voice: signal processing (`dsp.ts`), network (`separate.worker.ts`), files and progress (`separator.ts`) |
| `amp.ts` | Guitar and bass amps |
| `sample.ts` | Plays a recording at other speeds, for the sampler |
| `beat.ts`, `notes.ts` | Beat machine and instruments: patterns, and the sounds computed from them |
| `midi.ts` | MIDI file reader |
| `stretch.ts` | Changes the key and the speed of a song, one without the other |
| `duck.ts` | Lowers a track while somebody sings |
| `merge.ts` | Compares two copies of a song, and adds the chosen tracks |
| `tempo.ts` | Finds the tempo of a song and where its bars start |
| `key.ts`, `melody.ts`, `listen.ts`, `listen.worker.ts` | Finds the key of a song and the notes of a melody, in the background |
| `live-tune.worklet.js` | Pitch correction heard while singing |
| `markdown.ts` | The Markdown files of the folder: settings, and project summaries |
| `folder.ts` | Projects in a folder of the computer |
| `archive.ts` | `.melo` project files (a ZIP with `project.json` and the audio) |
| `presets.ts` | Voice presets |
| `studio.ts` | Ties everything together |

## Rules worth keeping

- **Clips on a track never overlap.** A new or moved clip replaces what lies under it.
- **Playback and export share the same mixer**, so an export sounds like the studio.
- **Effects must not add delay**, or the track falls out of time. That is why we do not use the browser's compressor.
- **Below full scale, the mix is not touched.** The limiter sees peaks coming 1.5 ms ahead (`mixDelay`). This delay is added to the recording latency and removed from exports.
- **Every cut gets a 3 ms fade** when it is played, except between two clips that continue the same sound. The project data does not change.
- **Takes are written to disk about once per second** while recording, and recovered if the page closes.
- **The recorded latency is hidden, not deleted:** it sits before the clip `offset`.

- **The microphone delay can grow by itself.** When audio arrives late, the browser inserts a short gap of pure zeros and stays late. The recorder recognises these gaps, removes them and updates the latency (`mic.slipped`).

## Lyrics

`project.lyrics` holds the words, the start of each line and the corrected pronunciations. `src/lyrics` does the work, without any interface:

| File | Role |
| --- | --- |
| `lyrics.ts` | Data, validation, pasted text and LRC files, times |
| `korean.ts` | Korean as it is really pronounced: linking, assimilation, hardening |
| `japanese.ts` | Japanese, from the words and readings of the dictionary |
| `english.ts` | English, from the CMU dictionary |
| `european.ts`, `french.ts` | Spanish, Italian, German and French, by rules |
| `sounds.ts` | How sounds and syllables are written for each reader |
| `phonetics.ts`, `phonetics.worker.ts`, `pronounce.ts` | The whole song, in the background |
| `find.ts` | Search for the lyrics of a released song |

- **The reader matters.** 우 is written "u" for an English reader and "ou" for a French one. It is the language of the interface. To add a reader, extend `READERS`, the tables in `sounds.ts` and `korean.ts`, and `japanese.ts`.
- **Automatic pronunciations are not saved**, only corrections are, for each reader. An improved rule therefore reaches existing projects.
- **Dictionaries** (17 MB for Japanese, 1 MB for English) are published by the build, downloaded only for songs that need them, then kept on the device.
- **Known limits:** the sung reading of a kanji may differ from the usual one, German compounds and French verbs in *-ent* are guessed, and other languages are written by hand.
- **Never put the lyrics of an existing song in this repository**, tests included.

## Formats

| Format | Import | Export |
| --- | --- | --- |
| WAV | Yes | 16-bit, 24-bit, 32-bit float |
| FLAC, MP3 | Yes | Yes |
| Opus (Ogg) | Yes | Where the browser can encode it |
| M4A (AAC), MP4 audio | Where the browser can read it | Where the browser can encode it |
| MIDI | Yes, as notes for the built-in instruments | Not yet |

Use `canExport(format, sampleRate)` before offering a format.

## Known limits

- Decoded audio stays in memory: about 12 MB per minute for a mono track at 48 kHz, twice that in stereo.
- Exports use the sample rate of the audio device.
- The MP3 encoder contains LAME (LGPL), in a separate file downloaded on demand. Review it before publishing on an app store.
