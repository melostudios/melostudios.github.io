/** Waveform overview: one [min, max] pair for every `SAMPLES_PER_PEAK` samples. */
export const SAMPLES_PER_PEAK = 256

export interface Peaks {
  /** Pairs per second. */
  rate: number
  data: Float32Array
}

export function appendPeaks(out: number[], samples: Float32Array) {
  for (let at = 0; at < samples.length; at += SAMPLES_PER_PEAK) {
    let min = 0
    let max = 0
    const end = Math.min(samples.length, at + SAMPLES_PER_PEAK)
    for (let i = at; i < end; i++) {
      if (samples[i] < min) min = samples[i]
      else if (samples[i] > max) max = samples[i]
    }
    out.push(min, max)
  }
}

export function computePeaks(buffer: AudioBuffer): Peaks {
  const data = new Float32Array(2 * Math.ceil(buffer.length / SAMPLES_PER_PEAK))
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) {
    const samples = buffer.getChannelData(c)
    for (let at = 0, i = 0; at < samples.length; at += SAMPLES_PER_PEAK, i += 2) {
      let min = data[i]
      let max = data[i + 1]
      const end = Math.min(samples.length, at + SAMPLES_PER_PEAK)
      for (let j = at; j < end; j++) {
        const v = samples[j]
        if (v < min) min = v
        else if (v > max) max = v
      }
      data[i] = min
      data[i + 1] = max
    }
  }
  return { rate: buffer.sampleRate / SAMPLES_PER_PEAK, data }
}
