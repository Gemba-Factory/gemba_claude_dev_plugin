import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { DIR, NOW, ROOT, STORIES, answerLast, gembaCommand, world } from './world'
import type { Run, World } from './world'

/** A fake GitHub holding one repo's Issues, answering the gh calls the mod makes. */
class FakeGitHub {
  issues = new Map<number, { title: string; body: string; labels: string[] }>()
  comments: { issue: number; body: string }[] = []

  answer = (argv: readonly string[], stdin: string | undefined): Run => {
    const [noun, verb] = argv
    if (noun === 'auth') return { stdout: 'Logged in' }
    if (noun === 'api') return { stdout: 'khalil\n' }
    if (noun === 'label') return {}
    if (noun === 'issue' && verb === 'create') return this.create(argv, stdin ?? '')
    if (noun === 'issue' && verb === 'view') return this.view(Number(argv[2]))
    if (noun === 'issue' && verb === 'edit') return this.edit(argv, stdin ?? '')
    if (noun === 'issue' && verb === 'comment') {
      this.comments.push({ issue: Number(argv[2]), body: stdin ?? '' })

      return {}
    }
    if (noun === 'issue' && verb === 'list') return this.list(argv)

    return { exitCode: 1, stderr: `unexpected gh ${argv.join(' ')}` }
  }

  private create(argv: readonly string[], body: string): Run {
    const number = 41 + this.issues.size + 1
    const labels = argv.flatMap((a, i) => (a === '--label' ? [argv[i + 1] ?? ''] : []))
    this.issues.set(number, { title: argv[argv.indexOf('--title') + 1] ?? '', body, labels })

    return { stdout: `https://github.com/gemba/demo/issues/${number}\n` }
  }

  private view(number: number): Run {
    const issue = this.issues.get(number)
    if (issue === undefined) return { exitCode: 1 }

    return { stdout: JSON.stringify({ body: issue.body, labels: issue.labels.map(name => ({ name })) }) }
  }

  private edit(argv: readonly string[], body: string): Run {
    const issue = this.issues.get(Number(argv[2]))
    if (issue === undefined) return { exitCode: 1 }
    const add = argv.flatMap((a, i) => (a === '--add-label' ? [argv[i + 1] ?? ''] : []))
    const remove = argv.flatMap((a, i) => (a === '--remove-label' ? [argv[i + 1] ?? ''] : []))
    issue.labels = [...new Set([...issue.labels.filter(l => !remove.includes(l)), ...add])]
    issue.body = body

    return {}
  }

  private list(argv: readonly string[]): Run {
    const open = [...this.issues.entries()].map(([number, i]) => ({ number, title: i.title, body: i.body, assignees: [], updatedAt: '2026-11-06T09:00:00Z' }))

    return { stdout: JSON.stringify(argv.includes('--search') ? open.map(({ number, title }) => ({ number, title })) : open) }
  }
}

async function gemba($: Engine, args: string): Promise<string> {
  return (await $.command.run(gembaCommand(args))).text ?? ''
}

async function defined($: Engine, w: World): Promise<void> {
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await gemba($, 'start demo')
  await gemba($, 'next')
  await w.clock.advance(100)
  w.files.set(`${DIR}/stories.json`, JSON.stringify(STORIES))
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 'main', reason: 'answer' })
}

function stateOf(gh: FakeGitHub, issue = 42): Record<string, unknown> {
  const json = gh.issues.get(issue)?.body.match(/```gemba-state\n([\s\S]*?)\n```/)?.[1]

  return json ? (JSON.parse(json) as Record<string, unknown>) : {}
}

test('start creates the feature Issue, and each transition updates its labels, state block and comments', async ($, on) => {
  const gh = new FakeGitHub()
  const w = world(on, { gh: gh.answer })
  await defined($, w)

  expect(gh.issues.get(42)?.title).toBe('[demo] demo')
  expect(gh.issues.get(42)?.labels).toEqual(['gemba:feature', 'gemba:stage/architect'])
  expect(stateOf(gh).stage).toBe('architect')
  expect(stateOf(gh).stories).toEqual({ 'DEMO-01': 'todo', 'DEMO-02': 'todo' })
  expect(JSON.parse(w.files.get(`${DIR}/stories.json`) ?? '{}').issue).toBe(42)

  await answerLast($, w)
  expect(gh.issues.get(42)?.labels).toEqual(['gemba:feature', 'gemba:stage/implement'])
  expect(stateOf(gh).currentStory).toBe('DEMO-01')
  expect(gh.comments.some(c => c.body.includes('Architecture plan written to `plan.md`.'))).toBe(true)
})

test('a newer state on the Issue wins over the local one', async ($, on) => {
  const gh = new FakeGitHub()
  const w = world(on, { gh: gh.answer })
  await defined($, w)
  // A stage running here keeps its state; one that stopped takes the Issue's.
  await gemba($, 'fail stopped by hand')
  const issue = gh.issues.get(42)
  if (issue === undefined) throw new Error('no issue')
  const newer = { ...stateOf(gh), rev: Number(stateOf(gh).rev) + 5, stage: 'implement', gate: null, currentStory: 'DEMO-01', assignee: 'sara' }
  issue.body = issue.body.replace(/```gemba-state\n[\s\S]*?\n```/, '```gemba-state\n' + JSON.stringify(newer) + '\n```')

  await gemba($, 'sync')

  expect(await gemba($, 'status')).toContain('stage implement (DEMO-01)')
  expect(await gemba($, 'status')).toContain('was changed by sara')
})

test('a story claim is refused while someone else holds it on the Issue', async ($, on) => {
  const gh = new FakeGitHub()
  const w = world(on, { gh: gh.answer })
  await defined($, w)
  const issue = gh.issues.get(42)
  if (issue === undefined) throw new Error('no issue')
  const held = { ...stateOf(gh), holders: { 'DEMO-01': 'sara' } }
  issue.body = issue.body.replace(/```gemba-state\n[\s\S]*?\n```/, '```gemba-state\n' + JSON.stringify(held) + '\n```')

  expect(await gemba($, 'story DEMO-01 claim')).toContain('Refused: DEMO-01 is held by sara')
  expect(await gemba($, 'story DEMO-02 claim')).toBe('DEMO-02 is held by khalil.')
  expect(stateOf(gh).holders).toEqual({ 'DEMO-02': 'khalil' })
})

test('sibling sessions on this machine are told about a transition, and their messages never reach the model', async ($, on) => {
  const peer = { sessionId: 'session-2', cwd: '/repo-wt', repo: 'git@github.com:gemba/demo.git', feature: 'demo', stage: 'define', story: 'DEMO-02', updatedAt: new Date(NOW).toISOString() }
  const w = world(on, { store: { 'session:session-2': peer } })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await gemba($, 'start demo')

  expect(w.sent.some(m => m.to.includes('session-2') && m.text.startsWith('gemba:'))).toBe(true)
  expect(await gemba($, 'status')).toContain('session-')
  const received = await $.session.receive({
    origin: { kind: 'peer', plugin: 'gemba-orchestrator' },
    text: 'gemba:' + JSON.stringify({ kind: 'feature-update', sessionId: 'session-2', repo: peer.repo, feature: 'demo', stage: 'define', story: null, holders: {} }),
  })
  expect(received.consumed).toBe('gemba-orchestrator peer update')
  const other = await $.session.receive({ origin: { kind: 'peer' }, text: 'hello' })
  expect(other.text).toBe('hello')
})

test('the team list comes from the open feature Issues', async ($, on) => {
  const gh = new FakeGitHub()
  const w = world(on, { gh: gh.answer })
  await defined($, w)

  const text = await gemba($, 'sessions')
  expect(text).toContain('#42 demo architect')
})

test('without gh authentication the flow keeps working locally', async ($, on) => {
  const w = world(on)
  await defined($, w)

  expect(await gemba($, 'status')).toContain('gh is not authenticated')
  expect(await gemba($, 'status')).toContain('stage architect, running')
  expect(w.spawns[0]?.subagentType).toBe('gemba-core:architect')
})
