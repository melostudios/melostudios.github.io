/**
 * Changes the key and the speed of a sound, one without the other, with Signalsmith Stretch (MIT,
 * by Geraint Luff). It runs in an offline audio context: faster than the sound, on the device.
 */
import SignalsmithStretch from 'signalsmith-stretch'
import moduleUrl from 'signalsmith-stretch?url'

export const MAX_SEMITONES = 12
export const MIN_SPEED = 0.5
export const MAX_SPEED = 1.5

export async function stretched(sound: AudioBuffer, semitones: number, speed: number): Promise<AudioBuffer> {
  const { sampleRate, numberOfChannels } = sound
  const length = Math.round(sound.length / speed)
  const channels = Math.min(2, numberOfChannels)
  SignalsmithStretch.moduleUrl = moduleUrl
  const ctx = new OfflineAudioContext(channels, length, sampleRate)
  const node = await SignalsmithStretch(ctx, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [channels] })
  await node.addBuffers(Array.from({ length: channels }, (_, c) => sound.getChannelData(c).slice()))
  // The delay of the effect is compensated by the library: the sound starts where it did.
  await node.schedule({ output: 0, active: true, input: 0, rate: speed, semitones })
  node.connect(ctx.destination)
  return ctx.startRendering()
}
