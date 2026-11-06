import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { DIR, ROOT, STORIES, gembaCommand, tokenOf, verdict, world } from './world'
import type { World } from './world'

const LOCAL = { options: { githubSync: false } }

async function gemba($: Engine, args: string): Promise<string> {
  return (await $.command.run(gembaCommand(args))).text ?? ''
}

async function answer($: Engine, agentId: string, text: string): Promise<void> {
  await $.turn.complete({ answer: text, agentId, durationMs: 1, isAborted: false, turnId: `t-${agentId}`, reason: 'answer' })
}

async function mainTurn($: Engine): Promise<void> {
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 'main', reason: 'answer' })
}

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

test('define runs in the main thread and opens the definition gate', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)

  expect(w.prompts[0]).toContain('/gemba-product:define-feature demo')
  const status = await gemba($, 'status')
  expect(status).toContain("gate 'definition'")
  expect(status).toContain('DEMO-01')
})

test('git push and gh pr create are denied while a gate is pending', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)

  // The test's own $.tool.call receives the guard's { deny } as is.
  const push = (await $.tool.call({ tool: 'Bash', command: 'git push origin HEAD' })) as { deny?: string }
  expect(push.deny).toContain("gate 'definition'")
  const pr = (await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })) as { deny?: string }
  expect(pr.deny).toContain('/gemba approve')
  const ls = (await $.tool.call({ tool: 'Bash', command: 'ls' })) as { deny?: string }
  expect(ls.deny).toBeUndefined()
  await gemba($, 'approve')
  const after = (await $.tool.call({ tool: 'Bash', command: 'git push' })) as { deny?: string }
  expect(after.deny).toBeUndefined()
})

test('one feature goes from definition to a pull request, the agents at work and a human at the gates', LOCAL, async ($, on) => {
  const w = world(on, { gh: argv => (argv[0] === 'pr' ? { stdout: 'https://github.com/gemba/demo/pull/7' } : { exitCode: 1 }) })
  await defined($, w)
  await gemba($, 'approve')

  expect(await gemba($, 'next')).toContain('gemba-core:architect')
  await answer($, 'agent-1', `## Plan\n\n1. DEMO-01\n2. DEMO-02\n\n${verdict('architect', true, tokenOf(w, 0), ',"order":["DEMO-01","DEMO-02"]')}`)
  expect(w.files.get(`${DIR}/plan.md`)).toContain('## Plan\n\n1. DEMO-01\n2. DEMO-02')
  expect(w.files.get(`${DIR}/plan.md`)).not.toContain('GEMBA_RESULT')
  expect(await gemba($, 'next')).toContain("Gate 'plan' is pending")
  await gemba($, 'approve')

  await gemba($, 'next')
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
  expect(await gemba($, 'status')).toContain("gate 'story'")

  await gemba($, 'approve')
  await gemba($, 'next')
  expect(w.spawns[5]?.subagentType).toBe('gemba-nextjs:frontend-dev')
  expect(w.spawns[5]?.prompt).toContain('DEMO-02')
  await answer($, 'agent-6', verdict('implement', true, tokenOf(w, 5)))
  await answer($, 'agent-7', verdict('review', true, tokenOf(w, 6)))
  await answer($, 'agent-8', verdict('test', true, tokenOf(w, 7)))
  await gemba($, 'approve')

  expect(await gemba($, 'next')).toContain('https://github.com/gemba/demo/pull/7')
  expect(w.runs.some(r => r.join(' ') === 'git push -u origin feature/demo-loyalty')).toBe(true)
  expect(await gemba($, 'status')).toContain('stage done')
})

test('a failed review loops back to implement with the findings in the prompt', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await gemba($, 'approve')
  await gemba($, 'next')
  await answer($, 'agent-1', verdict('architect', true, tokenOf(w, 0)))
  await gemba($, 'approve')
  await gemba($, 'next')
  await answer($, 'agent-2', verdict('implement', true, tokenOf(w, 1)))
  await answer($, 'agent-3', verdict('implement', true, tokenOf(w, 2)))
  await answer($, 'agent-4', verdict('review', false, tokenOf(w, 3)))

  expect(w.spawns[4]?.subagentType).toBe('gemba-dotnet:backend-dev')
  expect(w.spawns[4]?.prompt).toContain('Feedback on the previous attempt, address it first: review failed')
})

test('a malformed verdict fails the stage, and --retry runs it again', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await gemba($, 'approve')
  await gemba($, 'next')
  await answer($, 'agent-1', `GEMBA_RESULT: {"run":"${tokenOf(w, 0)}","ok":"yes"}`)

  expect(await gemba($, 'status')).toContain('failed: the agent did not end with a valid GEMBA_RESULT line')
  expect(await gemba($, 'next')).toContain('--retry')
  expect(await gemba($, 'next --retry')).toContain('gemba-core:architect')
  expect(w.spawns).toHaveLength(2)
})

test('a reject at the definition gate reruns define-feature with the reason', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await gemba($, 'reject stories are too big')
  await gemba($, 'next')
  await w.clock.advance(100)

  expect(w.prompts[1]).toContain('Revise it: stories are too big')
})

test('the state survives into a new session on the same machine through the store', LOCAL, async ($, on) => {
  const w = world(on)
  await defined($, w)
  await gemba($, 'stop')

  expect(await gemba($, 'status')).toContain('No feature is bound')
  expect(await gemba($, 'start demo')).toContain("gate 'definition'")
})
