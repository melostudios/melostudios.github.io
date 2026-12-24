declare module 'signalsmith-stretch' {
  interface StretchNode extends AudioNode {
    addBuffers(channels: Float32Array[]): Promise<number>
    schedule(change: { output: number; active: boolean; input: number; rate: number; semitones: number }): Promise<unknown>
  }
  const SignalsmithStretch: {
    (context: BaseAudioContext, options: AudioWorkletNodeOptions): Promise<StretchNode>
    moduleUrl?: string
  }
  export default SignalsmithStretch
}
