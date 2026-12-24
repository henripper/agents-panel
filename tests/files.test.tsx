import { expect, mock, test } from 'claude-code/testing'

import { pathsIn, picturesIn, pngSize } from '../hooks/files'
import { freshItems, splitRows } from '../hooks/register'

const PANE = {
  plugin: 'agents-panel',
  component: 'Pane',
  requestId: 'agents-panel',
  props: { title: 'Agents', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

test('paths are found in commands and output, spaces and variables included', () => {
  const found = pathsIn('D="/c/My Games"; cd "$D/x"; shoot -o out/a.png; ls *.png', 'saved C:\\a b\\c.jpg\nhttps://x.y/z.png', 'C:\\work', true)
  expect(found).toContain('C:/My Games/x/out/a.png')
  expect(found.some(p => /\*|x\.y/.test(p))).toBe(false)
  expect(pathsIn('go', 'C:\\a b\\c.jpg', '/', true)).toContain('C:\\a b\\c.jpg')
})

test('old output fades, then goes; the newest stays', () => {
  const item = (id: string, at: number) => ({ id, agentId: 'a', path: id, isImage: false, how: 'wrote' as const, at })
  const list = [item('gone', 1), item('old', 900_000), item('new', 999_000)]
  expect(freshItems(list, 1_000_000, 3).map(f => [f.item.id, f.isFaded])).toEqual([['new', false], ['old', true]])
  expect(freshItems([item('only', 1)], 1_000_000, 3)).toHaveLength(1)
  for (const rows of [3, 5, 8, 14]) {
    const s = splitRows(rows, 3, true, 5)
    expect(s.files + s.picture + s.trail + s.code <= rows).toBe(true)
  }
})

test('pictures are read out of tool results', () => {
  expect(picturesIn({ content: [{ type: 'text', text: 'x' }, { type: 'image', data: PNG, mimeType: 'image/png' }] })).toHaveLength(1)
  expect(picturesIn([{ type: 'image', source: { data: PNG, media_type: 'image/jpeg' } }])[0]?.type).toBe('image/jpeg')
  expect(pngSize(PNG)).toEqual({ width: 1, height: 1 })
})

test('a written file and a looked-at picture show on the card and open on a press', async ($, on) => {
  const ran: string[][] = []
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('tool.call', () => ({ result: {} }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' } }) as never)
  on('fs.exists', () => ({ value: true }))
  on('process.run', (_, e) => {
    ran.push([...e.argv])
    return { value: { exitCode: 0, stdout: PNG, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.agent.spawn({ prompt: 'Build', description: 'Build kit' } as never)
  await $.tool.call({ tool: 'Write', file_path: 'C:\\work\\run.ps1', content: 'x', agentId: 'a1' } as never)
  await $.tool.call({ tool: 'Read', file_path: 'C:\\work\\shot.jpg', agentId: 'a1' } as never)

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const files = (await ui.findAll({ type: 'Button' })).filter(b => String(b.props.key).startsWith('file-'))
    expect(files.map(b => b.props.label)).toEqual(['shot.jpg', 'run.ps1'])
    for (const b of files) await ui.press({ key: String(b.props.key) })
    await ui.unmount()
  }
  // The picture opens; the script is only shown in its folder.
  expect(ran).toContainEqual(['explorer.exe', 'C:\\work\\shot.jpg'])
  expect(ran).toContainEqual(['explorer.exe', '/select,', 'C:\\work\\run.ps1'])
})

test('a picture gets a thumbnail on the next tick, and keeps its shape', async ($, on) => {
  const clock = mock.clock(on)
  on('session.start', () => ({ cwd: 'C:\\work' }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('agent.list', () => ({ value: [] }))
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('tool.call', () => ({ result: {} }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' } }) as never)
  on('process.run', () => ({ value: { exitCode: 0, stdout: `${PNG}\r\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.session.start({ source: 'startup', cwd: 'C:\\work' } as never)
  await $.agent.spawn({ prompt: 'Look', description: 'Look' } as never)
  await $.tool.call({ tool: 'Read', file_path: 'C:\\work\\shot.jpg', agentId: 'a1' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Image' })).toBeUndefined()
  await clock.advance(2000)
  const image = await ui.find({ type: 'Image' })
  expect(image?.props.source).toEqual({ png: PNG })
  expect(image?.props.columns).toBe(Number(image?.props.rows) * 2)
  await ui.unmount()
})
