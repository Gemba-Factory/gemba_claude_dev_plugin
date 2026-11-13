import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { REASK_DELAY_MS, REASK_WAIT_MS } from '../hooks/lib/stages'
import { DIR, ROOT, STORIES, answer, answerLast, failFirstStory, gembaCommand, tokenOf, verdict, world } from './world'
import type { World } from './world'

const LOCAL = { options: { githubSync: false, finalReview: false } }
/** A report as an agent hands it back when it leaves the verdict line out. */
const REPORT = `Added POST /api/v1/coupons.\n\n${'- one more line of the report\n'.repeat(12)}`

async function gemba($: Engine, args: string): Promise<string> {
  return (await $.command.run(gembaCommand(args))).text ?? ''
}

async function mainTurn($: Engine): Promise<void> {
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 'main', reason: 'answer' })
}

/** The stories are written: the architect (agent-1) starts on its own. */
async function defined($: Engine, w: World): Promise<void> {
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await gemba($, 'start demo')
  await gemba($, 'next')
  await w.clock.advance(100)
  w.files.set(`${DIR}/stories.json`, JSON.stringify(STORIES))
  await mainTurn($)
}

test('start creates the feature folder and binds the session', LOCAL, async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })

  const text = await gemba($, 'start demo')
  expect(text).toContain('Bound to demo')
  expect(w.files.get(`${DIR}/feature.md`)).toContain('Not defined yet')
  expect(await gemba($, 'status')).toContain('[define]')
  expect(await gemba($, 'start ../etc')).toContain('Usage')
})

test('text after the slug is refused instead of being dropped unread', LOCAL, async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })

  const text = await gemba($, 'start demo but the stories should be in order')
  expect(text).toContain('"but the stories should be in order" was not')
  expect(w.files.has(`${DIR}/feature.md`)).toBe(false)
})

test('define runs in the main thread, and the plan follows without a gate', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)

  expect(w.prompts[0]).toContain('/gemba-product:define-feature demo')
  expect(w.spawns[0]?.subagentType).toBe('gemba-core:architect')
  const status = await gemba($, 'status')
  expect(status).toContain('stage architect, running')
  expect(status).toContain(' 1. DEMO-01')
  expect(status).toContain(' 2. DEMO-02')
})

test('git push and gh pr create are denied while a failed story waits at its gate', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  const before = (await $.tool.call({ tool: 'Bash', command: 'git push origin HEAD' })) as { deny?: string }
  expect(before.deny).toBeUndefined()
  await failFirstStory($, w)

  // The test's own $.tool.call receives the guard's { deny } as is.
  const push = (await $.tool.call({ tool: 'Bash', command: 'git push origin HEAD' })) as { deny?: string }
  expect(push.deny).toContain("gate 'story'")
  const pr = (await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })) as { deny?: string }
  expect(pr.deny).toContain('/gemba approve')
  const ls = (await $.tool.call({ tool: 'Bash', command: 'ls' })) as { deny?: string }
  expect(ls.deny).toBeUndefined()
  expect(await gemba($, 'approve')).toContain('--override')
  await gemba($, 'approve --override a known flaky test')
  const after = (await $.tool.call({ tool: 'Bash', command: 'git push' })) as { deny?: string }
  expect(after.deny).toBeUndefined()
})

test('one feature goes from its stories to a pull request with no approval on the way', LOCAL, async ($, on) => {
  const w = world(on, { gh: argv => (argv[0] === 'pr' ? { stdout: 'https://github.com/gemba/demo/pull/7' } : { exitCode: 1 }) })
  await defined($, w)

  expect(w.spawns[0]?.prompt).toContain('this order, the order of stories.json with a story waiting only for the ones it depends on: DEMO-01, DEMO-02.')
  await answer($, 'agent-1', `## Plan\n\n1. DEMO-01\n2. DEMO-02\n\n${verdict('architect', true, tokenOf(w, 0))}`)
  expect(w.files.get(`${DIR}/plan.md`)).toContain('## Plan\n\n1. DEMO-01\n2. DEMO-02')
  expect(w.files.get(`${DIR}/plan.md`)).not.toContain('GEMBA_RESULT')

  expect(w.spawns.map(s => s.subagentType)).toEqual(['gemba-core:architect', 'gemba-dotnet:backend-dev'])
  await answer($, 'agent-2', verdict('implement', true, tokenOf(w, 1)))
  expect(w.spawns[2]?.subagentType).toBe('gemba-flutter:flutter-dev')
  await answer($, 'agent-3', verdict('implement', true, tokenOf(w, 2)))
  expect(w.spawns[3]?.subagentType).toBe('gemba-core:code-reviewer')
  await answer($, 'agent-4', verdict('review', true, tokenOf(w, 3)))
  expect(w.spawns[4]?.subagentType).toBe('gemba-core:test-runner')
  await answer($, 'agent-5', verdict('test', true, tokenOf(w, 4)))
  expect(w.files.get(`${DIR}/reviews/DEMO-01-1.md`)).toContain('Work done.')
  expect(w.files.get(`${DIR}/tests/DEMO-01-1.md`)).toContain('Work done.')
  expect(JSON.parse(w.files.get(`${DIR}/stories.json`) ?? '{}').stories[0].status).toBe('done')

  expect(w.spawns[5]?.subagentType).toBe('gemba-nextjs:frontend-dev')
  expect(w.spawns[5]?.prompt).toContain('DEMO-02')
  await answer($, 'agent-6', verdict('implement', true, tokenOf(w, 5)))
  await answer($, 'agent-7', verdict('review', true, tokenOf(w, 6)))
  await answer($, 'agent-8', verdict('test', true, tokenOf(w, 7)))

  // The pull request is the one step a person starts: nothing was pushed on the way.
  expect(w.runs.some(r => r[0] === 'git' && r[1] === 'push')).toBe(false)
  expect(await gemba($, 'status')).toContain('stage pr, every story is done')
  expect(await gemba($, 'next')).toContain('https://github.com/gemba/demo/pull/7')
  expect(w.runs.some(r => r.join(' ') === 'git push -u origin feature/demo-loyalty')).toBe(true)
  expect(await gemba($, 'status')).toContain('stage done')
})

test('a failed review loops back to implement with the findings in the prompt', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await answer($, 'agent-1', verdict('architect', true, tokenOf(w, 0)))
  await answer($, 'agent-2', verdict('implement', true, tokenOf(w, 1)))
  await answer($, 'agent-3', verdict('implement', true, tokenOf(w, 2)))
  await answer($, 'agent-4', verdict('review', false, tokenOf(w, 3)))

  expect(w.spawns[4]?.subagentType).toBe('gemba-dotnet:backend-dev')
  expect(w.spawns[4]?.prompt).toContain('Feedback on the previous attempt, address it first: review failed')
})

test('a report without its verdict line is kept, and the agent is asked for the line alone', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await answerLast($, w)
  await answer($, 'agent-2', REPORT)
  expect(w.sent).toHaveLength(0)
  await w.clock.advance(REASK_DELAY_MS + 100)

  expect(w.sent[0]?.to).toContain('agent-2')
  expect(w.sent[0]?.text).toContain(`GEMBA_RESULT: {"run":"${tokenOf(w, 1)}","stage":"implement"`)
  expect(w.files.get(`${DIR}/implement/DEMO-01-backend-1.md`)).toContain('Added POST /api/v1/coupons.')
  expect(await gemba($, 'status')).toContain('stage implement (DEMO-01), running')

  await answer($, 'agent-2', `Here it is.\n\`${verdict('implement', true, tokenOf(w, 1)).split('\n').at(-1)}\``)
  expect(w.spawns[2]?.subagentType).toBe('gemba-flutter:flutter-dev')
  expect(w.files.get(`${DIR}/implement/DEMO-01-backend-1.md`)).toContain('Added POST /api/v1/coupons.')
})

test('a plan without its verdict line is written once the line arrives', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await answer($, 'agent-1', `## Plan\n\n${REPORT}`)
  await w.clock.advance(REASK_DELAY_MS + 100)

  expect(w.sent[0]?.text).toContain('"stage":"architect"')
  expect(w.files.has(`${DIR}/plan.md`)).toBe(false)
  await answer($, 'agent-1', verdict('architect', true, tokenOf(w, 0)).split('\n').at(-1) ?? '')
  expect(w.files.get(`${DIR}/plan.md`)).toContain('## Plan')
  expect(w.spawns[1]?.subagentType).toBe('gemba-dotnet:backend-dev')
})

test('an implementer that never gives the line is reviewed anyway; a check that never does is failed, its report kept', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await answerLast($, w)
  await answer($, 'agent-2', REPORT)
  await w.clock.advance(REASK_DELAY_MS + 100)
  await answer($, 'agent-2', 'I have nothing to add.')
  expect(w.spawns[2]?.subagentType).toBe('gemba-flutter:flutter-dev')

  await answerLast($, w)
  expect(w.spawns[3]?.subagentType).toBe('gemba-core:code-reviewer')
  await answer($, 'agent-4', `CRITICAL: the coupon is not tenant-scoped.\n${REPORT}`)
  await w.clock.advance(REASK_DELAY_MS + 100)
  await answer($, 'agent-4', 'GEMBA_RESULT: {"ok":"yes"}')

  expect(await gemba($, 'status')).toContain('failed: the agent did not end with a valid GEMBA_RESULT line, also when asked again')
  expect(w.files.get(`${DIR}/reviews/DEMO-01-1.md`)).toContain('CRITICAL: the coupon is not tenant-scoped.')
  expect(await gemba($, 'next')).toContain('--retry')
  expect(await gemba($, 'next --retry')).toContain('gemba-core:code-reviewer')
  expect(w.spawns).toHaveLength(5)
})

test('a second ask left unanswered does not hold the story', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await answerLast($, w)
  await answer($, 'agent-2', REPORT)
  await w.clock.advance(REASK_DELAY_MS + 100)
  expect(w.spawns).toHaveLength(2)

  await w.clock.advance(REASK_WAIT_MS + 60_000)
  expect(w.spawns[2]?.subagentType).toBe('gemba-flutter:flutter-dev')
})

test('an agent the second ask set back to work is not reviewed while it still edits the tree', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await answerLast($, w)
  await answer($, 'agent-2', 'Entity done, controller next.')
  await w.clock.advance(REASK_DELAY_MS + 100)
  expect(w.sent).toHaveLength(1)

  w.agentStatus.set('agent-2', 'running')
  await w.clock.advance(REASK_WAIT_MS + 5 * 60_000)
  expect(w.spawns).toHaveLength(2)
  expect(await gemba($, 'status')).toContain('stage implement (DEMO-01), running')

  w.agentStatus.set('agent-2', 'completed')
  await answer($, 'agent-2', `${REPORT}\n${verdict('implement', true, tokenOf(w, 1))}`)
  expect(w.spawns[2]?.subagentType).toBe('gemba-flutter:flutter-dev')
  const report = w.files.get(`${DIR}/implement/DEMO-01-backend-1.md`) ?? ''
  expect(report).toContain('Entity done, controller next.')
  expect(report).toContain('Added POST /api/v1/coupons.')
})

test('what an agent writes with its late verdict is added to its first answer, never put in its place', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await answer($, 'agent-1', `## Plan\n\n${REPORT}`)
  await w.clock.advance(REASK_DELAY_MS + 100)
  const preamble = 'The plan above covers both stories, keyed by ID. '.repeat(10)

  await answer($, 'agent-1', `${preamble}\n${verdict('architect', true, tokenOf(w, 0)).split('\n').at(-1)}`)
  const plan = w.files.get(`${DIR}/plan.md`) ?? ''
  expect(plan.startsWith('## Plan')).toBe(true)
  expect(plan).toContain('Added POST /api/v1/coupons.')
  expect(plan).toContain('## Added when asked for the verdict')
  expect(plan).not.toContain('GEMBA_RESULT')
})

test('an agent waiting on its own background work is left to finish, not asked for a verdict', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await answerLast($, w)
  w.agentStatus.set('agent-2', 'waiting')
  await answer($, 'agent-2', 'The build runs in the background; I will report when it ends.')
  await w.clock.advance(REASK_DELAY_MS + 100)

  expect(w.sent).toHaveLength(0)
  expect(await gemba($, 'status')).toContain('stage implement (DEMO-01), running')
  w.agentStatus.set('agent-2', 'completed')
  await answer($, 'agent-2', `${REPORT}\n${verdict('implement', true, tokenOf(w, 1))}`)
  expect(w.spawns[2]?.subagentType).toBe('gemba-flutter:flutter-dev')
  expect(w.files.get(`${DIR}/implement/DEMO-01-backend-1.md`)).toContain('Added POST /api/v1/coupons.')
})

test('a feature found on disk with its plan resumes at the first story not done, with no gate to clear', LOCAL, async ($, on) => {
  const w = world(on)
  const stories = STORIES.stories.map((s, at) => (at === 0 ? { ...s, status: 'done' } : s))
  w.files.set(`${DIR}/stories.json`, JSON.stringify({ ...STORIES, stories }))
  w.files.set(`${DIR}/plan.md`, '## Plan\n')
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })

  expect(await gemba($, 'start demo')).toContain('Stage implement: /gemba next to run it.')
  expect(await gemba($, 'next')).toContain('gemba-nextjs:frontend-dev for DEMO-02 web')
})

test('the state survives into a new session on the same machine through the store', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await gemba($, 'stop')

  expect(await gemba($, 'status')).toContain('No feature is bound')
  const text = await gemba($, 'start demo')
  expect(text).toContain('Stage architect')
  expect(text).toContain('Stories run in this order: DEMO-01, DEMO-02.')
})
