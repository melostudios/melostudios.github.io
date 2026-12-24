# Contributing to Melo Studios

Musicians, testers, designers, translators and developers are all welcome. Please write issues and pull requests in English, and follow the [code of conduct](CODE_OF_CONDUCT.md).

## Original work only

Melo Studios builds on common multitrack studio conventions, but its content is original.

- Do not copy code, visuals, sounds, text or presets from another product.
- Do not decompile a competing app to contribute here.
- For any sound or image, state the author and license in the pull request.

## Use of AI

[docs/AI.md](docs/AI.md) tells musicians exactly what uses AI. Keep it true.

- A tool that relies on a neural network is optional, labelled in the interface and named in exported files: see [the engine guide](docs/ENGINE.md#saying-where-ai-is-used). State the license of its **weights** and what it was trained on.
- Discuss any tool that would generate music, voices or lyrics in an issue first.
- Contributions written with the help of an AI are welcome. Say so in the pull request, and make sure you understand and have tested them.

## Without coding

- **Measure the delay** of your own hardware: [how to do it](#measuring-the-delay).
- **[Report a bug](https://github.com/melostudios/melostudios.github.io/issues/new/choose)** with the device, browser, steps and expected result.
- **Suggest a feature** by describing the musical need before the solution. The [roadmap](docs/ROADMAP.md) shows what is planned.
- **Translate** the interface into your language: see [Languages](docs/DESIGN.md#languages).

### Measuring the delay

1. Open a project, click the headphones button, then **Allow microphone**.
2. Hold one earcup against the microphone, or use your speakers.
3. In the same menu, open **Recording delay** and click **Measure delay**, then **Check**. Your first project offers this window by itself.
4. Click **Download report** and attach the file to a [latency issue](https://github.com/melostudios/melostudios.github.io/issues/new/choose).

The app plays short sounds, finds them again in the microphone signal and moves each take earlier by that delay. The target is an error under 10 ms. The report contains your browser, microphone name and measurements, never any audio.

## Running the code on your computer

Only developers need this. Musicians use the website, with nothing to install.

With [Node.js](https://nodejs.org) 22.12 or later:

```sh
npm install
npm run dev         # then open http://localhost:5173
npm test            # quick tests of calculations
npm run build
npm run test:e2e    # in a real browser: Linux with PulseAudio and Chrome
```

On an Android phone connected over USB with debugging enabled, run `adb reverse tcp:5173 tcp:5173`, then open the same address in Chrome.

| Place | What is there |
| --- | --- |
| `src/audio/` | Recording, accurate to the frame, and delay measurement |
| `src/studio/` | The engine, which knows nothing about the screen ([guide](docs/ENGINE.md)) |
| `src/ui/`, `src/App.tsx` | What you see and touch ([guide](docs/DESIGN.md)) |
| `src/i18n/` | French and English ([how to translate](docs/DESIGN.md#languages)) |
| `tests/`, `e2e/` | Quick tests, and tests in a real browser |
| `design/` | Logos, and the scripts that make the pictures |
| `public/` | Files served as they are: fonts, icons, pictures and free music |

## Writing code

1. Pick an issue and say that you are taking it.
2. Create a branch from `main`.
3. Read the guide of what you change: the [engine](docs/ENGINE.md) or the [design](docs/DESIGN.md).
4. Check that `npm test` and `npm run build` pass.
5. If musicians can do something new, add it to the current version in `CHANGELOG.md`, in one short line per feature, and take it off the [roadmap](docs/ROADMAP.md).
6. Open a short pull request that covers a single topic. Its branch is deleted once it is merged.

Code, comments and commit messages are in English. The interface is translated: see [Languages](docs/DESIGN.md#languages).

Three principles guide our choices:

- **Local first.** No core feature depends on a server.
- **Never lose a take.** Data safety comes before new features.
- **Few dependencies.** A new library must be justified and have a compatible license.

Any change to recording or playback must be checked with `npm run test:e2e` or measured on a real device.

By submitting a contribution, you agree that it is published under the [MPL 2.0 license](LICENSE).
