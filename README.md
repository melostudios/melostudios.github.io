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

[![Tests](https://github.com/melostudios/melostudios.github.io/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/melostudios/melostudios.github.io/actions/workflows/pages.yml) [![License: MPL 2.0](https://img.shields.io/badge/license-MPL%202.0-555)](LICENSE)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/home/arrange-dark.webp" />
  <img src="public/home/arrange-light.webp" alt="A song of eight tracks on the timeline of the studio" />
</picture>

> **Early version.** The first beta is planned for January 22, 2027. Keep a `.melo` copy of anything you care about.

## What it does today

### Record

- **Sing over a song**, with a count-in. The delay of your computer is measured and removed.
- **Keep every take.** Turn on the loop, sing a verse several times, then drag across the takes to pick the best parts.
- **Hear yourself** with effects and tuning while you sing, on headphones. The browser adds a short delay, and the app shows how long it is.
- **Choose your gear:** microphone or audio interface, input on that interface, and headphones.

### Make a voice shine

- **One click** for a voice style, then a visual EQ, noise clean-up, softer "s" sounds, a compressor, warmth, doubling, chorus, reverb and echo.
- **Tune** a voice to the key of the song, from gentle to robotic.
- **Backing voices** that sing in harmony with yours.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/home/voice-dark.webp" />
  <img src="public/home/voice-light.webp" alt="The voice styles, the EQ and the effects of a track" />
</picture>

### Build, mix and export

- **Import** a song or stems (WAV, FLAC, MP3, Opus, M4A), or write a rhythm with the **beat machine**.
- **Edit** by dragging: move, trim, fade, split, duplicate, loop, undo.
- **Mix** with faders, or on the **Stage**: slide a track left or right, bring it closer to make it louder.
- **Export** the mix, every track, or the whole project as a `.melo` file.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/home/stage-dark.webp" />
  <img src="public/home/stage-light.webp" alt="The Stage: each track is a circle in a room" />
</picture>

### Make it yours

- **French or English**, day or night, four looks and four icon sets. Tell us which ones you prefer.

What comes next, in order: [docs/ROADMAP.md](docs/ROADMAP.md). You can also [try the design preview](https://melostudios.github.io/mockup/).

## Browser support

| Browser | Status |
| --- | --- |
| **Chrome and Edge** on a computer | Recommended. Automated tests run in Chrome. |
| Safari and Firefox | Not tested yet. Some export formats may be missing. |
| Phones and tablets | The layout adapts, but recording is not tested yet. |

Saving straight into a folder of your computer works in Chrome and Edge only, because other browsers do not allow it. They use the browser storage and `.melo` files.

## Where your work is saved

**In Chrome and Edge, choose a working folder on the first screen.** Each project gets its own subfolder, named after it, with a `.melo` file and its recordings as ordinary audio files, and saves itself as you work. Next time, click the project in the list, or open its `.melo` file, and carry on. Copy the folder to back up your music.

**Without a folder**, projects save themselves in the browser, on your device. Two things to know:

- **Clearing the browser data erases these projects.** Use **Export**, then **Complete project**, to keep a `.melo` copy.
- **They belong to the address of the site.** Move them to another computer or browser with a `.melo` file.

While you record, takes are written about once per second, so a crash costs a second at most.

In Chrome and Edge, you can install the studio as an app from the address bar. After the first visit, it also opens without a network.

## About

Melo Studios is a community project. It is built by musicians, testers, designers and developers who want recording music to stay free and open to everyone.

- **Free:** record, mix and export without paying. The code is open, so anyone can keep it running.
- **Yours:** your music stays on your device, and exports use standard formats.
- **Open:** plans, code and decisions are public, and everyone can take part.

The beta aims to let you record, import existing stems, mix and export a complete song. Desktop apps for macOS and Windows, then iOS, come later.

## Run it locally

You need [Node.js](https://nodejs.org) 22 or later.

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

[Mozilla Public License 2.0](LICENSE): you are free to use and modify the code. If you distribute files from this project that you have changed, those files must stay open under the same license. The app also includes [third-party software](public/third-party-licenses.txt).

---

© 2026 Melo Studios contributors · Made with ❤️ in Switzerland
