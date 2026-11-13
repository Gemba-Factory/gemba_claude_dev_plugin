// The final review: the panel of reviewers on the whole feature, its rounds of fixes, its gate.

import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { FeatureState, Story } from '../types'
import { applyRemote, formatBody, parseStateBlock, toRemote } from '../hooks/lib/github'
import { MAX_RETRIES, WHOLE_FEATURE, newFeature, transition } from '../hooks/lib/machine'
import type { MachineEvent } from '../hooks/lib/machine'
import { lensesToRerun, openFindings, parsePanelResult, renderPanelReport } from '../hooks/lib/panel'
import { prBody } from '../hooks/lib/stages'
import { settingsFrom } from '../hooks/lib/state'
import { DIR, ROOT, STORIES, answerLast, gembaCommand, world } from './world'
import type { World } from './world'

const NOW = '2026-11-06T09:00:00.000Z'
const OPTIONS = { now: NOW, finalReview: true }
const PANEL = { options: { githubSync: false } }
const RESULT = `${DIR}/reviews/final/result-1.json`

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

const started: MachineEvent = { type: 'started', agentId: null, token: 't', inMain: true }
const ok: MachineEvent = { type: 'stageDone', result: { ok: true, summary: 'ok' } }
const findings: MachineEvent = { type: 'stageDone', result: { ok: false, summary: '2 blocking findings to fix', rerun: ['security'] } }

/** One story, built and checked: the last test verdict is still to come. */
function lastTest(): FeatureState {
  const fresh = { ...newFeature('demo', '/r', '/r/d', NOW), self: 'me' }

  return run(fresh, [{ type: 'defined', prefix: 'DEMO', title: 'Demo', stories: [story('DEMO-01')] }, started, ok, started, ok, started, ok, started])
}

/** A file as the workflow writes it. */
function resultFile(blocking: { lens: string; verdict: string }[], reviewers = 10): string {
  const found = blocking.map((b, at) => ({
    id: `F${at + 1}`, file: 'src/Orders.cs', line: 40 + at, severity: 'blocking', claim: 'The tenant is read from the request body.', rule: 'gemba-core:security-baseline',
    evidence: 'line 40', failure_scenario: 'A caller reads another tenant.', fix: 'Take the tenant from the context.', lenses: [b.lens], verdict: b.verdict, verdict_reason: 'Read the action.',
  }))
  const note = { id: 'F9', file: 'src/Orders.cs', line: 12, severity: 'note', claim: 'A long method.', rule: '', evidence: '', failure_scenario: '', fix: '', lenses: ['maintainability'], verdict: 'not-checked', verdict_reason: '' }
  const all = [...found, note]
  const open = blocking.filter(b => b.verdict === 'confirmed' || b.verdict === 'unverified').length
  const list = Array.from({ length: reviewers }, (_, at) => ({ lens: `lens-${at + 1}`, model: 'opus', answered: true, summary: 'Read it.', dropped: 0 }))

  return JSON.stringify({ version: 1, reviewers: list, findings: all, counts: { reviewers: list.length, answered: list.length, findings: all.length, open } })
}

describe('state machine', () => {
  test('the last story is followed by the final review, and a clean round by the pull request stage', () => {
    const after = transition(lastTest(), ok, OPTIONS)
    expect(after.state.stage).toBe('panel')
    expect(after.state.panel).toEqual({ round: 1, phase: 'review', rerun: [], summary: null })
    expect(after.autoContinue).toBe(true)

    const clean = transition(run(after.state, [started]), { type: 'stageDone', result: { ok: true, summary: '10 reviewers: no blocking finding stands' } }, OPTIONS)
    expect(clean.state.stage).toBe('pr')
    expect(clean.state.panel?.summary).toBe('10 reviewers: no blocking finding stands')
    expect(clean.autoContinue).toBe(false)
  })

  test('with the final review switched off, the last story leads straight to the pull request stage', () => {
    expect(transition(lastTest(), ok, { now: NOW, finalReview: false }).state.stage).toBe('pr')
  })

  test(`a round with findings is followed by fixes and another round, ${MAX_RETRIES} times, then the panel gate`, () => {
    let state = run(lastTest(), [ok])
    for (let round = 1; round <= MAX_RETRIES; round++) {
      const found = transition(run(state, [started]), findings, OPTIONS)
      expect(found.state.panel).toEqual({ round, phase: 'fix', rerun: ['security'], summary: '2 blocking findings to fix' })
      expect(found.state.failedReport).toBe(`/r/d/reviews/final/report-${round}.md`)
      expect(found.autoContinue).toBe(true)
      const fixed = transition(run(found.state, [started]), ok, OPTIONS)
      expect(fixed.state.panel?.phase).toBe('review')
      expect(fixed.state.panel?.round).toBe(round + 1)
      expect(fixed.autoContinue).toBe(true)
      state = fixed.state
    }
    const gate = run(state, [started, findings])
    expect(gate.gate).toBe('panel')
    expect(gate.gateReason).toBe('failed')
    expect(gate.stage).toBe('panel')
  })

  test('the panel gate is cleared only by an override, which the pull request names, or by a reject that fixes again', () => {
    let gate = run(lastTest(), [ok])
    for (let round = 1; round <= MAX_RETRIES; round++) gate = run(gate, [started, findings, started, ok])
    gate = run(gate, [started, findings])

    expect(transition(gate, { type: 'approve' }, OPTIONS).error).toContain('--override')
    const accepted = run(gate, [{ type: 'approve', override: true, note: 'tracked in the backlog' }])
    expect(accepted.stage).toBe('pr')
    expect(accepted.exceptions).toEqual([{ storyId: WHOLE_FEATURE, stage: 'panel', kind: 'override', note: 'tracked in the backlog', by: 'me', at: NOW }])
    const body = prBody(accepted)
    expect(body).toContain('### Final review')
    expect(body).toContain('- The final review left blocking findings and the feature was accepted with them (me): tracked in the backlog')
    expect(body).toContain('Passed the review and test stages of the Gemba orchestrator: DEMO-01.')

    const again = run(gate, [{ type: 'reject', reason: 'F1 is real, fix it' }])
    expect(again.gate).toBe(null)
    expect(again.panel?.phase).toBe('fix')
    expect(again.rejectReason).toBe('F1 is real, fix it')
  })

  test('the round of the final review and its exception travel in the Issue state', () => {
    const local = run(lastTest(), [ok])
    const remoteSide = run(local, [started, findings])
    const exceptions = [{ storyId: WHOLE_FEATURE, stage: 'panel' as const, kind: 'override' as const, note: 'n', by: 'sara', at: NOW }]
    const remote = parseStateBlock(formatBody(remoteSide, { ...toRemote(remoteSide, 'sara', null), rev: 99, exceptions }))
    const taken = applyRemote({ ...local, panel: null, stage: 'test' }, remote as NonNullable<typeof remote>)

    expect(taken.stage).toBe('panel')
    expect(taken.panel).toEqual({ round: 1, phase: 'fix', rerun: ['security'], summary: '2 blocking findings to fix' })
    expect(taken.exceptions).toEqual(exceptions)
    // An Issue written before the round was synced: the review starts at its first round.
    const old = applyRemote({ ...local, panel: null, stage: 'test' }, { ...toRemote(local, 'sara', null), rev: 99, panel: null })
    expect(run(old, [started]).panel).toEqual({ round: 1, phase: 'review', rerun: [], summary: null })
  })

  test('a story gate taken from the Issue keeps its reason, so a failed story still needs an override', () => {
    let failed = run({ ...newFeature('demo', '/r', '/r/d', NOW), self: 'me' }, [{ type: 'defined', prefix: 'DEMO', title: 'Demo', stories: [story('DEMO-01')] }, started, ok, started, ok])
    const broken: MachineEvent = { type: 'stageDone', result: { ok: false, summary: 'missing test' } }
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) failed = run(failed, [started, broken, started, ok])
    failed = run(failed, [started, broken])
    expect(failed.gateReason).toBe('failed')

    const remote = parseStateBlock(formatBody(failed, { ...toRemote(failed, 'sara', null), rev: 99 }))
    const joined = applyRemote({ ...failed, gate: null, gateReason: null, stage: 'implement' }, remote as NonNullable<typeof remote>)
    expect(joined.gate).toBe('story')
    expect(joined.gateReason).toBe('failed')
    expect(transition(joined, { type: 'approve' }, OPTIONS).error).toContain('--override')
  })
})

describe('the result file', () => {
  test('open findings are the blocking ones a verifier confirmed or nobody could check', () => {
    const result = parsePanelResult(resultFile([{ lens: 'security', verdict: 'confirmed' }, { lens: 'tests', verdict: 'refuted' }, { lens: 'contract', verdict: 'unverified' }]))
    expect(openFindings(result).map(f => f.id)).toEqual(['F1', 'F3'])
    expect(lensesToRerun(result)).toEqual(['security', 'contract'])
    const report = renderPanelReport(result, 1)
    expect(report.indexOf('### F1')).toBeLessThan(report.indexOf('## Reviewers'))
    expect(report.indexOf('### F2')).toBeGreaterThan(report.indexOf('## Other findings'))
  })

  test('a result that lost an entry on its way to disk is refused', () => {
    const whole = JSON.parse(resultFile([{ lens: 'security', verdict: 'confirmed' }])) as { findings: unknown[] }
    expect(() => parsePanelResult(JSON.stringify({ ...whole, findings: whole.findings.slice(1) }))).toThrow('an entry was lost')
    expect(() => parsePanelResult('{"reviewers": []')).toThrow('not valid JSON')
    expect(() => parsePanelResult('{}')).toThrow('"reviewers" and "findings"')
  })

  test('the final review is on with ten reviewers unless the settings say otherwise', () => {
    expect(settingsFrom({})).toMatchObject({ finalReview: true, finalReviewers: 10 })
    expect(settingsFrom({ finalReview: false, finalReviewers: 12 })).toMatchObject({ finalReview: false, finalReviewers: 12 })
  })
})

async function gemba($: Engine, args: string): Promise<string> {
  return (await $.command.run(gembaCommand(args))).text ?? ''
}

async function mainTurn($: Engine, text = 'ok'): Promise<void> {
  await $.turn.complete({ answer: text, durationMs: 1, isAborted: false, turnId: 'main', reason: 'answer' })
}

/** Both stories built and checked: the final review has just been handed to the conversation. */
async function reviewing($: Engine, w: World): Promise<void> {
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await gemba($, 'start demo')
  await gemba($, 'next')
  await w.clock.advance(100)
  w.files.set(`${DIR}/stories.json`, JSON.stringify(STORIES))
  await mainTurn($)
  // The plan, DEMO-01 (two layers, review, test), DEMO-02 (one layer, review, test).
  for (let answered = 0; answered < 8; answered++) await answerLast($, w)
  await w.clock.advance(100)
}

test('after the last story, the conversation is asked to run the panel workflow, and a clean result leads to the pull request', PANEL, async ($, on) => {
  const w = world(on, { gh: argv => (argv[0] === 'pr' ? { stdout: 'https://github.com/gemba/demo/pull/7' } : { exitCode: 1 }) })
  await reviewing($, w)

  const prompt = w.prompts.at(-1) ?? ''
  expect(prompt).toContain('/gemba-core:panel-review')
  expect(prompt).toContain(`"dir":"${DIR}"`)
  expect(prompt).toContain('"layers":["backend","web","mobile"]')
  expect(prompt).toContain('"min":10')
  expect(prompt).toContain(`"out":"${RESULT}"`)
  expect(await gemba($, 'status')).toContain('stage panel, running')

  await mainTurn($, 'The workflow is running in the background.')
  expect(await gemba($, 'status')).toContain('stage panel, running')

  w.files.set(RESULT, resultFile([{ lens: 'tests', verdict: 'refuted' }]))
  await mainTurn($, 'The round is done.')
  expect(await gemba($, 'status')).toContain('stage pr, every story is done')
  expect(w.files.get(`${DIR}/reviews/final/report-1.md`)).toContain('# Final review, round 1')
  expect(await gemba($, 'next')).toContain('https://github.com/gemba/demo/pull/7')
})

test('findings are fixed in the conversation, and the next round runs only the lenses that raised them', PANEL, async ($, on) => {
  const w = world(on)
  await reviewing($, w)
  w.files.set(RESULT, resultFile([{ lens: 'security', verdict: 'confirmed' }]))
  await mainTurn($, 'The round is done.')
  await w.clock.advance(100)

  const fix = w.prompts.at(-1) ?? ''
  expect(fix).toContain('left blocking findings. Fix them in this conversation')
  expect(fix).toContain(`${DIR}/reviews/final/report-1.md`)
  expect(w.files.get(`${DIR}/reviews/final/report-1.md`)).toContain('The tenant is read from the request body.')
  const token = fix.match(/"run":"([^"]+)"/)?.[1] ?? 'missing'

  await mainTurn($, `F1: the tenant now comes from the context.\n\nGEMBA_RESULT: {"run":"${token}","stage":"panel","ok":true,"summary":"F1 fixed"}`)
  await w.clock.advance(100)
  expect(w.files.get(`${DIR}/reviews/final/fix-1.md`)).toContain('F1: the tenant now comes from the context.')
  const second = w.prompts.at(-1) ?? ''
  expect(second).toContain('Run round 2 of the final review')
  expect(second).toContain('"only":["security"]')
  expect(second).toContain(`"out":"${DIR}/reviews/final/result-2.json"`)
})

test('a round where too few reviewers answered fails instead of passing as a review', PANEL, async ($, on) => {
  const w = world(on)
  await reviewing($, w)
  w.files.set(RESULT, resultFile([], 7))
  await mainTurn($, 'The round is done.')

  expect(await gemba($, 'status')).toContain('failed: only 7 of the 10 reviewers needed answered')
})

test('a round whose workflow never writes its result does not stay running for ever', PANEL, async ($, on) => {
  const w = world(on)
  await reviewing($, w)
  await mainTurn($, 'There is no workflow by that name.')
  expect(await gemba($, 'status')).toContain('stage panel, running')

  await w.clock.advance(121 * 60_000)
  expect(await gemba($, 'status')).toContain('failed: no answer after 120 min')
})

test('a result that cannot be read is asked for once more, then the round fails', PANEL, async ($, on) => {
  const w = world(on)
  await reviewing($, w)
  w.files.set(RESULT, '{"reviewers": [')
  await mainTurn($, 'The round is done.')
  await w.clock.advance(100)
  expect(w.prompts.at(-1)).toContain('cannot be read: the result is not valid JSON')
  expect(await gemba($, 'status')).toContain('stage panel, running')

  await mainTurn($, 'Written again.')
  expect(await gemba($, 'status')).toContain("failed: the final review's result cannot be read")
})
