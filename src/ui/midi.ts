type Listener = (pitch: number, strength: number) => void

export const midiSupported = 'requestMIDIAccess' in navigator

const listeners = new Set<Listener>()
let access: MIDIAccess | null = null
/** Keys released while the pedal is down: they sound until it comes up. */
const waiting = new Set<number>()
let pedal = false

const tell = (pitch: number, strength: number) => listeners.forEach((l) => l(pitch, strength))

function onMessage({ data }: MIDIMessageEvent) {
  if (!data || data.length < 3) return
  const [status, first, second] = data
  const kind = status & 0xf0
  if (kind === 0x90 && second > 0) {
    waiting.delete(first)
    tell(first, second / 127)
  } else if (kind === 0x80 || kind === 0x90) {
    if (pedal) waiting.add(first)
    else tell(first, 0)
  } else if (kind === 0xb0 && first === 64) {
    pedal = second >= 64
    if (!pedal) {
      waiting.forEach((pitch) => tell(pitch, 0))
      waiting.clear()
    }
  }
}

/** Whether the person already said yes. */
export async function midiAllowed(): Promise<boolean> {
  if (!midiSupported) return false
  try {
    return (await navigator.permissions.query({ name: 'midi' as PermissionName })).state === 'granted'
  } catch {
    return false
  }
}

/** Listens to every MIDI keyboard, including those plugged in later. Returns their names. */
export async function openMidi(): Promise<string> {
  if (!access) {
    access = await navigator.requestMIDIAccess().catch(() => {
      throw new Error('Access to MIDI keyboards was denied. Allow it in your browser settings.')
    })
    access.onstatechange = connectAll
  }
  connectAll()
  return [...access.inputs.values()].map((i) => i.name).filter(Boolean).join(', ')
}

function connectAll() {
  access?.inputs.forEach((input) => (input.onmidimessage = onMessage))
}

/** Hears every key: strength 0 is a release. Returns how to stop listening. */
export function listenToMidi(listener: Listener): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
