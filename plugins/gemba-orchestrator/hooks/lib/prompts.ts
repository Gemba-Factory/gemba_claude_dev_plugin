// The prompts the orchestrator gives each stage's agent, and the parser for the
// one-line verdict every agent ends with. Pure.

import type { FeatureState, Layer, PanelState, Stage, Story } from '../../types'
import { paths } from './feature'
import { safeRef } from './github'
import { runOrder } from './machine'
import type { StageResult } from './machine'
import { PANEL_WORKFLOW } from './panel'

const LAYERS: readonly Layer[] = ['backend', 'web', 'mobile']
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

/** Where the implementers of this story and attempt left their reports, for whoever works next. */
function implementReports(feature: FeatureState, story: Story): string {
  const pattern = paths(feature.dir).implementReport(story.id, '*', feature.attempts)

  return `Reports of the layers already implemented in this attempt are saved as ${pattern}: read the ones that exist, they name the endpoints, contracts and whatever was left undone.`
}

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
    'Report which acceptance criteria are covered by tests.',
    ...feedback(feature),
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
    ...feedback(feature),
    '',
    contract('implement', token, '', 'When the story is implemented, or you cannot finish it, end that answer with exactly one final line, and nothing after it:'),
    'Before that line, give the report the skill asks for; the orchestrator saves it for the reviewer.',
  ].join('\n')
}

export function reviewPrompt(feature: FeatureState, story: Story, token: string): string {
  return [
    `Review the changes made for story ${story.id} "${story.title}" of the feature ${feature.slug}.`,
    VERDICT_FIRST,
    diffHint(feature),
    `Check them against the plan in ${feature.dir}/plan.md, the story's acceptance criteria in ${feature.dir}/stories.json and the conventions.`,
    implementReports(feature, story),
    'Set "ok" to false when there is any blocking finding.',
    '',
    contract('review', token),
    LAYERS_ON_FAILURE,
  ].join('\n')
}

export function testPrompt(feature: FeatureState, story: Story, token: string): string {
  return [
    `Run the tests affected by story ${story.id} "${story.title}" of the feature ${feature.slug}, and the static checks (build warnings, linter, analyzer) of the layers it touches.`,
    VERDICT_FIRST,
    diffHint(feature),
    `Map the results to the acceptance criteria in ${feature.dir}/stories.json.`,
    'Set "ok" to false when a test fails, an acceptance criterion has no test, or a static check reports a problem in a file the story changed.',
    '',
    contract('test', token),
    LAYERS_ON_FAILURE,
  ].join('\n')
}

/**
 * What the main conversation is asked for a round of the final review: to run the workflow and
 * nothing more. The orchestrator reads the result file the workflow writes.
 */
export function panelPrompt(feature: FeatureState, panel: PanelState, reviewers: number): string {
  const out = paths(feature.dir).panelResult(panel.round)
  const layers = LAYERS.filter(l => feature.stories.some(s => s.layers.includes(l)))
  const only = panel.rerun.length > 0 ? { only: panel.rerun } : {}
  const args = { dir: feature.dir, base: safeRef(feature.baseRef), layers, min: reviewers, out, ...only }
  const scope = panel.rerun.length > 0 ? 'Only the lenses whose findings stood after the last round run again, with the regression lens.' : `${reviewers} or more independent reviewers each read the whole feature diff through one lens.`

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

/** The fixing run after a round with findings, in the main conversation, across every layer. */
export function panelFixPrompt(feature: FeatureState, panel: PanelState, token: string): string {
  const report = paths(feature.dir).panelReport(panel.round)

  return [
    `Round ${panel.round} of the final review of the feature ${feature.slug} left blocking findings. Fix them in this conversation, without an implementation subagent.`,
    `Read ${report} first: its "To fix" section lists each finding with its file and line, the rule or the failure scenario, and a suggested fix.`,
    `Load the ${IMPLEMENT_SKILL} skill and the stack skills of the files you touch, and follow them. Fix every finding of that section. Leave the warnings and notes, unless one is a one-line change in a file you are already editing.`,
    'When you judge a finding wrong after reading the code, do not change the code for it: say so in your report, with what you read.',
    'Do not commit; leave the changes in the working tree. Run the checks of each layer you touched.',
    ...feedback(feature),
    '',
    contract('panel', token, '', 'When the findings are fixed, or you cannot finish, end that answer with exactly one final line, and nothing after it:'),
    'Before that line, list each finding by its id with what you changed; the orchestrator saves it for the next round.',
  ].join('\n')
}

function diffHint(feature: FeatureState): string {
  const base = safeRef(feature.baseRef)

  return `See the changes with \`git diff "$(git merge-base HEAD '${base}')"\` and \`git status --short\` (untracked files are new).`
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
