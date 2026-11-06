import { expect, test } from 'claude-code/testing'

import { DIR, ROOT, STORIES, gembaCommand, world } from './world'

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

test('the pane shows the stage, the gate and the stories, and approves the gate, on every surface', { options: { githubSync: false } }, async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  w.files.set(`${DIR}/stories.json`, JSON.stringify(STORIES))
  await $.command.run(gembaCommand('start demo'))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /⏸ definition/ }))?.text).toContain('[define ⏸ definition]')
    expect(await ui.find({ type: 'Text', text: /DEMO-02/ })).toBeDefined()
    expect(await ui.find({ key: 'approve' })).toBeDefined()
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'approve' })
  expect((await ui.find({ type: 'Text', text: /\[architect\]/ }))?.text).toContain('[architect]')
  expect(await ui.find({ key: 'next' })).toBeDefined()
  await ui.unmount()
})

test('the pane says how to start when no feature is bound', async ($, on) => {
  world(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect((await ui.find({ type: 'Text' }))?.text).toContain('/gemba start')
  await ui.unmount()
})
