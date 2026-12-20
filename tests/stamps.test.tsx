import { expect, test } from 'claude-code/testing'

import { parseTranscript, stampText, textKey } from '../hooks/stamps'

test('transcript lines give each message its time, side chains left out', () => {
  const line = (more: object) => JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: '2026-12-20T10:00:00Z', message: { content: [{ type: 'text', text: 'hi' }] }, ...more })
  const found = parseTranscript(['cut off{', line({}), line({ isSidechain: true })].join('\n'))
  expect(found.length).toBe(1)
  expect(found[0]?.keys).toEqual(['u1', textKey(' hi ')])
})

test('a reply shows its time, marked new after your last message', async ($, on) => {
  const at = Date.now()
  on('state.get', (_, e) => ({ value: { value: e.key === 'lastAsk' ? at - 1000 : at, version: 1 } }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const ui = await $.ui.mount({ plugin: 'agents-panel', component: 'AssistantMessage', requestId: 'u1', surface: 'desktop', props: { text: 'hi', isFirstOfReply: true } })
  expect(await ui.find({ type: 'Text', text: /new/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: stampText(at, at) })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /engine/ })).toBeDefined()
  await ui.unmount()
})
