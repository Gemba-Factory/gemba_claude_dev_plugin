// The prompts the orchestrator gives each stage's agent, and the parser for the
// one-line verdict every agent ends with. Pure.

import type { FeatureState, Layer, PanelState, Stage, Story } from '../../types'
import { paths } from './feature'
import { safeRef } from './github'
import { runOrder } from './machine'
import type { StageResult } from './machine'
import { PANEL_WORKFLOW } from './panel'

const LAYERS: readonly Layer[] = ['backend', 'web', 'mobile']
type Check = 'review' | 'test'
export const IMPLEMENT_SKILL = 'gemba-core:implement-story'

export const LAYER_AGENTS: Readonly<Record<Layer, string>> = {
  backend: 'gemba-dotnet:backend-dev',
  web: 'gemba-nextjs:frontend-dev',
  mobile: 'gemba-flutter:flutter-dev',
}

export const STAGE_AGENTS: Partial<Readonly<Record<Stage, string>>> = {
  architect: 'gemba-core:architect',
  review: 'gemba-core:code-reviewer',
  test: 'gemba-core:test-runner',
}

/**
 * Who fixes what a round of the final review found. Findings span every layer and the contracts
 * between them, so one agent with the whole feature in view takes them all, with the skills of
 * the files it touches; the main conversation only runs the panel.
 */
export const PANEL_FIX_AGENT = 'general-purpose'

// The verdict wherever it sits on its line: agents wrap it in backticks, bold or a list item.
const RESULT_LINE = /GEMBA_RESULT\W{0,6}(\{.*\})/

/**
 * Said at the top of an agent's prompt: after a long piece of work the report takes over, and
 * the line asked for only at the end of the prompt is the first thing left out.
 */
const VERDICT_FIRST =
  'Your final message, the one handed back to the orchestrator, must end with the `GEMBA_RESULT:` line given at the end of this prompt. ' +
  'The orchestrator reads that line to continue: a report without it leaves the stage unfinished, whatever the work done.'

function contract(stage: Stage, token: string, extra = '', lead = 'End your answer with exactly one final line, and nothing after it:'): string {
  return [
    lead,
    `GEMBA_RESULT: {"run":"${token}","stage":"${stage}","ok":true,"summary":"<one sentence>"${extra}}`,
    'Copy "run" exactly. Set "ok" to false when the stage did not succeed, and say why in "summary".',
  ].join('\n')
}

function feedback(feature: FeatureState): string[] {
  if (!feature.rejectReason) return []
  const report = feature.failedReport ? [`The full report with every finding is in ${feature.failedReport}: read it before changing anything.`] : []

  return ['', `Feedback on the previous attempt, address it first: ${feature.rejectReason}`, ...report]
}

/** The feedback of a failed check, for an implementer: what to fix, and what to do when nothing is theirs to fix. */
function retryFeedback(feature: FeatureState): string[] {
  const lines = feedback(feature)

  return lines.length > 0 && feature.failedCheck !== null ? [...lines, NOTHING_TO_CHANGE] : lines
}

/** Where the implementers of this story and attempt left their reports, for whoever works next. */
function implementReports(feature: FeatureState, story: Story): string {
  const pattern = paths(feature.dir).implementReport(story.id, '*', feature.attempts)

  return `Reports of the layers already implemented in this attempt are saved as ${pattern}: read the ones that exist, they name the endpoints, contracts and whatever was left undone.`
}

/**
 * What an implementer runs before reporting. The whole suite is left out on purpose: run by each
 * implementer and again by each test stage, it took most of the time of a feature of many stories.
 */
const IMPLEMENT_CHECKS =
  "Before you report: build, apply the project's formatter to the files you changed (apply it, do not only verify it: spacing, import order and line endings are settled here, not found later by the test stage), " +
  "and run the tests you added or changed and the ones that exercise the code you changed, with the test runner's filter. " +
  "Do not run the whole suite, even where the project's CLAUDE.md lists it as part of done: the orchestrator runs it once, with the feature's last story."

/** Said to an implementer sent back by a check: a retry that has nothing to change must say so, not invent a change. */
const NOTHING_TO_CHANGE =
  'If, having read that report, you find nothing of yours to change (a finding belongs to another story or another layer, or is wrong), change no file and answer each finding in your report with what you read. ' +
  'The check is then asked to look at its findings again with your answer. Do not make a change only to have made one.'

const SCOPED_TESTS =
  "Run the tests this story added or changed and the ones that exercise the code it changed, with the test runner's filter (a class, a file, a name pattern). " +
  "Do not run the whole suite, even where the project's CLAUDE.md asks for it at each change: it runs once, with the feature's last story."

const LAYERS_ON_FAILURE =
  'When "ok" is false and only some layers need changes, add "layers" with those, from "backend", "web" and "mobile", so only they are redone.'

export const DEFINE_COMMAND = 'gemba-product:define-feature'

/** The arguments the define stage runs `/gemba-product:define-feature` with. */
export function defineArgs(feature: FeatureState): string {
  const reason = feature.rejectReason ? ` Revise it: ${feature.rejectReason}` : ''

  return (
    `${feature.slug} — write the definition to ${feature.dir}/feature.md ` +
    `and the stories to ${feature.dir}/stories.json.${reason}`
  )
}

export function architectPrompt(feature: FeatureState, token: string): string {
  const order = runOrder(feature.stories).map(s => s.id).join(', ')

  return [
    `Plan the architecture of the feature "${feature.title}" (${feature.slug}).`,
    VERDICT_FIRST,
    `Read the definition in ${feature.dir}/feature.md and the stories with their acceptance criteria in ${feature.dir}/stories.json.`,
    `The stories are implemented in this order, the order of stories.json with a story waiting only for the ones it depends on: ${order}.`,
    'Produce your plan in your usual template. In "Implementation order", key every step by story ID, cover every story and keep that order.',
    'The order is not yours to change: when a story needs another one first, name the missing dependency under "Open questions".',
    `When an acceptance criterion of a story can only be shown once a later story is built, say so in that story's step, as "<criterion> deferred to <story IDs>": the test stage reads it and does not count that criterion as missing a test.`,
    `Do not write any file: the orchestrator saves your answer as ${feature.dir}/plan.md.`,
    ...feedback(feature),
    '',
    contract('architect', token),
  ].join('\n')
}

export function implementPrompt(feature: FeatureState, story: Story, layer: Layer, token: string): string {
  return [
    `Implement story ${story.id} "${story.title}" of the feature ${feature.slug}, ${layer} layer only.`,
    VERDICT_FIRST,
    `Follow the ${IMPLEMENT_SKILL} skill. Read the plan in ${feature.dir}/plan.md and the story in ${feature.dir}/stories.json.`,
    implementReports(feature, story),
    'Acceptance criteria:',
    ...story.acceptance.map(ac => `- ${ac}`),
    '',
    'Implement only this story. Do not commit; leave the changes in the working tree for review.',
    IMPLEMENT_CHECKS,
    'Report which acceptance criteria are covered by tests.',
    ...retryFeedback(feature),
    '',
    contract('implement', token),
  ].join('\n')
}

/**
 * The implement stage run in the main conversation: one prompt for every layer still to do.
 * The conversation may take several turns; the stage ends with the answer that carries the line.
 */
export function mainImplementPrompt(feature: FeatureState, story: Story, layers: readonly Layer[], token: string): string {
  const scope = layers.length > 0 ? `these layers, in this order: ${layers.join(', ')}` : 'the layers the plan gives this story'

  return [
    `Implement story ${story.id} "${story.title}" of the feature ${feature.slug} in this conversation, without an implementation subagent.`,
    `Load the ${IMPLEMENT_SKILL} skill and follow it for ${scope}.`,
    `Read the plan in ${feature.dir}/plan.md and the story in ${feature.dir}/stories.json.`,
    implementReports(feature, story),
    'Acceptance criteria:',
    ...story.acceptance.map(ac => `- ${ac}`),
    '',
    'Implement only this story. Do not commit; leave the changes in the working tree for review.',
    IMPLEMENT_CHECKS,
    ...retryFeedback(feature),
    '',
    contract('implement', token, '', 'When the story is implemented, or you cannot finish it, end that answer with exactly one final line, and nothing after it:'),
    'Before that line, give the report the skill asks for; the orchestrator saves it for the reviewer.',
  ].join('\n')
}

export function reviewPrompt(feature: FeatureState, story: Story, token: string): string {
  const failed = feature.failedCheck
  if (failed?.stage === 'review' && failed.unchanged) return recheckPrompt(feature, story, 'review', token)
  const isRetry = failed?.stage === 'review' && feature.failedReport !== null
  const earlier = isRetry ? [`The review of the attempt before is ${feature.failedReport}: check first that each blocking finding in it is fixed.`] : []

  return [
    `Review the changes made for story ${story.id} "${story.title}" of the feature ${feature.slug}.`,
    VERDICT_FIRST,
    diffHint(feature),
    `Check them against the plan in ${feature.dir}/plan.md, the story's acceptance criteria in ${feature.dir}/stories.json and the conventions.`,
    implementReports(feature, story),
    ...earlier,
    'Set "ok" to false when there is any blocking finding.',
    '',
    contract('review', token),
    LAYERS_ON_FAILURE,
  ].join('\n')
}

/**
 * The test stage of a story. It runs the story's own tests: the whole suite runs once, with the
 * feature's last story. After a failed test it runs only what failed and what changed since, and
 * when the implementers changed nothing it only looks at its findings again.
 */
export function testPrompt(feature: FeatureState, story: Story, token: string): string {
  const failed = feature.failedCheck
  if (failed?.stage === 'test' && failed.unchanged) return recheckPrompt(feature, story, 'test', token)
  const isRetest = failed?.stage === 'test' && feature.failedReport !== null

  return [
    `Run the checks of story ${story.id} "${story.title}" of the feature ${feature.slug}: its tests, and the static checks (build warnings, linter, analyzer, formatter) on the files it changed.`,
    VERDICT_FIRST,
    `The implementers' reports are saved as ${paths(feature.dir).implementReports(story.id)}: read them, they name the files this story created and changed and the tests written for it.`,
    `Nothing is committed between two stories, so ${diffCommands(feature)} show the whole feature so far, not this story alone.`,
    ...(isRetest ? retestScope(feature, story) : testScope(feature, story)),
    `Map the results to the acceptance criteria in ${feature.dir}/stories.json. A criterion that ${feature.dir}/plan.md or the story's notes hand to another story is not a gap of this one: list it as deferred, with the story that closes it.`,
    'Set "ok" to false when a test fails, when a criterion of this story has no test and is not deferred, or when a static check reports a problem in a file the story changed.',
    '',
    contract('test', token),
    LAYERS_ON_FAILURE,
  ].join('\n')
}

/** What a first test run of a story covers: the story, or the whole feature when the story is its last. */
function testScope(feature: FeatureState, story: Story): string[] {
  const isLast = feature.stories.every(s => s.id === story.id || s.status === 'done')
  if (!isLast) return [SCOPED_TESTS]
  const layers = LAYERS.filter(l => feature.stories.some(s => s.layers.includes(l)))
  const suites = layers.length > 0 ? `every test suite of the layers the feature touches (${layers.join(', ')})` : 'every test suite of the apps the feature touches'

  return [
    `This is the feature's last story, so the whole feature is checked here: run ${suites} in full, once. A failing test of an earlier story fails this stage like one of this story.`,
    'Start a suite that takes more than a few minutes in the background and wait for its completion notice, running the other checks meanwhile.',
  ]
}

/** After a failed test and a retry that changed files: what failed, and what changed since. */
function retestScope(feature: FeatureState, story: Story): string[] {
  const changed = paths(feature.dir).implementReport(story.id, '*', feature.attempts)

  return [
    `This is attempt ${feature.attempts + 1}. The test stage failed the attempt before; its report is ${feature.failedReport}: read it first, it says what passed and what failed.`,
    `Run again only what failed there, and the tests and static checks of the files changed since: the implement reports of this attempt (${changed}) name them.`,
    'What passed there and was not touched since stands: do not run it again, and say in your report that it stands from the earlier run.',
  ]
}

/**
 * Asked of a check whose findings the implementers answered without changing a file: there is
 * nothing new to read or run, only the findings to look at again. One that stands opens the gate.
 */
function recheckPrompt(feature: FeatureState, story: Story, stage: Check, token: string): string {
  const answers = paths(feature.dir).implementReport(story.id, '*', feature.attempts)

  return [
    `Look again at the findings that failed the ${stage} of story ${story.id} "${story.title}" of the feature ${feature.slug}.`,
    VERDICT_FIRST,
    `The ${stage} report is ${feature.failedReport ?? 'the last one saved for this story'}. The implementers then changed no file, and answer its findings in ${answers}.`,
    `Read both, with the plan in ${feature.dir}/plan.md and the story in ${feature.dir}/stories.json.`,
    "For each finding that failed the stage, decide whether it stands. Withdraw a finding that asks for what the plan or the story's notes hand to another story, and one their answer refutes once you have read the code. Any other finding stands.",
    'The code is as that report saw it: do not run again what it ran, and do not look for new findings. Run a check only when a finding cannot be settled without it.',
    'Set "ok" to true when no finding that failed the stage stands, and name each one you withdraw with the reason. Set "ok" to false when one stands: the story then waits for a person to decide.',
    '',
    contract(stage, token),
  ].join('\n')
}

/**
 * What the main conversation is asked for a round of the final review: to run the workflow and
 * nothing more. The orchestrator reads the result file the workflow writes.
 */
export function panelPrompt(feature: FeatureState, panel: PanelState, reviewers: number): string {
  const out = paths(feature.dir).panelResult(panel.round)
  const layers = LAYERS.filter(l => feature.stories.some(s => s.layers.includes(l)))
  // Every round runs every lens, a round after fixes too: a fix can break what an earlier round passed.
  const args = { dir: feature.dir, base: safeRef(feature.baseRef), layers, min: reviewers, out }
  const scope = `${reviewers} or more independent reviewers each read the whole feature diff through one lens.`

  return [
    `Run round ${panel.round} of the final review of the feature "${feature.title}" (${feature.slug}).`,
    `Start the saved workflow /${PANEL_WORKFLOW} with the Workflow tool, and give it exactly these args as a JSON object:`,
    JSON.stringify(args),
    `${scope} Every blocking finding is checked by a verifier, and the result is written to ${out}.`,
    'Do not review the code yourself and do not fix anything the review finds: the orchestrator reads the result file and decides what follows.',
    `When the workflow has completed, check that ${out} exists. If it does not, write the "result" object the workflow returned to that file as JSON, unchanged. Then say in one sentence that the round is done.`,
  ].join('\n')
}

/** Asked once when the result file cannot be read: the conversation still holds what the workflow returned. */
export function panelRewritePrompt(file: string, reason: string): string {
  return `The final review's result file ${file} cannot be read: ${reason}. Write the "result" object the workflow returned to that file again as JSON, unchanged and complete, then say in one sentence that it is written.`
}

/**
 * The fixing run after a round with findings: a subagent, across every layer. The whole panel
 * reads the feature again after it, so what it breaks is found in the next round.
 */
export function panelFixPrompt(feature: FeatureState, panel: PanelState, token: string): string {
  const files = paths(feature.dir)
  const report = files.panelReport(panel.round)
  const earlier = panel.round > 1 ? [`Earlier rounds and the fixes made after them are in ${files.panelReport(panel.round - 1)} and ${files.panelFix(panel.round - 1)} (and the files of the rounds before): do not undo a fix made there, and do not reintroduce a finding it closed.`] : []

  return [
    `Round ${panel.round} of the final review of the feature "${feature.title}" (${feature.slug}) left blocking findings. Fix every one of them.`,
    VERDICT_FIRST,
    `Read ${report} first: its "To fix" section lists each finding with its file and line, the rule or the failure scenario, and a suggested fix.`,
    ...earlier,
    diffHint(feature),
    `Read the plan in ${feature.dir}/plan.md and the stories in ${feature.dir}/stories.json for what the feature must do.`,
    `Load the ${IMPLEMENT_SKILL} skill and the stack skills of the files you touch (the conventions and language-quality skills of their stack), and follow them. Fix every finding of the "To fix" section. Leave the warnings and notes, unless one is a one-line change in a file you are already editing.`,
    'Fix the cause, not the symptom the finding names: look for the same mistake elsewhere in the feature and fix it there too. Keep each change to what the finding needs.',
    'When you judge a finding wrong after reading the code, do not change the code for it: say so in your report, with what you read.',
    "Do not commit; leave the changes in the working tree. Build, apply the project's formatter to the files you changed, and run the tests that exercise the code you changed, with the test runner's filter.",
    'After your fixes the whole panel of reviewers reads the feature again, every lens: a fix that breaks something else is found there.',
    ...feedback(feature),
    '',
    contract('panel', token, '', 'When the findings are fixed, or you cannot finish, end your answer with exactly one final line, and nothing after it:'),
    'Before that line, list each finding by its id with what you changed, or why you changed nothing for it; the orchestrator saves it for the next round.',
  ].join('\n')
}

function diffHint(feature: FeatureState): string {
  return `See the changes with ${diffCommands(feature)} (untracked files are new).`
}

function diffCommands(feature: FeatureState): string {
  const base = safeRef(feature.baseRef)

  return `\`git diff "$(git merge-base HEAD '${base}')"\` and \`git status --short\``
}

/**
 * What an agent that left the verdict line out, or wrote one that cannot be read, is sent:
 * its report is already kept, so only the line is asked for.
 */
export function reaskPrompt(stage: Stage, token: string): string {
  const lead =
    'Your report was received, but it does not end with a readable GEMBA_RESULT line, so the orchestrator cannot continue. ' +
    'If the work is finished, do not redo it or repeat the report: reply with this one line and nothing else, filled in for the work you reported. ' +
    'If it is not finished, finish it and end your report with the line:'
  const layers = stage === 'review' || stage === 'test' ? [LAYERS_ON_FAILURE] : []

  return [contract(stage, token, '', lead), 'Keep it on a single line of valid JSON, with no backticks around it.', ...layers].join('\n')
}

/** The last line of an answer that carries a GEMBA_RESULT object, well-formed or not. */
export function resultLine(answer: string): string | null {
  return (
    answer
      .split(/\r?\n/)
      .reverse()
      .find(l => RESULT_LINE.test(l)) ?? null
  )
}

/** Reads the last GEMBA_RESULT line of an agent's answer; null when there is none or it is malformed. */
export function parseResult(answer: string): StageResult | null {
  const json = resultLine(answer)?.match(RESULT_LINE)?.[1]
  if (json === undefined) return null
  try {
    const raw: unknown = JSON.parse(json)
    if (typeof raw !== 'object' || raw === null) return null
    const { ok, summary, run, stage, layers } = raw as Record<string, unknown>
    if (typeof ok !== 'boolean') return null
    const redo = Array.isArray(layers) ? LAYERS.filter(l => layers.includes(l)) : []

    return {
      ok,
      summary: typeof summary === 'string' ? summary.slice(0, 500) : '',
      ...(typeof run === 'string' ? { run } : {}),
      ...(typeof stage === 'string' ? { stage } : {}),
      ...(redo.length > 0 ? { layers: redo } : {}),
    }
  } catch {
    return null
  }
}

/** The answer without its GEMBA_RESULT line: what is saved as plan.md or a report. */
export function stripResult(answer: string): string {
  return answer
    .split(/\r?\n/)
    .filter(l => !RESULT_LINE.test(l))
    .join('\n')
    .trimEnd()
    .concat('\n')
}

const SECRETS: readonly [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted private key]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[redacted token]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[redacted key]'],
  [/\bxox[abpors]-[A-Za-z0-9-]{10,}/g, '[redacted token]'],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, '[redacted key]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[redacted jwt]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)[^@\s]+@/gi, '$1[redacted]@'],
  [/(\b(?:password|passwd|pwd|secret|token|api[_-]?key|client[_-]?secret)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s;,]+)/gi, '$1[redacted]'],
]

/** Masks common secret shapes (keys, tokens, passwords, credentials in URLs) before text leaves the repo. */
export function redact(text: string): string {
  return SECRETS.reduce((out, [pattern, mask]) => out.replace(pattern, mask), text)
}
