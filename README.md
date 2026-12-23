<div align="center">

<a href="https://melostudios.github.io/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png" />
    <img src="docs/images/banner-light.png" alt="Melo Studios. A music studio nobody can take away." width="100%" />
  </picture>
</a>

Record your voice, sing over a song, mix and export, right in your browser.<br />
Free and open source. No account, no ads, and your music stays on your device.

**[Open the studio](https://melostudios.github.io/)** · [Roadmap](docs/ROADMAP.md) · [Contribute](CONTRIBUTING.md) · [Report a problem](https://github.com/melostudios/melostudios.github.io/issues/new/choose)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/home/arrange-dark.webp" />
  <img src="public/home/arrange-light.webp" alt="A song of eight tracks on the timeline of the studio" />
</picture>

> **Beta.** The studio is young: some things may break or change. Keep a `.melo` copy of anything you care about (**Export**, then **Complete project**), and [tell us what goes wrong](https://github.com/melostudios/melostudios.github.io/issues/new/choose).

## What it does today

### Record

- **Sing over a song**, with a count-in. The delay of your computer is measured and removed.
- **Keep every take.** Turn on the loop, sing a verse several times, then drag across the takes to pick the best parts.
- **Hear yourself** with effects and tuning while you sing, on headphones. The browser adds a short delay, and the app shows how long it is.
- **Choose your gear:** microphone or audio interface, input on that interface, and headphones.

### Make a voice shine

- **One click** for a voice style, then a visual EQ, noise clean-up, softer "s" sounds, a compressor, warmth, doubling, chorus, reverb and echo.
- **Tune** a voice to the key of the song, which the studio can find by listening, from gentle to robotic.
- **Backing voices** that sing in harmony with yours.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/home/voice-dark.webp" />
  <img src="public/home/voice-light.webp" alt="The voice styles, the EQ and the effects of a track" />
</picture>

### Build, mix and export

- **Import** a song or stems (WAV, FLAC, MP3, Opus, M4A, MIDI) and sing over them.
- **Separate** the voice and the instruments of a song (15 minutes at most), on your computer.
- **Make a beat** on a grid, and **play instruments** with a note editor or a MIDI keyboard.
- **Edit** by dragging: move, trim, fade, split, duplicate, loop, undo.
- **Mix** with faders, or on the **Stage**: slide a track left or right, bring it closer to make it louder.
- **Export** the mix, a short excerpt to post, every track, or the whole project as a `.melo` file.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/home/stage-dark.webp" />
  <img src="public/home/stage-light.webp" alt="The Stage: each track is a circle in a room" />
</picture>

### Make it yours

- **French or English**, day or night, and a color and an icon for each track.

What comes next, in order: [docs/ROADMAP.md](docs/ROADMAP.md). You can also [try the design preview](https://melostudios.github.io/mockup/).

## Browser support

| Browser | Status |
| --- | --- |
| **Chrome and Edge** on a computer | Recommended. Automated tests run in Chrome. |
| Safari and Firefox | Not tested yet. Some export formats may be missing. |
| Phones and tablets | The layout adapts, but recording is not tested yet. |

The studio keeps your music in a folder of your computer. Only Chrome and Edge allow a website to do that.

## Where your work is saved

**In Chrome and Edge, your music lives in a folder you choose.** The studio asks for it before your first project. Each project then gets its own subfolder, named after it, with a `.melo` file, its recordings and exports as ordinary audio files, and a summary you can read. It saves itself as you work. All your settings, language included, are in `Melo Studios.md`, in the same folder: you can read and change them there. Next time, click the project in the list, or open its `.melo` file, and carry on. Copy the folder to back up your music.

**In Safari and Firefox**, projects stay in the browser, on your device, and clearing the browser data erases them. Use **Export**, then **Complete project**, to keep a `.melo` copy or to continue on another computer.

While you record, takes are written about once per second, so a crash costs a second at most.

In Chrome and Edge, you can install the studio as an app from the address bar. After the first visit, it also opens without a network.

## Your music, your rules

Melo Studios is built so that nobody stands between you and your music.

- **Your files stay with you.** Projects and recordings live on your device, in the folder you choose. There is no copy anywhere else.
- **Open formats.** Recordings are ordinary audio files. A `.melo` file is an ordinary ZIP or JSON file that other software can read.
- **No account and no tracker.** There is nothing to sign up for, and nobody measures what you do.
- **The page talks only to its own site**, with two exceptions that wait for you to press a button: the lyrics search sends a title and an artist to LRCLIB, and "Report a problem" sends your message to Formspree. A security policy makes the browser block requests to any other site.
- **It cannot be taken away.** The code is open, and the built studio is a set of plain files: anyone can host it, or keep using it without a network.

## About

Melo Studios is a community project. It is built by musicians, testers, designers and developers who want recording music to stay free and open to everyone.

- **Free:** record, mix and export without paying. The code is open, so anyone can keep it running.
- **Yours:** your music stays on your device, and exports use standard formats.
- **Open:** plans, code and decisions are public, and everyone can take part.

The goal of the beta: let you record, import existing stems, mix and export a complete song. Desktop apps for macOS and Windows, then iOS, come later.

## Run it locally

You need [Node.js](https://nodejs.org) 22.12 or later.

```sh
npm install
npm run dev
```

Open the address shown (`http://localhost:5173`). Wired headphones are recommended.

### On an Android phone

Browsers only allow microphone access on `localhost` or over HTTPS. Connect the phone over USB with debugging enabled, then run:

```sh
adb reverse tcp:5173 tcp:5173
```

Then open `http://localhost:5173` in Chrome on the phone.

## Help us measure latency

1. Click the headphones button at the top, then **Allow microphone**.
2. Hold one earcup against the microphone, or use your speakers.
3. Click **Measure delay**, then **Check**.
4. Click **Download report** and attach the file to an issue, along with your device and headphone model.

The target is an error under 10 ms after correction. The report contains your browser, microphone name and measurements, never any audio.

## How the repository is organized

| Place | What is there |
| --- | --- |
| `src/audio/` | Recording and latency measurement |
| `src/studio/` | The engine: projects, playback, effects, instruments, saving. It knows nothing about the screen. |
| `src/ui/`, `src/App.tsx` | What you see and touch |
| `tests/` | Quick tests of calculations |
| `e2e/` | Tests in a real browser |
| `docs/` | Guides for the engine and the design, and the roadmap |
| `design/` | Logo sources |
| `public/` | Files served as they are, including the design preview |
| `.github/` | Automatic checks, publication, and templates |

[CHANGELOG.md](CHANGELOG.md) lists what is new. Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).

## How it works

| File | Role |
| --- | --- |
| `src/audio/recorder.worklet.js` | Captures the microphone on the audio thread, accurate to the frame |
| `src/audio/dsp.ts` | Generates the test signal and measures its delay |
| `src/audio/calibration.ts` | Measures and checks the total delay |
| `src/studio/` | Studio engine: tracks, clips, mixer, effects, import, export and saving ([guide](docs/ENGINE.md)) |
| `src/audio/wav.ts` | 24-bit WAV export |
| `src/App.tsx`, `src/ui/` | User interface ([design guide](docs/DESIGN.md)) |
| `src/i18n/` | French and English ([how to translate](docs/DESIGN.md#languages)) |
| `public/mockup/` | Interactive design preview, separate from the studio |

The app plays short sounds, finds them again in the microphone signal and works out the total delay. Each take is then moved earlier by that amount. The delay can change every time audio starts, so measure it again in each session.

## Current limits

- Not yet tested with a real audio interface.
- Automated alignment tests cover Chrome on Linux only. Safari, Firefox and phones still need testing.

## Tests

```sh
npm test            # audio calculations
npm run build
npm run test:e2e    # Linux with PulseAudio and Chrome: uses the app and loops its output back into the microphone
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[Mozilla Public License 2.0](LICENSE): you are free to use and modify the code. If you distribute files from this project that you have changed, those files must stay open under the same license. The app also includes [third-party software](public/third-party-licenses.txt). The [music served with the app](public/music/README.md) keeps the licenses of its authors.

---

© 2026 Melo Studios contributors · Made with ❤️ in Switzerland
