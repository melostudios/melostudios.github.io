import { clipEnd, type Asset, type Project, type Track } from './model'

/**
 * The tools of the studio that rely on a neural network, so that the artist, the summary of the
 * project and the exported files all say the same thing. A new tool of this kind must be added
 * here, with a way to recognise the sounds it made. Texts are plain ASCII: some tags hold nothing else.
 */
const AI_TOOLS = {
  separation: {
    made: (a: Asset) => a.stem !== undefined,
    model: 'Spleeter 2stems, by Deezer',
    said: 'A neural network (Spleeter 2stems, by Deezer) separated the voice and the instruments of an existing recording. It generated no music and no voice.',
  },
} as const
export type AiTool = keyof typeof AI_TOOLS

const toolsOf = (assets: (Asset | undefined)[]) =>
  (Object.keys(AI_TOOLS) as AiTool[]).filter((tool) => assets.some((a) => a && AI_TOOLS[tool].made(a)))

/** The AI tools behind what `heard` lets through, between two times. */
export function aiIn(p: Project, heard: (track: Track) => boolean = () => true, { start, end } = { start: 0, end: Infinity }): AiTool[] {
  const clips = p.tracks.filter(heard).flatMap((t) => t.clips).filter((c) => c.start < end && clipEnd(c) > start)
  return toolsOf(clips.map((c) => p.assets[c.assetId]))
}

export const aiModel = (tool: AiTool) => AI_TOOLS[tool].model

/** What an exported file says about itself. Undefined when there is nothing to say. */
export const aiStatement = (tools: AiTool[]) =>
  tools.length ? `AI use in Melo Studios: ${tools.map((tool) => AI_TOOLS[tool].said).join(' ')}` : undefined
