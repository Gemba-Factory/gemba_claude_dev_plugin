export const meta = {
  name: 'panel-review',
  description: 'Final review of a feature branch: ten or more independent reviewers, one lens each, every blocking finding checked by a verifier, one result file',
  whenToUse: 'Before the pull request of a feature, on its whole diff. The gemba-orchestrator plugin runs it as its final-review stage; by hand, give it the feature folder and the base branch.',
  phases: [
    { title: 'Review', detail: 'one reviewer per lens, blind to the others' },
    { title: 'Verify', detail: 'one verifier per blocking finding, trying to refute it' },
    { title: 'Report', detail: 'the result file the orchestrator reads' },
  ],
}

// Input, all optional but `dir`:
//   dir     the feature folder (docs/features/<slug>), absolute or relative to the repository
//   base    the branch the feature is compared with (default: main)
//   layers  the layers the feature touches, from "backend", "web", "mobile" (default: all three)
//   min     the least number of reviewers (default: 10)
//   only    lens keys to run, to rerun a subset by hand (the orchestrator always runs every lens); the regression lens is added
//   out     where the result is written (default: <dir>/reviews/final/result.json)
const input = args && typeof args === 'object' ? args : {}
const DIR = String(input.dir || '').replace(/[\\/]+$/, '')
if (!DIR) throw new Error('panel-review needs args.dir, the feature folder (docs/features/<slug>)')
const BASE = /^[\w./-]+$/.test(String(input.base || '')) ? String(input.base) : 'main'
const LAYERS = Array.isArray(input.layers) ? input.layers.filter(l => ['backend', 'web', 'mobile'].includes(l)) : ['backend', 'web', 'mobile']
const MIN = Number.isInteger(input.min) && input.min > 0 ? input.min : 10
const ONLY = Array.isArray(input.only) ? input.only.filter(k => typeof k === 'string') : []
const OUT = String(input.out || `${DIR}/reviews/final/result.json`)
const MAX_FINDINGS = 8
const MAX_VERIFIED = 24
// How many reviewers one lens may get when the feature touches too few layers to reach the minimum.
const MAX_READERS_PER_LENS = 5
const REGRESSION = 'integration'

// The lenses. Three run on Opus, where a miss costs most; the rest keep the reviewer agent's own
// model. `layer` limits a lens to features that touch that layer ("client" is web or mobile).
const LENSES = [
  {
    key: 'correctness',
    model: 'opus',
    focus: 'Correctness and logic. Does each changed path do what its story says, for every input it can receive? Trace the main flows end to end. Look for wrong conditions, off-by-one and boundary errors, state that can be reached and not left, values computed from the wrong source, and behaviour that differs from the plan.',
  },
  {
    key: 'security',
    model: 'opus',
    focus: 'Security. Authentication and authorization on every new or changed endpoint and action, with object-level checks; input validation at the boundary; injection; secrets and tokens in code, logs, URLs or client bundles; server-side requests to user-supplied addresses; file uploads. Load gemba-core:security-baseline and review against it.',
  },
  {
    key: 'contract',
    focus: 'The API contract. Compare what the backend exposes (routes, request and response shapes, envelope, paging, error codes, enum names) with the plan and with what each client sends and reads. A client must use the exact routes, keys and enum values; report every mismatch, and every endpoint a client calls that does not exist. Load gemba-core:api-design.',
  },
  {
    key: 'acceptance',
    focus: 'Acceptance criteria. Take every story of the feature and every one of its criteria, and find the code that satisfies it and the test that proves it. Report each criterion that is not implemented, is implemented differently from its Given/When/Then, or has no test.',
  },
  {
    key: 'tests',
    focus: 'Test quality. Do the new tests fail when the behaviour is wrong? Look for assertions that cannot fail, tests that only exercise mocks, missing negative and permission cases, tests that depend on time, order or shared state, and changed behaviour whose old tests were deleted or loosened instead of updated.',
  },
  {
    key: 'failure-paths',
    focus: 'Failure paths. What happens when a call fails, times out, returns nothing, is repeated, or two happen at once? Look for unhandled errors, partial writes with no transaction, retries that double an effect, missing idempotency, races between concurrent requests, and empty, null and very large inputs.',
  },
  {
    key: REGRESSION,
    focus: 'Integration and regressions. The stories were built one at a time: read the change as a whole. Look for a later story that broke an earlier one, shared code changed for one caller and wrong for another, two stories that did the same thing twice in different ways, leftovers of an abandoned approach, and existing features outside the stories that the change affects.',
  },
  {
    key: 'maintainability',
    focus: 'Maintainability. Can the next developer read and change this? Look for functions doing several jobs, deep nesting, copied logic, dead code and unused parameters, names that mislead, abstractions nobody needs yet, and work the story did not ask for. Report against the written rules of the project and of the Gemba convention skills; what is only your preference is a note.',
  },
  {
    key: 'tenant-data',
    layer: 'backend',
    model: 'opus',
    focus: 'Tenant isolation and data access. In a multi-tenant project: the tenant comes from the authenticated context, never from the request; every new entity is tenant-scoped; query filters are not bypassed; raw SQL, cache keys and file paths carry the tenant; another tenant\'s row answers not found; an isolation test covers each new entity and endpoint. If the project is not multi-tenant, say so and report on data access rules only.',
  },
  {
    key: 'schema-performance',
    layer: 'backend',
    focus: 'Schema, migrations and query performance. Is each migration safe on a table that already holds data (a required column with no default, a rename, a dropped column still read)? Indexes for the new queries, uniqueness enforced in the database, N+1 queries, unbounded lists with no paging, work done per row that could be one query. Load gemba-dotnet:database.',
  },
  {
    key: 'csharp',
    layer: 'backend',
    focus: 'C# language rules. Load gemba-dotnet:csharp-quality and review every changed .cs file against it: async and cancellation, nullability, enumeration, disposal, exceptions, money, time and strings, concurrency. Also report compiler warnings silenced and analyzer rules disabled without a reason.',
  },
  {
    key: 'typescript',
    layer: 'web',
    focus: 'TypeScript and React language rules. Load gemba-nextjs:typescript-quality and review every changed .ts and .tsx file against it: promises, type safety at the boundary, null and undefined, exhaustive unions, hooks and effects, immutability, money and dates. Also report lint rules disabled without a reason.',
  },
  {
    key: 'dart',
    layer: 'mobile',
    focus: 'Dart and Flutter language rules. Load gemba-flutter:dart-quality and review every changed .dart file against it: futures, BuildContext after an await, disposal, null safety and JSON parsing, enums from the API, state immutability, error handling, money and dates. Also report lints ignored without a reason.',
  },
  {
    key: 'ui-states',
    layer: 'client',
    focus: 'What the user sees. Every new screen and component handles loading, empty, error and success; a refresh does not blank a list; every user-facing string is translated in every locale the app ships; forms show validation and server errors; destructive actions are confirmed; controls are reachable by keyboard or screen reader. Load the UI skills of the stack (gemba-nextjs:ui-feedback, gemba-flutter:flutter-conventions).',
  },
]

// The lenses where one reader may miss, and a second one earns its cost: used only to reach the
// minimum. A further reader of a lens is keyed <lens>-<n>, from 2.
const SECOND_OPINIONS = ['correctness', 'security', 'failure-paths', 'acceptance', 'contract']
const baseKey = key => key.replace(/-\d+$/, '')

function applies(lens) {
  if (!lens.layer) return true
  if (lens.layer === 'client') return LAYERS.includes('web') || LAYERS.includes('mobile')

  return LAYERS.includes(lens.layer)
}

function chosenLenses() {
  if (ONLY.length > 0) {
    // A round after fixes: one reader per lens that raised a finding, whichever of its readers did.
    const wanted = new Set([...ONLY, REGRESSION].map(baseKey))

    return LENSES.filter(l => wanted.has(l.key))
  }
  const lenses = LENSES.filter(applies)
  for (let reader = 2; lenses.length < MIN && reader <= MAX_READERS_PER_LENS; reader++) {
    for (const key of SECOND_OPINIONS) {
      if (lenses.length >= MIN) break
      const first = LENSES.find(l => l.key === key)
      const other = first.model === 'opus' ? 'sonnet' : 'opus'
      // Readers of one lens alternate between the two models, so they do not share a blind spot.
      lenses.push({ ...first, key: `${key}-${reader}`, model: reader % 2 === 0 ? other : first.model || 'sonnet' })
    }
  }

  return lenses
}

const FINDINGS = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Two sentences: what you read and your judgment through this lens.' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Repository-relative path' },
          line: { type: 'integer' },
          severity: { type: 'string', enum: ['blocking', 'warning', 'note'] },
          claim: { type: 'string', description: 'One sentence: what is wrong' },
          rule: { type: 'string', description: 'The written rule broken (skill and rule, linter rule id, or CLAUDE.md), or "" when the finding is a failure scenario and no rule' },
          evidence: { type: 'string', description: 'The code you read that shows it, with line numbers' },
          failure_scenario: { type: 'string', description: 'A concrete sequence of events or inputs, then the wrong result' },
          fix: { type: 'string', description: 'The change that resolves it, in one or two sentences' },
        },
        required: ['file', 'severity', 'claim', 'rule', 'evidence', 'failure_scenario', 'fix'],
      },
    },
    dropped: { type: 'integer', description: 'How many further findings you left out because of the cap' },
  },
  required: ['summary', 'findings', 'dropped'],
}

const VERDICT = {
  type: 'object',
  properties: {
    confirmed: { type: 'boolean' },
    reason: { type: 'string', description: 'What you read in the code that confirms or refutes the claim' },
  },
  required: ['confirmed', 'reason'],
}

const SCOPE = [
  `The feature is defined in ${DIR}/feature.md, its stories and acceptance criteria in ${DIR}/stories.json, and its architecture plan in ${DIR}/plan.md.`,
  `The change under review is everything the feature added to the branch: see it with \`git diff "$(git merge-base HEAD '${BASE}')"\` and \`git status --short\` (untracked files are new). Read each changed file in full, not only the changed lines, and follow calls far enough to confirm a suspicion before reporting it.`,
  `The reports under ${DIR}/implement/ say what each implementer believes it built. They are claims to check against the code, not facts.`,
  'Do not modify any file.',
].join('\n')

function reviewPrompt(lens) {
  return [
    `You are one reviewer on a panel that reviews a whole feature before its pull request. Your lens: ${lens.focus}`,
    '',
    SCOPE,
    '',
    'Stay inside your lens. Other reviewers cover the rest; you do not see their findings and they do not see yours.',
    'Report only what you confirmed by reading the code. A finding is "blocking" in two cases only: you can give a concrete sequence of events that ends in wrong behaviour, or the code breaks a written rule that can be checked (a rule of a Gemba skill, a rule the project\'s linter or analyzer enforces, an explicit rule in a CLAUDE.md), which you name in "rule". Anything else, however strongly you would have written it differently, is a "warning" or a "note". A doubt you could not confirm is a "note".',
    `Give at most ${MAX_FINDINGS} findings, the most severe first, and say in "dropped" how many more you left out. An empty list is a valid answer.`,
  ].join('\n')
}

function verifyPrompt(finding) {
  return [
    'A reviewer reported the finding below as blocking. Your job is to try to refute it by reading the code yourself. Confirm it only if the failure scenario really happens as described, or the named rule really exists and is really broken at that place. If you are not sure after reading, set "confirmed" to false and say what is missing.',
    '',
    SCOPE,
    '',
    'The finding:',
    JSON.stringify(finding, null, 1),
  ].join('\n')
}

/** One reviewer; asked a second time when it returns nothing. */
async function review(lens) {
  const options = { label: `review:${lens.key}`, phase: 'Review', schema: FINDINGS, agentType: 'gemba-core:code-reviewer', ...(lens.model ? { model: lens.model } : {}) }
  const first = await agent(reviewPrompt(lens), options)
  if (first) return first

  return agent(`${reviewPrompt(lens)}\n\n(Second attempt: the first one returned no answer.)`, { ...options, label: `review:${lens.key} (again)` })
}

/** Two reviewers reporting the same place report the same defect: one finding, both lenses named. */
function merged(all) {
  const kept = []
  for (const finding of all) {
    const same = kept.find(k => k.file === finding.file && k.severity === finding.severity && Math.abs((k.line || 0) - (finding.line || 0)) <= 3)
    if (same) same.lenses.push(finding.lens)
    else kept.push({ ...finding, lenses: [finding.lens] })
  }

  return kept.map(({ lens, ...finding }, at) => ({ id: `F${at + 1}`, ...finding }))
}

phase('Review')
const lenses = chosenLenses()
log(`${lenses.length} reviewers: ${lenses.map(l => l.key).join(', ')}`)
// A barrier on purpose: findings are merged across every lens before any is verified.
const reviews = await parallel(lenses.map(lens => () => review(lens).then(result => ({ lens: lens.key, model: lens.model || 'agent default', result }))))
const answered = reviews.filter(Boolean).filter(r => r.result)
const missing = lenses.map(l => l.key).filter(key => !answered.some(r => r.lens === key))
if (missing.length > 0) log(`No answer from: ${missing.join(', ')}`)

const findings = merged(answered.flatMap(r => r.result.findings.map(f => ({ ...f, lens: r.lens }))))
const blocking = findings.filter(f => f.severity === 'blocking')
const toVerify = blocking.slice(0, MAX_VERIFIED)
if (blocking.length > toVerify.length) log(`${blocking.length - toVerify.length} blocking findings were not verified (cap of ${MAX_VERIFIED}); they are reported as unverified`)

phase('Verify')
const verdicts = await pipeline(toVerify, finding =>
  agent(verifyPrompt(finding), { label: `verify:${finding.id}`, phase: 'Verify', schema: VERDICT, agentType: 'gemba-core:code-reviewer', model: 'opus' }),
)
const judged = findings.map(finding => {
  const at = toVerify.indexOf(finding)
  if (finding.severity !== 'blocking') return { ...finding, verdict: 'not-checked', verdict_reason: '' }
  const verdict = at === -1 ? null : verdicts[at]
  if (!verdict) return { ...finding, verdict: 'unverified', verdict_reason: 'No verifier answered for this finding.' }

  return { ...finding, verdict: verdict.confirmed ? 'confirmed' : 'refuted', verdict_reason: verdict.reason }
})

const open = judged.filter(f => f.verdict === 'confirmed' || f.verdict === 'unverified')
const result = {
  version: 1,
  feature: DIR,
  base: BASE,
  reviewers: lenses.map(lens => {
    const one = answered.find(r => r.lens === lens.key)

    return { lens: lens.key, model: lens.model || 'agent default', answered: Boolean(one), summary: one ? one.result.summary : '', dropped: one ? one.result.dropped : 0 }
  }),
  findings: judged,
  // The orchestrator checks these against the lists above: a result that lost an entry on its way to disk is refused.
  counts: { reviewers: lenses.length, answered: answered.length, findings: judged.length, open: open.length },
}

phase('Report')
const text = JSON.stringify(result, null, 1)
await agent(
  [
    `Write the JSON document below to the file ${OUT}, creating its folder if needed. Write it exactly as given: do not reformat, shorten, correct or comment on it, and write nothing else to the file.`,
    'Then read the file back and check that it parses as JSON and that its "counts" object is the one given here. If it does not, write it again.',
    '',
    text,
  ].join('\n'),
  { label: 'write result', phase: 'Report', model: 'sonnet', effort: 'low' },
)

return { out: OUT, open: open.length, result }
