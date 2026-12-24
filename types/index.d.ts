export type Run = {
  id: string
  title: string
  topic: string
  model: string
  status: 'running' | 'done' | 'failed'
  // 0 when the agent was already going before the panel first saw it.
  startedAt: number
  endedAt: number
}

// What an agent is doing now, and the last code it wrote or ran.
export type Act = {
  label: string
  at: number
  // When each recent tool call happened, for the activity bars.
  beats: number[]
  // The last few tool calls, oldest first; `endedAt` is 0 while one runs.
  trail: Step[]
  // How many tool calls in all, and the agent's last words.
  calls: number
  says: string
  code: { file: string; isDiff: boolean; lines: string[]; at: number } | null
}

export type Step = { id: string; label: string; at: number; endedAt: number; isFailed: boolean }

// A file an agent wrote, or a picture it took or looked at.
export type Item = {
  id: string
  agentId: string
  path: string
  isImage: boolean
  how: 'wrote' | 'edited' | 'made' | 'viewed' | 'captured'
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    'agents-panel': { runs: Run[]; now: number; acts: Record<string, Act>; items: Item[]; lastAsk: number; stamp: StateFamily<number> }
  }
}
