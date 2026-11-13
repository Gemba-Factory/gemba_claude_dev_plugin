import { expect, test } from 'claude-code/testing'

import { DIR, ROOT, STORIES, failFirstStory, gembaCommand, world } from './world'

const PANE = {
  plugin: 'gemba-orchestrator',
  component: 'Pane',
  requestId: 'gemba',
  props: {
    title: 'Gemba',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

test('the pane shows the stage and the stories in the order they run, and starts the flow, on every surface', { options: { githubSync: false, finalReview: false } }, async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  w.files.set(`${DIR}/stories.json`, JSON.stringify(STORIES))
  await $.command.run(gembaCommand('start demo'))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /✓ define/ }))?.text).toContain('✓ define')
    expect((await ui.find({ type: 'Text', text: /Ready: architect/ }))?.text).toContain('▶ Ready: architect')
    expect((await ui.find({ type: 'Text', text: /DEMO-02/ }))?.text).toContain('2. DEMO-02 See coupon history')
    expect((await ui.find({ type: 'Text', text: /\/2 done/ }))?.text).toContain('0/2 done')
    expect(await ui.find({ key: 'approve' })).toBeUndefined()
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'next' })
  expect((await ui.find({ type: 'Text', text: /architect is running/ }))?.text).toContain('● architect is running')
  expect(w.spawns[0]?.subagentType).toBe('gemba-core:architect')
  await ui.unmount()
})

test('the pane asks for a decision only on a story that failed its checks', { options: { githubSync: false, finalReview: false } }, async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  w.files.set(`${DIR}/stories.json`, JSON.stringify(STORIES))
  await $.command.run(gembaCommand('start demo'))
  await $.command.run(gembaCommand('next'))
  await failFirstStory($, w)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /approval is needed/ }))?.text).toContain('story')
  expect(await ui.find({ key: 'approve' })).toBeDefined()
  await ui.unmount()
})

test('the pane says how to start when no feature is bound', async ($, on) => {
  world(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect((await ui.find({ type: 'Text' }))?.text).toContain('/gemba start')
  await ui.unmount()
})
