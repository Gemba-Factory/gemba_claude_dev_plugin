// The prompts the orchestrator gives each stage's agent, and the parser for the
// one-line verdict every agent ends with. Pure.

import type { FeatureState, Layer, Stage, Story } from '../../types'
import { paths } from './feature'
import { safeRef } from './github'
import type { StageResult } from './machine'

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

const RESULT_LINE = /^\s*GEMBA_RESULT:\s*(\{.*\})\s*$/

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
  return [
    `Plan the architecture of the feature "${feature.title}" (${feature.slug}).`,
    `Read the definition in ${feature.dir}/feature.md and the stories with their acceptance criteria in ${feature.dir}/stories.json.`,
    'Produce your plan in your usual template. In "Implementation order", key every step by story ID and cover every story.',
    `Do not write any file: the orchestrator saves your answer as ${feature.dir}/plan.md.`,
    ...feedback(feature),
    '',
    contract('architect', token, ',"order":["<story ID>", "..."]'),
    'List every story ID in "order", in the order they should be implemented.',
  ].join('\n')
}

export function implementPrompt(feature: FeatureState, story: Story, layer: Layer, token: string): string {
  return [
    `Implement story ${story.id} "${story.title}" of the feature ${feature.slug}, ${layer} layer only.`,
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
    `Run the tests affected by story ${story.id} "${story.title}" of the feature ${feature.slug}.`,
    diffHint(feature),
    `Map the results to the acceptance criteria in ${feature.dir}/stories.json.`,
    'Set "ok" to false when a test fails or an acceptance criterion has no test.',
    '',
    contract('test', token),
    LAYERS_ON_FAILURE,
  ].join('\n')
}

function diffHint(feature: FeatureState): string {
  const base = safeRef(feature.baseRef)

  return `See the changes with \`git diff "$(git merge-base HEAD '${base}')"\` and \`git status --short\` (untracked files are new).`
}

/** The last line of an answer that starts with GEMBA_RESULT:, well-formed or not. */
export function resultLine(answer: string): string | null {
  return (
    answer
      .split(/\r?\n/)
      .reverse()
      .find(l => /^\s*GEMBA_RESULT:/.test(l)) ?? null
  )
}

/** Reads the last GEMBA_RESULT line of an agent's answer; null when there is none or it is malformed. */
export function parseResult(answer: string): StageResult | null {
  const json = resultLine(answer)?.match(RESULT_LINE)?.[1]
  if (json === undefined) return null
  try {
    const raw: unknown = JSON.parse(json)
    if (typeof raw !== 'object' || raw === null) return null
    const { ok, summary, order, run, stage, layers } = raw as Record<string, unknown>
    if (typeof ok !== 'boolean') return null
    const ids = Array.isArray(order) ? order.filter((o): o is string => typeof o === 'string') : undefined
    const redo = Array.isArray(layers) ? LAYERS.filter(l => layers.includes(l)) : []

    return {
      ok,
      summary: typeof summary === 'string' ? summary.slice(0, 500) : '',
      ...(ids ? { order: ids } : {}),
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
