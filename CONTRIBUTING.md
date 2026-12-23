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

- **Measure latency** on your own hardware and attach the report to an issue (see the README).
- **[Report a bug](https://github.com/melostudios/melostudios.github.io/issues/new/choose)** with the device, browser, steps and expected result.
- **Suggest a feature** by describing the musical need before the solution. The [roadmap](docs/ROADMAP.md) shows what is planned.
- **Translate** the interface into your language: see [Languages](docs/DESIGN.md#languages).

## Writing code

1. Pick an issue and say that you are taking it.
2. Create a branch from `main`.
3. Read the guide of what you change: the [engine](docs/ENGINE.md) or the [design](docs/DESIGN.md).
4. Check that `npm test` and `npm run build` pass.
5. If musicians will notice the change, add a line to `CHANGELOG.md`.
6. Open a short pull request that covers a single topic.

Code, comments and commit messages are in English. The interface is translated: see [Languages](docs/DESIGN.md#languages).

Three principles guide our choices:

- **Local first.** No core feature depends on a server.
- **Never lose a take.** Data safety comes before new features.
- **Few dependencies.** A new library must be justified and have a compatible license.

Any change to recording or playback must be checked with `npm run test:e2e` (Linux with PulseAudio and Chrome) or measured on a real device.

By submitting a contribution, you agree that it is published under the [MPL 2.0 license](LICENSE).
