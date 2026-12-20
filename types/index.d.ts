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
  code: { file: string; isDiff: boolean; lines: string[]; at: number } | null
}

declare module 'claude-code' {
  interface PluginState {
    'agents-panel': { runs: Run[]; now: number; acts: Record<string, Act>; lastAsk: number; stamp: StateFamily<number> }
  }
}
