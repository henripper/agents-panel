// What each agent is doing: kept apart so both hook files can write it.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Act } from '../types'

const KEEP = 60
const acts = atom({ plugin: 'agents-panel', key: 'acts' } as const, {} as Record<string, Act>)

export function topicOf(prompt: string): string {
  const line = prompt.split('\n').map(l => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) ?? ''
  return line.length > 100 ? `${line.slice(0, 99)}…` : line
}

const NO_ACT: Act = { label: '', at: 0, beats: [], trail: [], calls: 0, says: '', code: null }

/** Rewrites one agent's activity, and moves it to the end so the oldest drop off. */
export async function changeAct($: EngineInterface, id: string, fn: (old: Act) => Act): Promise<void> {
  await update($, acts, all =>
    Object.fromEntries([...Object.entries(all).filter(([k]) => k !== id), [id, fn(all[id] ?? NO_ACT)]].slice(-KEEP)),
  )
}

export async function readActs($: EngineInterface): Promise<Record<string, Act>> {
  return read($, acts)
}

/** An agent's own words between tool calls say what it is after. */
export async function noteWords($: EngineInterface, id: string, content: readonly { type: string; text?: unknown }[]): Promise<void> {
  const words = content.flatMap(b => (b.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n')
  const says = topicOf(words)
  if (says) await changeAct($, id, old => ({ ...old, says }))
}
