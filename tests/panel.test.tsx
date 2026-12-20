import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'agents-panel',
  component: 'Pane',
  requestId: 'agents-panel',
  props: { title: 'Agents', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

test('a spawned agent shows as running, then done', async ($, on) => {
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'a1' }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))

  await $.agent.spawn({ prompt: '# Count the files\nmore', description: 'Count files' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^1 running$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^ Haiku $/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Count the files$/ })).toBeDefined()

  await $.turn.complete({ agentId: 'a1', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false, turnId: 't' })
  expect(await ui.find({ type: 'Text', text: /^1 finished/ })).toBeDefined()
  await ui.unmount()
})

test('cards show code, and shrink as agents pile up', async ($, on) => {
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: `a${n++}` }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('tool.call', () => ({ result: {} }))
  const spawn = () => $.agent.spawn({ prompt: 'Build', description: 'Build kit' } as never)

  await spawn()
  await $.tool.call({ tool: 'Edit', file_path: '/g/Kit.cpp', old_string: 'int a;', new_string: 'int b;\n\u0007int c;', agentId: 'a0' } as never)
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const code = await ui.find({ type: 'Code' })
    expect(code?.props.source).toBe('@@ -1,1 +1,2 @@\n-int a;\n+int b;\n+int c;')
    await ui.unmount()
  }

  for (let i = 0; i < 14; i++) await spawn()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Code' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^15 running$/ })).toBeDefined()
  await ui.unmount()
})
