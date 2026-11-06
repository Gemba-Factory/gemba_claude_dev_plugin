import { describe, expect, test } from 'claude-code/testing'

import type { FeatureState, Story } from '../types'
import { parseStories } from '../hooks/lib/feature'
import { applyRemote, formatBody, parseStateBlock, toRemote } from '../hooks/lib/github'
import { MAX_RETRIES, newFeature, nextStory, transition } from '../hooks/lib/machine'
import type { MachineEvent } from '../hooks/lib/machine'
import { parseResult, stripResult } from '../hooks/lib/prompts'

const NOW = '2026-11-06T09:00:00.000Z'
const GATED = { perStoryGate: true, now: NOW }
const UNGATED = { perStoryGate: false, now: NOW }

function story(id: string, layers: Story['layers'] = ['backend'], dependsOn: string[] = []): Story {
  return { id, title: id, priority: 'Must', dependsOn, layers, acceptance: ['AC1'], status: 'todo', holder: null }
}

function run(state: FeatureState, events: MachineEvent[], options = GATED): FeatureState {
  return events.reduce((s, e) => {
    const t = transition(s, e, options)
    if (t.error !== undefined) throw new Error(`${e.type}: ${t.error}`)

    return t.state
  }, state)
}

const ok = (summary = 'ok', order?: string[]): MachineEvent => ({ type: 'stageDone', result: { ok: true, summary, ...(order ? { order } : {}) } })
const fail = (summary = 'broken'): MachineEvent => ({ type: 'stageDone', result: { ok: false, summary } })
const started: MachineEvent = { type: 'started', agentId: 'a1' }

function planned(stories: Story[], order?: string[]): FeatureState {
  const fresh = newFeature('demo', '/repo', '/repo/docs/features/demo', NOW)

  return run(fresh, [
    { type: 'defined', prefix: 'DEMO', title: 'Demo', stories },
    { type: 'approve' },
    started,
    ok('plan', order),
    { type: 'approve' },
  ])
}

describe('gates', () => {
  test('definition, plan and story gates stop the flow in order', () => {
    const fresh = newFeature('demo', '/repo', '/repo/docs/features/demo', NOW)
    const defined = run(fresh, [{ type: 'defined', prefix: 'DEMO', title: 'Demo', stories: [story('DEMO-01')] }])
    expect(defined.gate).toBe('definition')
    const planning = run(defined, [{ type: 'approve' }])
    expect(planning.stage).toBe('architect')
    const plan = run(planning, [started, ok('plan', ['DEMO-01'])])
    expect(plan.gate).toBe('plan')
    expect(plan.order).toEqual(['DEMO-01'])
    const building = run(plan, [{ type: 'approve' }])
    expect(building.stage).toBe('implement')
    expect(building.currentStory).toBe('DEMO-01')
  })

  test('a stage cannot start while a gate is pending, and approve needs a gate', () => {
    const fresh = newFeature('demo', '/repo', '/repo/docs/features/demo', NOW)
    const defined = run(fresh, [{ type: 'defined', prefix: 'DEMO', title: 'Demo', stories: [story('DEMO-01')] }])
    expect(transition(defined, started, GATED).error).toContain("gate 'definition'")
    expect(transition(fresh, { type: 'approve' }, GATED).error).toBe('no gate is pending')
    expect(transition(defined, { type: 'reject', reason: ' ' }, GATED).error).toBe('a reject needs a reason')
  })

  test('a reject sends the stage back with its reason', () => {
    const plan = run(newFeature('demo', '/r', '/r/d', NOW), [
      { type: 'defined', prefix: 'DEMO', title: 'Demo', stories: [story('DEMO-01')] },
      { type: 'approve' },
      started,
      ok(),
    ])
    const back = run(plan, [{ type: 'reject', reason: 'split the API' }])
    expect(back.stage).toBe('architect')
    expect(back.gate).toBe(null)
    expect(back.rejectReason).toBe('split the API')
  })
})

describe('stories', () => {
  test('implement runs each layer, then review and test continue on their own', () => {
    const state = planned([story('DEMO-01', ['backend', 'mobile'])])
    const backend = transition(run(state, [started]), ok(), GATED)
    expect(backend.autoContinue).toBe(true)
    expect(backend.state.layerIdx).toBe(1)
    const mobile = transition(run(backend.state, [started]), ok(), GATED)
    expect(mobile.state.stage).toBe('review')
    const review = transition(run(mobile.state, [started]), ok(), GATED)
    expect(review.state.stage).toBe('test')
    const tested = transition(run(review.state, [started]), ok(), GATED)
    expect(tested.state.gate).toBe('story')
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
    expect(state.lastVerdict?.ok).toBe(false)
  })

  test('stories follow the plan order and their dependencies', () => {
    const stories = [story('DEMO-01'), story('DEMO-02'), story('DEMO-03', ['backend'], ['DEMO-01'])]
    const state = planned(stories, ['DEMO-03', 'DEMO-02', 'DEMO-01'])
    expect(state.currentStory).toBe('DEMO-02')
    const done = { ...state, stories: state.stories.map(s => (s.id === 'DEMO-01' ? { ...s, status: 'done' as const } : s)) }
    expect(nextStory(done)?.id).toBe('DEMO-03')
  })

  test('a story another session holds is skipped', () => {
    const state = planned([story('DEMO-01'), story('DEMO-02')])
    const held = { ...state, self: 'me', stories: state.stories.map(s => (s.id === 'DEMO-01' ? { ...s, holder: 'someone' } : s)) }
    expect(nextStory(held)?.id).toBe('DEMO-02')
  })

  test('without the per-story gate the next story starts on its own, and the last one stops before the PR', () => {
    const state = planned([story('DEMO-01'), story('DEMO-02')])
    const first = run(state, [started, ok(), started, ok(), started], UNGATED)
    const next = transition(first, ok(), UNGATED)
    expect(next.autoContinue).toBe(true)
    expect(next.state.currentStory).toBe('DEMO-02')
    const last = run(next.state, [started, ok(), started, ok(), started, ok()], UNGATED)
    expect(last.gate).toBe('story')
    expect(run(last, [{ type: 'approve' }], UNGATED).stage).toBe('pr')
  })
})

describe('parsing', () => {
  test('the last GEMBA_RESULT line is the verdict', () => {
    const answer = 'text\nGEMBA_RESULT: {"stage":"x","ok":false,"summary":"old"}\nmore\nGEMBA_RESULT: {"stage":"architect","ok":true,"summary":"done","order":["A-01"]}'
    expect(parseResult(answer)).toEqual({ ok: true, summary: 'done', order: ['A-01'], stage: 'architect' })
    expect(parseResult('no verdict here')).toBe(null)
    expect(parseResult('GEMBA_RESULT: {"ok":"yes"}')).toBe(null)
    expect(stripResult('plan\nGEMBA_RESULT: {"ok":true}')).toBe('plan\n')
  })

  test('stories.json is validated at the boundary', () => {
    const valid = parseStories(JSON.stringify({ prefix: 'DEMO', stories: [{ id: 'DEMO-01', layers: ['web', 'desktop'] }] }))
    expect(valid.stories[0]?.layers).toEqual(['web'])
    expect(valid.stories[0]?.status).toBe('todo')
    expect(() => parseStories('{')).toThrow('not valid JSON')
    expect(() => parseStories(JSON.stringify({ stories: [{ id: 'bad id' }] }))).toThrow('invalid id')
    expect(() => parseStories(JSON.stringify({ stories: [{ id: 'A-01', dependsOn: ['A-09'] }] }))).toThrow('unknown story A-09')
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
