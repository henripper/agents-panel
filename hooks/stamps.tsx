// Times on chat messages, and a mark on replies that arrived since your last message.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { noteWords } from './acts'

const lastAsk = atom({ plugin: 'agents-panel', key: 'lastAsk' } as const, 0)
const stamp = { plugin: 'agents-panel', key: 'stamp' } as const
// Where a message's text came in: you, another sender, or the model.
const DOORS = new Set(['prompt', 'response', 'delivery'])
const PERSON = new Set(['composer', 'bridge', 'sdk', 'unclassified'])
const BACKFILL = 400

/** A second name for a row, from its words, for a row drawn under another id. */
export function textKey(text: string): string {
  const words = text.trim()
  let hash = 0
  for (let i = 0; i < words.length; i++) hash = (hash * 31 + words.charCodeAt(i)) | 0
  return `t${words.length}_${(hash >>> 0).toString(36)}`
}

export function stampText(at: number, now: number): string {
  const d = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`
  const today = new Date(now)
  if (d.toDateString() === today.toDateString()) return time
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]
  return `${d.getDate()} ${month} ${time}`
}

type Found = { keys: string[]; at: number; isAsk: boolean }

/** The messages in a transcript file's lines, each with when it was written. */
export function parseTranscript(lines: string): Found[] {
  const out: Found[] = []
  for (const line of lines.split('\n')) {
    try {
      const row = JSON.parse(line)
      if ((row.type !== 'user' && row.type !== 'assistant') || row.isSidechain || row.isMeta) continue
      const at = Date.parse(row.timestamp)
      const content = row.message?.content
      const texts: string[] =
        typeof content === 'string'
          ? [content]
          : (content ?? []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text)
      if (!at || !row.uuid || texts.length === 0) continue
      // The file calls what a person typed `human`.
      const isAsk = row.type === 'user' && row.origin?.kind === 'human'
      out.push({ keys: [row.uuid, ...texts.map(textKey)], at, isAsk })
    } catch {}
  }
  return out.slice(-BACKFILL)
}

async function put($: EngineInterface, id: string, at: number): Promise<void> {
  await $.state.set({ ...stamp, id }, at)
}

async function timeOf($: EngineInterface, id: string, text: string): Promise<number | undefined> {
  return (await $.state.get({ ...stamp, id })).value ?? (await $.state.get({ ...stamp, id: textKey(text) })).value
}

/** Messages from before the mod loaded get their times from the session's own file. */
export async function backfill($: EngineInterface): Promise<void> {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath) return
  const { stdout } = await $.process.run(['tail', '-c', '3000000', transcriptPath])
  let asked = 0
  for (const found of parseTranscript(stdout)) {
    for (const key of found.keys) await put($, key, found.at)
    if (found.isAsk) asked = found.at
  }
  await update($, lastAsk, was => Math.max(was, asked))
}

export const registerStamps: Register = on => {
  on('session.append', async ($, e, next) => {
    const kept = await next(e)
    try {
      if (e.agentId !== undefined && e.door === 'response') await noteWords($, e.agentId, e.message.content)
      if (e.agentId === undefined && DOORS.has(e.door) && !e.message.isMeta) {
        const at = Date.now()
        await put($, e.uuid, at)
        for (const block of e.message.content) {
          if (block.type === 'text' && typeof block.text === 'string') await put($, textKey(block.text), at)
        }
        if (e.door === 'prompt' && PERSON.has(e.origin.kind)) await update($, lastAsk, () => at)
      }
    } catch {}
    return kept
  })

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const row = await next(e)
    const at = await timeOf($, e.requestId, e.props.text)
    if (!at) return row
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="flex-end">
          <Text size="caption" dimColor tabular>{stampText(at, Date.now())}</Text>
        </Box>
        {row}
      </Box>
    )
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const row = await next(e)
    const at = await timeOf($, e.requestId, e.props.text)
    if (!at) return row
    const { Box, Text } = $.ui.resolve(e)
    const isNew = at > (await read($, lastAsk))
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={1}>
          <Text size="caption" dimColor tabular>{stampText(at, Date.now())}</Text>
          {isNew ? <Text size="caption" weight="bold" color="#4f9cf9">● new</Text> : null}
        </Box>
        {row}
      </Box>
    )
  })
}
