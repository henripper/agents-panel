import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface, Register } from 'claude-code'

import type { Act, Run } from '../types'
import { backfill, registerStamps } from './stamps'

const PANE = 'agents-panel'
const TITLE = 'Agents'
const KEEP = 60

const runs = atom({ plugin: 'agents-panel', key: 'runs' } as const, [] as Run[])
const now = atom({ plugin: 'agents-panel', key: 'now' } as const, 0)
const acts = atom({ plugin: 'agents-panel', key: 'acts' } as const, {} as Record<string, Act>)

const HUE: Record<string, string> = { Opus: '#a77bf3', Sonnet: '#4f9cf9', Haiku: '#3fbf7f', Fable: '#f0883e' }
const hue = (model: string) => HUE[model] ?? '#8b949e'
const STATE = { running: '#e3b341', done: '#3fbf7f', failed: '#f85149' } as const

export function modelName(model: string | undefined): string {
  const family = /(opus|sonnet|haiku|fable)/i.exec(model ?? '')?.[1]
  return family ? family[0]!.toUpperCase() + family.slice(1).toLowerCase() : model || '?'
}

export function topicOf(prompt: string): string {
  const line = prompt.split('\n').map(l => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) ?? ''
  return line.length > 100 ? `${line.slice(0, 99)}…` : line
}

export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

export function statusOf(status: AgentInfo['status']): Run['status'] {
  if (status === 'failed' || status === 'killed') return 'failed'
  if (status === 'completed' || status === 'idle') return 'done'
  return 'running'
}

// A Code element takes no control characters but tab and newline.
const clean = (line: string) => line.replace(/\t/g, '  ').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 160)
const linesOf = (text: unknown, sign = '') =>
  typeof text === 'string' && text ? text.replace(/\n+$/, '').split('\n').slice(0, 60).map(l => sign + clean(l)) : []
const short = (path: unknown) => (typeof path === 'string' ? path.split('/').slice(-2).join('/') : '')

/** One tool call as the card shows it: what it is, and any code in it. */
export function describe(input: Record<string, unknown>): { label: string; code: Omit<NonNullable<Act['code']>, 'at'> | null } {
  const tool = String(input.tool).replace(/^mcp__.*__/, '')
  const path = input.file_path ?? input.notebook_path ?? input.path
  const file = short(path)
  const about = file || [input.command, input.pattern, input.query, input.url, input.description].find(v => typeof v === 'string')
  const label = clean(`${tool} ${String(about ?? '').split('\n')[0]}`.trim())
  const code = (lines: string[], isDiff: boolean, name = file) => ({ label, code: lines.length ? { file: name, isDiff, lines } : null })
  if (input.tool === 'Edit') return code([...linesOf(input.old_string, '-'), ...linesOf(input.new_string, '+')], true)
  if (input.tool === 'Write') return code(linesOf(input.content, '+'), true)
  if (input.tool === 'NotebookEdit') return code(linesOf(input.new_source, '+'), true)
  if (input.tool === 'Bash') return code(linesOf(input.command), false, 'run.sh')
  const script = input.code ?? input.script ?? input.python
  return code(linesOf(script), false, typeof input.python === 'string' || tool.includes('python') ? 'run.py' : file)
}

/** The lines on show: the window walks down a long snippet, then rests on its end. */
export function windowOf(code: NonNullable<Act['code']>, rows: number, at: number): string {
  const last = Math.max(0, code.lines.length - rows)
  const from = Math.min(last, Math.max(0, Math.floor((at - code.at) / 1000) * 2))
  const shown = code.lines.slice(from, from + rows)
  if (!code.isDiff) return shown.join('\n')
  const removed = shown.filter(l => l.startsWith('-')).length
  const added = shown.length - removed
  return `@@ -${removed ? 1 : 0},${removed} +${added ? 1 : 0},${added} @@\n${shown.join('\n')}`
}

/** How one running agent is drawn, given its share of the pane's rows. */
export function layoutFor(share: number): { size: 'card' | 'open' | 'slim' | 'line'; rows: number } {
  if (share >= 9) return { size: 'card', rows: Math.min(14, share - 6) }
  if (share >= 5) return { size: 'open', rows: share - 3 }
  if (share >= 3) return { size: 'slim', rows: share - 2 }
  return { size: 'line', rows: 0 }
}

/** Tool calls of the last two minutes, in twenty slots. */
function slots(beats: number[], at: number): number[] {
  const out = new Array<number>(20).fill(0)
  for (const beat of beats) {
    const back = Math.floor((at - beat) / 6000)
    if (back >= 0 && back < 20) out[19 - back]! += 1
  }
  return out
}

function sparkSvg(values: number[], color: string): string {
  const bars = values.map((v, i) => {
    const h = v ? Math.min(14, 4 + v * 3) : 2
    const pulse = i === 19 ? '<animate attributeName="opacity" values="1;0.2;1" dur="1s" repeatCount="indefinite"/>' : ''
    return `<rect x="${i * 5}" y="${14 - h}" width="3.5" height="${h}" rx="1" fill="${color}" opacity="${v || i === 19 ? 1 : 0.3}">${pulse}</rect>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="14" viewBox="0 0 100 14">${bars.join('')}</svg>`
}

/** One block per agent: model colour while it runs, green or red once it ends. */
function fleetSvg(list: Run[]): string {
  const step = 300 / Math.max(10, list.length)
  const blocks = list.map((r, i) => {
    const live = r.status === 'running'
    const pulse = live ? '<animate attributeName="opacity" values="1;0.35;1" dur="1.4s" repeatCount="indefinite"/>' : ''
    return `<rect x="${i * step}" y="0" width="${Math.max(2, step - 3)}" height="8" rx="3" fill="${live ? hue(r.model) : STATE[r.status]}" ${live ? '' : 'opacity="0.45"'}>${pulse}</rect>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="8" viewBox="0 0 300 8">${blocks.join('')}</svg>`
}

/** Writes the list and keeps the status line in step with it. */
async function change($: EngineInterface, fn: (list: Run[]) => Run[]): Promise<void> {
  await update($, runs, list => fn(list).slice(-KEEP))
  await update($, now, () => Date.now())
  const running = (await read($, runs)).filter(r => r.status === 'running').length
  $.ui.status(running > 0 ? `${running} agent${running === 1 ? '' : 's'} running` : undefined)
}

/** Catches what no event told: agents already going, stopped ones, missed ends. */
async function reconcile($: EngineInterface): Promise<void> {
  const agents = await $.agent.list()
  const byId = new Map(agents.map(a => [a.id, a]))
  const list = await read($, runs)
  const stale = list.some(r => {
    const a = byId.get(r.id)
    return a !== undefined && statusOf(a.status) !== r.status
  })
  const unseen = agents.filter(a => statusOf(a.status) === 'running' && !list.some(r => r.id === a.id))
  if (!stale && unseen.length === 0) return

  await change($, all => [
    ...all.map(r => {
      const a = byId.get(r.id)
      if (!a || statusOf(a.status) === r.status) return r
      const status = statusOf(a.status)
      return { ...r, status, endedAt: status === 'running' ? 0 : Date.now() }
    }),
    ...unseen
      .filter(a => !all.some(r => r.id === a.id))
      .map(a => ({ id: a.id, title: a.description, topic: a.type, model: '?', status: 'running' as const, startedAt: 0, endedAt: 0 })),
  ])
}

export const register: Register = (on, options) => {
  registerStamps(on, options)
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    void backfill($).catch(() => {})
    await $.command.register({ name: 'agent-panel', description: 'Show the sub-agents panel' })
    let ticks = 0
    $.clock.every(1000, () => {
      void (async () => {
        ticks += 1
        if (ticks % 3 === 0) await reconcile($)
        if ((await read($, runs)).some(r => r.status === 'running')) await update($, now, () => Date.now())
      })().catch(() => {})
    })
    return result
  })

  on('command.run', { command: 'agent-panel' }, async $ => {
    await reconcile($).catch(() => {})
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Agents panel opened.' }
  })

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    if (started.deny !== undefined) return started
    // The panel must never cost the agent its start.
    try {
      const id = started.agentId ?? e.tool_use_id
      const isFirst = (await read($, runs)).length === 0
      await change($, list => {
        const old = list.find(r => r.id === id)
        const run: Run = {
          id,
          // A resume keeps the row's title and topic.
          title: (e.resume && old?.title) || e.description || e.subagentType,
          topic: (e.resume && old?.topic) || topicOf(e.prompt),
          model: modelName(started.model),
          status: 'running',
          startedAt: Date.now(),
          endedAt: 0,
        }
        return [...list.filter(r => r.id !== id), run]
      })
      // Opens itself once a session; after a close, /agent-panel brings it back.
      if (isFirst) void $.ui.open({ id: PANE, title: TITLE })
    } catch {}
    return started
  })

  // A sub-agent's tool call is noted on its card; the call itself passes untouched.
  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    if (id !== undefined) {
      try {
        const seen = describe(e as unknown as Record<string, unknown>)
        const at = Date.now()
        await update($, acts, all => {
          const old = all[id]
          const act: Act = {
            label: seen.label,
            at,
            beats: [...(old?.beats ?? []), at].slice(-60),
            // Reading or searching leaves the last code on show.
            code: seen.code ? { ...seen.code, at } : (old?.code ?? null),
          }
          return Object.fromEntries([...Object.entries(all).filter(([k]) => k !== id), [id, act]].slice(-KEEP))
        })
      } catch {}
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const id = e.agentId
    if (id !== undefined && (await read($, runs)).some(r => r.id === id)) {
      const status = e.reason === 'answer' ? 'done' : 'failed'
      await change($, list => list.map(r => (r.id === id ? { ...r, status, endedAt: Date.now() } : r)))
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Code } = ui
    const list = await read($, runs)
    const doing = await read($, acts)
    const at = (await read($, now)) || Date.now()
    const running = list.filter(r => r.status === 'running')
    const finished = list.filter(r => r.status !== 'running').sort((a, b) => b.endedAt - a.endedAt)
    const failed = finished.filter(r => r.status === 'failed').length
    const counts = new Map<string, number>()
    for (const r of list) counts.set(r.model, (counts.get(r.model) ?? 0) + 1)

    const room = e.props.scroll.bodyRows || 30
    const header = 4
    const doneRows = Math.min(finished.length, running.length ? Math.max(1, Math.min(4, Math.floor(room / 8))) : Math.max(1, room - header - 2))
    const share = Math.floor((room - header - doneRows - 1) / Math.max(1, running.length))
    const { size, rows } = layoutFor(share)

    const time = (r: Run) => (r.startedAt ? clockText((r.endedAt || at) - r.startedAt) : '')
    const badge = (r: Run) => (
      <Text size="caption" weight="bold" color="#ffffff" backgroundColor={hue(r.model)}>{` ${r.model} `}</Text>
    )
    const spark = (r: Run) => {
      const values = slots(doing[r.id]?.beats ?? [], at)
      if (e.surface === 'terminal') {
        return <Text color={hue(r.model)}>{values.slice(-12).map(v => '▁▂▄▆█'[Math.min(4, v)]).join('')}</Text>
      }
      const { Svg } = $.ui.resolve(e)
      return <Svg source={sparkSvg(values, hue(r.model))} alt="Tool calls in the last two minutes" width={100} height={14} />
    }

    const card = (r: Run) => {
      const act = doing[r.id]
      const title = (
        <Box flexDirection="row" columnGap={1} alignItems="center">
          <Text color={STATE.running}>{at % 2000 < 1000 ? '●' : '◉'}</Text>
          {badge(r)}
          <Box flexGrow={1} flexShrink={1}>
            <Text weight="semibold" wrap="truncate-end">{r.title}</Text>
          </Box>
          <Text size="caption" dimColor tabular>{time(r)}</Text>
        </Box>
      )
      if (size === 'line') return <Box key={r.id} flexDirection="column">{title}</Box>

      const code = act?.code && rows > 0 ? act.code : null
      const body = (
        <Box flexDirection="column">
          {title}
          {size === 'card' && r.topic ? <Text size="caption" dimColor wrap="truncate-end">{r.topic}</Text> : null}
          {size !== 'slim' && (
            <Box flexDirection="row" columnGap={1} alignItems="center">
              {spark(r)}
              <Text size="caption" mono color={hue(r.model)} wrap="truncate-end">{act ? act.label : 'thinking…'}</Text>
            </Box>
          )}
          {code ? (
            <Code
              source={windowOf(code, rows, at)}
              path={code.file || undefined}
              format={code.isDiff ? 'diff' : 'source'}
              wrap="truncate-end"
            />
          ) : size === 'slim' ? (
            <Text size="caption" mono dimColor wrap="truncate-end">{act ? act.label : 'thinking…'}</Text>
          ) : null}
        </Box>
      )
      if (size !== 'card') return <Box key={r.id} flexDirection="column">{body}</Box>
      return (
        <Box key={r.id} flexDirection="column" borderStyle="round" borderColor={hue(r.model)} paddingX={1}>
          {body}
        </Box>
      )
    }

    const fleet = () => {
      if (e.surface === 'terminal') {
        return <Text>{list.map(r => <Text color={r.status === 'running' ? hue(r.model) : STATE[r.status]}>■</Text>)}</Text>
      }
      const { Svg } = $.ui.resolve(e)
      return <Svg source={fleetSvg(list)} alt={`${running.length} running, ${finished.length} finished`} width={300} height={8} />
    }

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Box flexDirection="row" columnGap={2} alignItems="center" flexWrap="wrap">
            <Text size="title" weight="bold" color={running.length ? STATE.running : undefined}>{`${running.length} running`}</Text>
            <Text dimColor>{`${finished.length} finished${failed ? ` · ${failed} failed` : ''}`}</Text>
          </Box>
          {list.length > 0 && fleet()}
          <Box flexDirection="row" columnGap={2} flexWrap="wrap">
            {[...counts].map(([model, n]) => (
              <Text size="caption" color={hue(model)}>{`■ ${model} ${n}`}</Text>
            ))}
          </Box>
        </Box>
        {list.length === 0 && <Text dimColor>No sub-agents yet.</Text>}
        {running.length > 0 && <Box flexDirection="column" gap={size === 'line' ? 0 : 1}>{running.map(card)}</Box>}
        {finished.length > 0 && (
          <Box flexDirection="column">
            {finished.slice(0, doneRows).map(r => (
              <Box key={r.id} flexDirection="row" columnGap={1}>
                <Text color={STATE[r.status]}>{r.status === 'done' ? '✓' : '✗'}</Text>
                <Text color={hue(r.model)}>{r.model}</Text>
                <Box flexGrow={1} flexShrink={1}>
                  <Text dimColor wrap="truncate-end">{r.title}</Text>
                </Box>
                <Text size="caption" dimColor tabular>{time(r)}</Text>
              </Box>
            ))}
            {finished.length > doneRows && <Text size="caption" dimColor>{`+${finished.length - doneRows} earlier`}</Text>}
          </Box>
        )}
      </Box>
    )
  })
}
