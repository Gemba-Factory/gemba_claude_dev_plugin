// What one stage hands to the next: reports, findings, the layers to redo, who implements,
// and what the pull request may claim.

import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { FeatureState, Story } from '../types'
import { parseStories } from '../hooks/lib/feature'
import { applyRemote, formatBody, parseStateBlock, toRemote } from '../hooks/lib/github'
import { activeLayers, newFeature, transition } from '../hooks/lib/machine'
import type { MachineEvent } from '../hooks/lib/machine'
import { parseResult } from '../hooks/lib/prompts'
import { REASK_DELAY_MS, prBody } from '../hooks/lib/stages'
import { settingsFrom } from '../hooks/lib/state'
import { DIR, ROOT, STORIES, answer, gembaCommand, tokenOf, verdict, world } from './world'
import type { World } from './world'

const NOW = '2026-11-06T09:00:00.000Z'
const OPTIONS = { now: NOW, finalReview: false }
const LOCAL = { options: { githubSync: false, finalReview: false } }
const MAIN = { options: { githubSync: false, finalReview: false, implementMode: 'main' } }

function story(id: string, layers: Story['layers'] = ['backend']): Story {
  return { id, title: id, priority: 'Must', dependsOn: [], layers, acceptance: ['AC1'], status: 'todo', holder: null }
}

function run(state: FeatureState, events: MachineEvent[]): FeatureState {
  return events.reduce((s, e) => {
    const t = transition(s, e, OPTIONS)
    if (t.error !== undefined) throw new Error(`${e.type}: ${t.error}`)

    return t.state
  }, state)
}

const started: MachineEvent = { type: 'started', agentId: 'a1' }
const ok: MachineEvent = { type: 'stageDone', result: { ok: true, summary: 'ok' } }
const fail = (layers?: Story['layers']): MachineEvent => ({ type: 'stageDone', result: { ok: false, summary: 'broken', ...(layers ? { layers } : {}) } })

/** A feature whose first story is ready to implement. */
function implementing(stories: Story[]): FeatureState {
  return run({ ...newFeature('demo', '/r', '/r/d', NOW), self: 'me' }, [
    { type: 'defined', prefix: 'DEMO', title: 'Demo', stories },
    started,
    ok,
  ])
}

describe('state machine', () => {
  test('a failed check names its report and redoes only the layers it names', () => {
    const reviewed = run(implementing([story('DEMO-01', ['backend', 'web', 'mobile'])]), [started, ok, started, ok, started, ok, started, fail(['web'])])

    expect(reviewed.stage).toBe('implement')
    expect(reviewed.failedReport).toBe('/r/d/reviews/DEMO-01-1.md')
    expect(activeLayers(reviewed)).toEqual(['web'])
    const again = run(reviewed, [started, ok])
    expect(again.stage).toBe('review')
    expect(run(again, [started, ok, started, ok]).redoLayers).toBe(null)
  })

  test('a failed check that names no layer, or every layer, redoes them all', () => {
    const state = implementing([story('DEMO-01', ['backend', 'web'])])

    expect(activeLayers(run(state, [started, ok, started, ok, started, fail()]))).toEqual(['backend', 'web'])
    expect(run(state, [started, ok, started, ok, started, fail(['backend', 'web'])]).redoLayers).toBe(null)
  })

  test('a run in the main conversation covers every layer, so review follows it', () => {
    const state = run(implementing([story('DEMO-01', ['backend', 'web'])]), [{ type: 'started', agentId: null, token: 't', inMain: true }, ok])

    expect(state.stage).toBe('review')
  })

  test('an override and a stage marked by hand are recorded, and the pull request names them', () => {
    const cycle = [started, ok, started, fail()]
    const failed = run(implementing([story('DEMO-01'), story('DEMO-02')]), [...cycle, ...cycle, ...cycle])
    expect(failed.gateReason).toBe('failed')
    const overridden = run(failed, [{ type: 'approve', override: true, note: 'known flaky test' }])
    expect(overridden.exceptions).toEqual([{ storyId: 'DEMO-01', stage: 'review', kind: 'override', note: 'known flaky test', by: 'me', at: NOW }])

    const byHand = run(overridden, [started, ok, started, ok, { type: 'stageDone', manual: true, result: { ok: true, summary: 'ran on the device' } }])
    expect(byHand.exceptions[1]).toEqual({ storyId: 'DEMO-02', stage: 'test', kind: 'manual', note: 'ran on the device', by: 'me', at: NOW })

    const body = prBody(byHand)
    expect(body).not.toContain('Each story passed')
    expect(body).toContain('- DEMO-01 accepted although its review failed after every retry (me): known flaky test')
    expect(body).toContain('- DEMO-02 test marked done by hand (me): ran on the device')
    expect(prBody(implementing([story('DEMO-01')]))).toContain('Each story passed')
  })
})

describe('parsing', () => {
  test('a verdict may name the layers to redo, and unknown layers are dropped', () => {
    expect(parseResult('GEMBA_RESULT: {"ok":false,"summary":"x","layers":["web","desktop"]}')?.layers).toEqual(['web'])
    expect(parseResult('GEMBA_RESULT: {"ok":false,"summary":"x"}')?.layers).toBeUndefined()
  })

  test('a story without layers stays without one instead of becoming a backend story', () => {
    expect(parseStories(JSON.stringify({ stories: [{ id: 'DEMO-01' }] })).stories[0]?.layers).toEqual([])
  })

  test('exceptions travel in the Issue state, and one for an unknown story is not taken', () => {
    const local = implementing([story('DEMO-01')])
    const exceptions = [
      { storyId: 'DEMO-01', stage: 'test' as const, kind: 'override' as const, note: 'n', by: 'sara', at: NOW },
      { storyId: 'EVIL-01', stage: 'test' as const, kind: 'override' as const, note: 'n', by: 'sara', at: NOW },
    ]
    const parsed = parseStateBlock(formatBody(local, { ...toRemote(local, 'sara', null), rev: 99, exceptions }))

    expect(parsed?.exceptions).toEqual(exceptions)
    expect(applyRemote(local, parsed as NonNullable<typeof parsed>).exceptions.map(x => x.storyId)).toEqual(['DEMO-01'])
    expect(parseStateBlock('```gemba-state\n{"slug":"d","rev":1,"stage":"review","updatedAt":"x","exceptions":[{"storyId":"A-01","stage":"nope","kind":"override","at":"x"}]}\n```')?.exceptions).toEqual([])
  })

  test('implementMode is agents unless it is set to main', () => {
    expect(settingsFrom({}).implementMode).toBe('agents')
    expect(settingsFrom({ implementMode: 'main' }).implementMode).toBe('main')
    expect(settingsFrom({ implementMode: 'both' }).implementMode).toBe('agents')
  })
})

async function gemba($: Engine, args: string): Promise<string> {
  return (await $.command.run(gembaCommand(args))).text ?? ''
}

async function mainTurn($: Engine, text = 'ok'): Promise<void> {
  await $.turn.complete({ answer: text, durationMs: 1, isAborted: false, turnId: 'main', reason: 'answer' })
}

/** Defined and planned: DEMO-01 (backend, then mobile) is being implemented, by agent-2 or the conversation. */
async function planned($: Engine, w: World): Promise<void> {
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await gemba($, 'start demo')
  await gemba($, 'next')
  await w.clock.advance(100)
  w.files.set(`${DIR}/stories.json`, JSON.stringify(STORIES))
  await mainTurn($)
  await answer($, 'agent-1', verdict('architect', true, tokenOf(w, 0)))
}

function tokenIn(prompt: string | undefined): string {
  return prompt?.match(/"run":"([^"]+)"/)?.[1] ?? 'missing'
}

test('each implement report is saved, the reviewer is pointed at them, and a retry gets the report and only its layer', LOCAL, async ($, on) => {
  const w = world(on)
  await planned($, w)
  await answer($, 'agent-2', `Added POST /api/v1/coupons.\n\n${verdict('implement', true, tokenOf(w, 1))}`)
  expect(w.files.get(`${DIR}/implement/DEMO-01-backend-1.md`)).toContain('Added POST /api/v1/coupons.')
  expect(w.spawns[2]?.prompt).toContain(`${DIR}/implement/DEMO-01-*-1.md`)
  await answer($, 'agent-3', verdict('implement', true, tokenOf(w, 2)))
  expect(w.spawns[3]?.prompt).toContain(`${DIR}/implement/DEMO-01-*-1.md`)

  await answer($, 'agent-4', verdict('review', false, tokenOf(w, 3), ',"layers":["mobile"]'))
  expect(w.spawns[4]?.subagentType).toBe('gemba-flutter:flutter-dev')
  expect(w.spawns[4]?.prompt).toContain(`${DIR}/reviews/DEMO-01-1.md`)
  await answer($, 'agent-5', verdict('implement', true, tokenOf(w, 4)))
  expect(w.spawns[5]?.subagentType).toBe('gemba-core:code-reviewer')
  expect(w.files.has(`${DIR}/implement/DEMO-01-mobile-2.md`)).toBe(true)
})

test('with implementMode main, the conversation implements the story and its answer starts the review', MAIN, async ($, on) => {
  const w = world(on)
  await planned($, w)

  expect(await gemba($, 'status')).toContain('stage implement (DEMO-01), running')
  await w.clock.advance(100)
  const prompt = w.prompts.at(-1)
  expect(prompt).toContain('gemba-core:implement-story')
  expect(prompt).toContain('backend, mobile')
  expect(w.spawns).toHaveLength(1)

  await mainTurn($, 'Backend done, starting on the app.')
  expect(await gemba($, 'status')).toContain('stage implement (DEMO-01), running')
  await mainTurn($, `Both layers are in.\n\n${verdict('implement', true, tokenIn(prompt))}`)
  expect(w.spawns[1]?.subagentType).toBe('gemba-core:code-reviewer')
  expect(w.files.get(`${DIR}/implement/DEMO-01-main-1.md`)).toContain('Both layers are in.')
})

test('with implementMode main, a verdict line that cannot be read is asked for again in the conversation', MAIN, async ($, on) => {
  const w = world(on)
  await planned($, w)
  await w.clock.advance(100)
  const token = tokenIn(w.prompts.at(-1))

  await mainTurn($, `Both layers are in.\nGEMBA_RESULT: {"run":"${token}","stage":"implement","ok":true,"summary":"two "layers" done"}`)
  await w.clock.advance(REASK_DELAY_MS + 100)
  expect(w.prompts.at(-1)).toContain('does not end with a readable GEMBA_RESULT line')
  expect(w.spawns).toHaveLength(1)

  await mainTurn($, verdict('implement', true, token).split('\n').at(-1))
  expect(w.spawns[1]?.subagentType).toBe('gemba-core:code-reviewer')
  expect(w.files.get(`${DIR}/implement/DEMO-01-main-1.md`)).toContain('Both layers are in.')
})

test('a layer whose agent cannot start is implemented in the conversation instead of failing the stage', LOCAL, async ($, on) => {
  const w = world(on, { denyAgents: ['gemba-flutter:flutter-dev'] })
  await planned($, w)
  await answer($, 'agent-2', verdict('implement', true, tokenOf(w, 1)))
  await w.clock.advance(100)

  const prompt = w.prompts.at(-1)
  expect(prompt).toContain('in this order: mobile')
  expect(await gemba($, 'status')).not.toContain('failed')
  await mainTurn($, verdict('implement', true, tokenIn(prompt)))
  expect(w.spawns.at(-1)?.subagentType).toBe('gemba-core:code-reviewer')
})
