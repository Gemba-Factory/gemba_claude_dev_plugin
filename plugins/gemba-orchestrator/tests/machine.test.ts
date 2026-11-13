import { describe, expect, test } from 'claude-code/testing'

import type { FeatureState, Story } from '../types'
import { parseStories } from '../hooks/lib/feature'
import { applyRemote, formatBody, parseStateBlock, toRemote } from '../hooks/lib/github'
import { MAX_RETRIES, newFeature, nextStory, runOrder, transition } from '../hooks/lib/machine'
import type { MachineEvent } from '../hooks/lib/machine'
import { parseResult, stripResult } from '../hooks/lib/prompts'

const NOW = '2026-11-06T09:00:00.000Z'
const OPTIONS = { now: NOW, finalReview: false }

function story(id: string, layers: Story['layers'] = ['backend'], dependsOn: string[] = []): Story {
  return { id, title: id, priority: 'Must', dependsOn, layers, acceptance: ['AC1'], status: 'todo', holder: null }
}

function run(state: FeatureState, events: MachineEvent[]): FeatureState {
  return events.reduce((s, e) => {
    const t = transition(s, e, OPTIONS)
    if (t.error !== undefined) throw new Error(`${e.type}: ${t.error}`)

    return t.state
  }, state)
}

const ok = (summary = 'ok'): MachineEvent => ({ type: 'stageDone', result: { ok: true, summary } })
const fail = (summary = 'broken'): MachineEvent => ({ type: 'stageDone', result: { ok: false, summary } })
const started: MachineEvent = { type: 'started', agentId: 'a1' }
const fresh = (): FeatureState => newFeature('demo', '/repo', '/repo/docs/features/demo', NOW)
const define = (stories: Story[]): MachineEvent => ({ type: 'defined', prefix: 'DEMO', title: 'Demo', stories })

/** Defined and planned: the first story is ready to implement. */
function planned(stories: Story[]): FeatureState {
  return run(fresh(), [define(stories), started, ok('plan')])
}

/** The one gate left: a story whose review failed on every attempt. */
function failedGate(): FeatureState {
  let state = run(planned([story('DEMO-01')]), [started, ok()])
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) state = run(state, [started, fail('missing test'), started, ok()])

  return run(state, [started, fail('still missing')])
}

describe('gates', () => {
  test('the stories lead to the plan and the plan to the first story, with no gate between', () => {
    const defined = transition(fresh(), define([story('DEMO-01')]), OPTIONS)
    expect(defined.state.stage).toBe('architect')
    expect(defined.state.gate).toBe(null)
    expect(defined.autoContinue).toBe(true)
    const plan = transition(run(defined.state, [started]), ok('plan'), OPTIONS)
    expect(plan.state.gate).toBe(null)
    expect(plan.state.stage).toBe('implement')
    expect(plan.state.currentStory).toBe('DEMO-01')
    expect(plan.autoContinue).toBe(true)
  })

  test('a stage cannot start while a gate is pending, and approve needs a gate', () => {
    const gate = failedGate()
    expect(transition(gate, started, OPTIONS).error).toContain("gate 'story'")
    expect(transition(fresh(), { type: 'approve' }, OPTIONS).error).toBe('no gate is pending')
    expect(transition(gate, { type: 'reject', reason: ' ' }, OPTIONS).error).toBe('a reject needs a reason')
  })

  test('a reject sends the failed story back to implement with its reason', () => {
    const back = run(failedGate(), [{ type: 'reject', reason: 'cover the empty cart' }])
    expect(back.stage).toBe('implement')
    expect(back.gate).toBe(null)
    expect(back.attempts).toBe(0)
    expect(back.rejectReason).toBe('cover the empty cart')
  })

  test('a gate an earlier version left open is cleared by approve, and the flow goes on', () => {
    const stories = [{ ...story('DEMO-01'), status: 'done' as const }, story('DEMO-02')]
    const waiting: FeatureState = { ...fresh(), stories, currentStory: 'DEMO-01' }
    const definition = transition({ ...waiting, stage: 'define', gate: 'definition' }, { type: 'approve' }, OPTIONS)
    expect(definition.state.stage).toBe('architect')
    expect(definition.autoContinue).toBe(true)
    expect(run({ ...waiting, stage: 'architect', gate: 'plan' }, [{ type: 'approve' }]).currentStory).toBe('DEMO-02')
    const passed = transition({ ...waiting, stage: 'test', gate: 'story', gateReason: 'passed' }, { type: 'approve' }, OPTIONS)
    expect(passed.state.currentStory).toBe('DEMO-02')
    expect(passed.autoContinue).toBe(true)
  })
})

describe('stories', () => {
  test('implement runs each layer, then review and test continue on their own', () => {
    const state = planned([story('DEMO-01', ['backend', 'mobile'])])
    const backend = transition(run(state, [started]), ok(), OPTIONS)
    expect(backend.autoContinue).toBe(true)
    expect(backend.state.layerIdx).toBe(1)
    const mobile = transition(run(backend.state, [started]), ok(), OPTIONS)
    expect(mobile.state.stage).toBe('review')
    const review = transition(run(mobile.state, [started]), ok(), OPTIONS)
    expect(review.state.stage).toBe('test')
    const tested = transition(run(review.state, [started]), ok(), OPTIONS)
    expect(tested.state.gate).toBe(null)
    expect(tested.state.stories[0]?.status).toBe('done')
  })

  test(`a failed review loops back to implement ${MAX_RETRIES} times, then stops at the story gate`, () => {
    let state = run(planned([story('DEMO-01')]), [started, ok()])
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      state = run(state, [started, fail('missing test')])
      expect(state.stage).toBe('implement')
      expect(state.attempts).toBe(attempt)
      expect(state.rejectReason).toBe('missing test')
      state = run(state, [started, ok()])
    }
    state = run(state, [started, fail('still missing')])
    expect(state.gate).toBe('story')
    expect(state.gateReason).toBe('failed')
    expect(state.lastVerdict?.ok).toBe(false)
  })

  test('stories run in the order of stories.json, a story moving back only behind what it depends on', () => {
    const stories = [story('DEMO-01'), story('DEMO-02', ['backend'], ['DEMO-04']), story('DEMO-03'), story('DEMO-04'), story('DEMO-05')]
    expect(runOrder(stories).map(s => s.id)).toEqual(['DEMO-01', 'DEMO-03', 'DEMO-04', 'DEMO-02', 'DEMO-05'])

    let state = planned(stories)
    const built: string[] = []
    for (let next = nextStory(state); next !== null; next = nextStory(state)) {
      const id = next.id
      built.push(id)
      state = { ...state, stories: state.stories.map(s => (s.id === id ? { ...s, status: 'done' as const } : s)) }
    }
    expect(built).toEqual(runOrder(stories).map(s => s.id))
  })

  test('a dependency cycle does not hang the order: the stories in it go last, in their file order', () => {
    const stories = [story('DEMO-01', ['backend'], ['DEMO-02']), story('DEMO-02', ['backend'], ['DEMO-01']), story('DEMO-03')]
    expect(runOrder(stories).map(s => s.id)).toEqual(['DEMO-03', 'DEMO-01', 'DEMO-02'])
  })

  test('a verdict or a timeout for a run that already ended does not end the stage that followed it', () => {
    const implementing = run(planned([story('DEMO-01')]), [{ type: 'started', agentId: 'a1', token: 'run-1' }])
    const reviewing = run(implementing, [{ type: 'stageDone', token: 'run-1', result: { ok: true, summary: 'ok' } }, { type: 'started', agentId: 'a2', token: 'run-2' }])
    expect(reviewing.stage).toBe('review')

    const late: MachineEvent = { type: 'stageDone', token: 'run-1', result: { ok: true, summary: 'no verdict line' } }
    expect(transition(reviewing, late, OPTIONS).error).toBe('that run is no longer the current one')
    expect(transition(reviewing, { type: 'stageFailed', token: 'run-1', reason: 'no answer' }, OPTIONS).error).toBe('that run is no longer the current one')
    expect(transition(reviewing, { type: 'stageDone', token: 'run-2', result: { ok: true, summary: 'ok' } }, OPTIONS).state.stage).toBe('test')
  })

  test('a story another session holds is skipped', () => {
    const state = planned([story('DEMO-01'), story('DEMO-02')])
    const held = { ...state, self: 'me', stories: state.stories.map(s => (s.id === 'DEMO-01' ? { ...s, holder: 'someone' } : s)) }
    expect(nextStory(held)?.id).toBe('DEMO-02')
  })

  test('the next story starts on its own, and the flow stops before the pull request', () => {
    const state = planned([story('DEMO-01'), story('DEMO-02')])
    const first = run(state, [started, ok(), started, ok(), started])
    const next = transition(first, ok(), OPTIONS)
    expect(next.autoContinue).toBe(true)
    expect(next.state.currentStory).toBe('DEMO-02')
    const last = transition(run(next.state, [started, ok(), started, ok(), started]), ok(), OPTIONS)
    expect(last.state.stage).toBe('pr')
    expect(last.state.gate).toBe(null)
    expect(last.autoContinue).toBe(false)
  })
})

describe('parsing', () => {
  test('the last GEMBA_RESULT line is the verdict', () => {
    const answer = 'text\nGEMBA_RESULT: {"stage":"x","ok":false,"summary":"old"}\nmore\nGEMBA_RESULT: {"stage":"architect","ok":true,"summary":"done"}'
    expect(parseResult(answer)).toEqual({ ok: true, summary: 'done', stage: 'architect' })
    expect(parseResult('no verdict here')).toBe(null)
    expect(parseResult('GEMBA_RESULT: {"ok":"yes"}')).toBe(null)
    expect(stripResult('plan\nGEMBA_RESULT: {"ok":true}')).toBe('plan\n')
  })

  test('a verdict is read however the agent dressed its line, and a mention of it in prose is not one', () => {
    const line = 'GEMBA_RESULT: {"ok":true,"summary":"done"}'
    for (const dressed of ['`' + line + '`', `  ${line}`, `- ${line}`, '**GEMBA_RESULT:** {"ok":true,"summary":"done"}', `> ${line}`]) {
      expect(parseResult(`report\n${dressed}`)).toEqual({ ok: true, summary: 'done' })
      expect(stripResult(`report\n${dressed}`)).toBe('report\n')
    }
    expect(parseResult(`${line}\nI ended with the GEMBA_RESULT line as asked.`)).toEqual({ ok: true, summary: 'done' })
  })

  test('stories.json is validated at the boundary', () => {
    const valid = parseStories(JSON.stringify({ prefix: 'DEMO', stories: [{ id: 'DEMO-01', layers: ['web', 'desktop'] }] }))
    expect(valid.stories[0]?.layers).toEqual(['web'])
    expect(valid.stories[0]?.status).toBe('todo')
    expect(() => parseStories('{')).toThrow('not valid JSON')
    expect(() => parseStories(JSON.stringify({ stories: [{ id: 'bad id' }] }))).toThrow('invalid id')
    expect(() => parseStories(JSON.stringify({ stories: [{ id: 'A-01', dependsOn: ['A-09'] }] }))).toThrow('unknown story A-09')
  })

  test('stories that depend on each other in a cycle are refused when the file is read', () => {
    const cycle = [{ id: 'A-01', dependsOn: ['A-02'] }, { id: 'A-02', dependsOn: ['A-01'] }, { id: 'A-03' }, { id: 'A-04', dependsOn: ['A-02'] }]
    expect(() => parseStories(JSON.stringify({ stories: cycle }))).toThrow('dependency cycle: A-01, A-02, A-04 can never start')
    expect(parseStories(JSON.stringify({ stories: [{ id: 'A-01', dependsOn: ['A-02'] }, { id: 'A-02' }] })).stories).toHaveLength(2)
  })

  test('the Issue state block round-trips and a newer remote state is taken', () => {
    const state = { ...planned([story('DEMO-01'), story('DEMO-02')]), self: 'khalil' }
    const remote = toRemote(state, 'khalil', 'laptop')
    const parsed = parseStateBlock(formatBody(state, remote))
    expect(parsed).toEqual(remote)
    const newer = { ...remote, stage: 'review' as const, updatedAt: '2026-11-07T00:00:00.000Z', stories: { 'DEMO-01': 'in-review' as const }, holders: { 'DEMO-02': 'sara' } }
    const taken = applyRemote(state, newer)
    expect(taken.stage).toBe('review')
    expect(taken.stories[0]?.status).toBe('in-review')
    expect(taken.stories[1]?.holder).toBe('sara')
  })
})
