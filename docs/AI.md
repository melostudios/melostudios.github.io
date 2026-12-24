# What uses AI, and what does not

Melo Studios generates no music, no voice and no lyrics. One tool uses a neural network, and it only runs if you ask for it. The code itself is written with the help of an AI.

| | Neural network | How it works |
| --- | --- | --- |
| **Split a song into voice and instruments, or voice, drums, bass and the rest** | **Yes** | [Spleeter](https://github.com/deezer/spleeter), by Deezer, sorts a sound that already exists |
| Voice effects: EQ, compressor, noise clean-up, softer "s" sounds, reverb, echo, guitar and bass amps | No | Calculations, as on a mixing desk |
| Pitch correction | No | Measures the note you sing and moves it to the right one |
| Backing voices | No | Your own recording, moved to other notes. No voice is invented |
| Finding the key or the tempo, turning a melody into notes | No | Measures the sound and compares it |
| Changing the key or the speed of a song | No | Calculations ([Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch)) |
| Beats, instruments and sampler | No | Sounds computed by formulas, or your own recording played at other speeds |
| Pronunciation of lyrics | No | Dictionaries and rules |

## What it means for you

- **Your music stays with you.** Separation works on your device. Nothing is sent, and your music trains no AI.
- **You choose.** The tool carries an "AI" label. If you never click it, nothing in your song has been through a neural network of ours.
- **What we do not know.** Deezer trained Spleeter on music it cannot publish, so nobody outside can check that music. Melo Studios cannot know either how the music you import was made.
- **Rights do not change.** Separating a song does not give you the right to publish its voice or its instruments.

## What exported files say

When a separated track can be heard in a mix or an excerpt, the comment of the file says:

> AI use in Melo Studios: A neural network (Spleeter, by Deezer) separated the parts of an existing recording, such as the voice or the drums. It generated no music and no voice.

The export window tells you before you export. When you export every track, only the files of the separated tracks say it. Files without separated sound say nothing, which is not a certificate that no AI was used elsewhere.

Streaming services and distributors have their own forms and rules about AI, and they change. The comment helps you to answer; it does not fill in their form.

## The code

Melo Studios is written with the help of Claude, an AI by Anthropic, and the history of the project shows it. The code is open: anyone can read it, check it and improve it. The rules for contributors are in [CONTRIBUTING.md](../CONTRIBUTING.md#use-of-ai).
