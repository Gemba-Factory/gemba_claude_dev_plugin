// A story's checks cover the story, and a retry reruns no more than what it changed. Found on a
// feature of eleven stories: the whole suite ran twice per story, and a retry whose implementers
// changed no file went through review and the whole suite again.

import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { FeatureState, Story } from '../types'
import { MAX_RETRIES, newFeature, transition } from '../hooks/lib/machine'
import type { MachineEvent } from '../hooks/lib/machine'
import { statusEntries } from '../hooks/lib/tree'
import { DIR, ROOT, STORIES, answer, answerLast, gembaCommand, tokenOf, verdict, world } from './world'
import type { World } from './world'

const NOW = '2026-11-06T09:00:00.000Z'
const OPTIONS = { now: NOW, finalReview: false }
const LOCAL = { options: { githubSync: false, finalReview: false } }

function story(id: string): Story {
  return { id, title: id, priority: 'Must', dependsOn: [], layers: ['backend'], acceptance: ['AC1'], status: 'todo', holder: null }
}

function run(state: FeatureState, events: MachineEvent[]): FeatureState {
  return events.reduce((s, e) => {
    const t = transition(s, e, OPTIONS)
    if (t.error !== undefined) throw new Error(`${e.type}: ${t.error}`)

    return t.state
  }, state)
}

const started: MachineEvent = { type: 'started', agentId: 'a1' }
const ok = (tree?: string): MachineEvent => ({ type: 'stageDone', result: { ok: true, summary: 'ok' }, ...(tree === undefined ? {} : { tree }) })
const fail = (tree: string | null): MachineEvent => ({ type: 'stageDone', result: { ok: false, summary: 'AC4 has no test' }, tree })

/** DEMO-01 implemented and reviewed, its test running; DEMO-02 waits behind it. */
function testing(): FeatureState {
  const planned = run(newFeature('demo', '/r', '/r/d', NOW), [
    { type: 'defined', prefix: 'DEMO', title: 'Demo', stories: [story('DEMO-01'), story('DEMO-02')] },
    started,
    ok(),
  ])

  return run(planned, [started, ok(), started, ok(), started])
}

describe('state machine', () => {
  test('a retry that changed no file is not reviewed or tested again: the failed check looks at its findings', () => {
    const back = run(testing(), [fail('tree-1')])
    expect(back.stage).toBe('implement')
    expect(back.failedCheck).toEqual({ stage: 'test', tree: 'tree-1', unchanged: false })

    const again = transition(run(back, [started]), ok('tree-1'), OPTIONS)
    expect(again.state.stage).toBe('test')
    expect(again.state.failedCheck?.unchanged).toBe(true)
    expect(again.state.failedReport).toBe('/r/d/tests/DEMO-01-1.md')
    expect(again.autoContinue).toBe(true)

    const withdrawn = run(again.state, [started, ok()])
    expect(withdrawn.stories[0]?.status).toBe('done')
    expect(withdrawn.currentStory).toBe('DEMO-02')
    expect(withdrawn.failedCheck).toBe(null)
  })

  test('a finding that stands after the implementers changed nothing opens the gate without another loop', () => {
    const again = run(testing(), [fail('tree-1'), started, ok('tree-1'), started])
    expect(again.attempts).toBeLessThan(MAX_RETRIES)

    const stands = transition(again, fail('tree-1'), OPTIONS)
    expect(stands.state.gate).toBe('story')
    expect(stands.state.gateReason).toBe('failed')
    expect(stands.autoContinue).toBe(false)
  })

  test('a failed review the implementers answer without a change goes back to the review, then on to the test', () => {
    const reviewing = run(testing(), [fail('tree-1'), started, ok('tree-2'), started])
    expect(reviewing.stage).toBe('review')
    const back = run(reviewing, [fail('tree-2'), started, ok('tree-2')])
    expect(back.stage).toBe('review')
    expect(back.failedCheck).toEqual({ stage: 'review', tree: 'tree-2', unchanged: true })

    const tested = run(back, [started, ok()])
    expect(tested.stage).toBe('test')
    expect(tested.failedCheck).toBe(null)
  })

  test('a retry that changed files is reviewed, and its test keeps the report it is measured against', () => {
    const reviewing = run(testing(), [fail('tree-1'), started, ok('tree-2')])
    expect(reviewing.stage).toBe('review')

    const retest = run(reviewing, [started, ok()])
    expect(retest.stage).toBe('test')
    expect(retest.failedCheck?.stage).toBe('test')
    expect(retest.failedReport).toBe('/r/d/tests/DEMO-01-1.md')
    expect(run(retest, [started, ok()]).failedReport).toBe(null)
  })

  test('without a fingerprint of the tree, a retry is taken as having changed it', () => {
    expect(run(testing(), [fail(null), started, ok()]).stage).toBe('review')
    expect(run(testing(), [fail('tree-1'), started, ok()]).stage).toBe('review')
  })
})

describe('the tree', () => {
  test('a rename is one entry, and a deleted file is listed but has no content to hash', () => {
    const entries = statusEntries(' M src/a.cs\0R  src/new.cs\0src/old.cs\0 D src/gone.cs\0?? src/b c.cs\0')

    expect(entries.map(e => e.path)).toEqual(['src/a.cs', 'src/new.cs', 'src/gone.cs', 'src/b c.cs'])
    expect(entries.filter(e => e.isDeleted).map(e => e.path)).toEqual(['src/gone.cs'])
    expect(statusEntries('')).toEqual([])
  })
})

async function gemba($: Engine, args: string): Promise<string> {
  return (await $.command.run(gembaCommand(args))).text ?? ''
}

/** Defined, planned, DEMO-01 implemented on both layers and reviewed: its test (agent-5) is running. */
async function atFirstTest($: Engine, w: World): Promise<void> {
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await gemba($, 'start demo')
  await gemba($, 'next')
  await w.clock.advance(100)
  w.files.set(`${DIR}/stories.json`, JSON.stringify(STORIES))
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 'main', reason: 'answer' })
  for (let answered = 0; answered < 4; answered++) await answerLast($, w)
}

test('a story is checked on its own tests, and the whole suite runs once, with the last story', LOCAL, async ($, on) => {
  const w = world(on)
  await atFirstTest($, w)

  expect(w.spawns[1]?.prompt).toContain("apply the project's formatter to the files you changed")
  expect(w.spawns[1]?.prompt).toContain('Do not run the whole suite')
  const first = w.spawns[4]?.prompt ?? ''
  expect(w.spawns[4]?.subagentType).toBe('gemba-core:test-runner')
  expect(first).toContain('Run the tests this story added or changed')
  expect(first).toContain('Do not run the whole suite')
  expect(first).toContain(`${DIR}/implement/DEMO-01-*.md`)
  expect(first).toContain('list it as deferred')
  expect(first).not.toContain("the feature's last story, so")

  // DEMO-01's test passes; DEMO-02 (web) is implemented and reviewed.
  for (let answered = 0; answered < 3; answered++) await answerLast($, w)
  const last = w.spawns.at(-1)?.prompt ?? ''
  expect(w.spawns.at(-1)?.subagentType).toBe('gemba-core:test-runner')
  expect(last).toContain("This is the feature's last story")
  expect(last).toContain('(backend, web, mobile) in full, once')
  expect(last).not.toContain('Run the tests this story added or changed')
})

test('implementers that change no file send the test stage back to its findings, and one that stands stops the story', LOCAL, async ($, on) => {
  const w = world(on)
  await atFirstTest($, w)
  w.isIdle = true
  await answer($, 'agent-5', verdict('test', false, tokenOf(w, 4)))

  expect(w.spawns[5]?.prompt).toContain('change no file and answer each finding')
  await answerLast($, w)
  await answerLast($, w)
  const recheck = w.spawns[7]
  expect(recheck?.subagentType).toBe('gemba-core:test-runner')
  expect(recheck?.prompt).toContain('Look again at the findings that failed the test of story DEMO-01')
  expect(recheck?.prompt).toContain(`${DIR}/tests/DEMO-01-1.md`)
  expect(recheck?.prompt).toContain(`${DIR}/implement/DEMO-01-*-2.md`)
  expect(recheck?.prompt).toContain('do not run again what it ran')

  await answer($, 'agent-8', verdict('test', false, tokenOf(w, 7)))
  expect(w.spawns).toHaveLength(8)
  expect(await gemba($, 'status')).toContain("gate 'story'")
})

test('a retry that changed files is reviewed, and its test runs only what failed and what changed since', LOCAL, async ($, on) => {
  const w = world(on)
  await atFirstTest($, w)
  await answer($, 'agent-5', verdict('test', false, tokenOf(w, 4)))
  await answerLast($, w)
  await answerLast($, w)

  expect(w.spawns[7]?.subagentType).toBe('gemba-core:code-reviewer')
  await answerLast($, w)
  const retest = w.spawns[8]
  expect(retest?.subagentType).toBe('gemba-core:test-runner')
  expect(retest?.prompt).toContain(`its report is ${DIR}/tests/DEMO-01-1.md`)
  expect(retest?.prompt).toContain('Run again only what failed there')
  expect(retest?.prompt).toContain(`${DIR}/implement/DEMO-01-*-2.md`)
  expect(retest?.prompt).not.toContain('Run the tests this story added or changed')

  await answerLast($, w)
  expect(w.spawns.at(-1)?.prompt).toContain('DEMO-02')
})
