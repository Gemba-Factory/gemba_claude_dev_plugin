// The final review: what the gemba-core:panel-review workflow writes, read at the boundary,
// and the report made from it. Pure.

import { isRecord } from './feature'

export const PANEL_WORKFLOW = 'gemba-core:panel-review'

export type PanelVerdict = 'confirmed' | 'refuted' | 'unverified' | 'not-checked'

export type PanelFinding = {
  id: string
  file: string
  line: number | null
  severity: 'blocking' | 'warning' | 'note'
  claim: string
  rule: string
  failureScenario: string
  fix: string
  lenses: string[]
  verdict: PanelVerdict
  verdictReason: string
}

export type PanelReviewer = { lens: string; model: string; answered: boolean; summary: string }

export type PanelResult = { reviewers: PanelReviewer[]; findings: PanelFinding[] }

const SEVERITIES: readonly PanelFinding['severity'][] = ['blocking', 'warning', 'note']
const VERDICTS: readonly PanelVerdict[] = ['confirmed', 'refuted', 'unverified', 'not-checked']

/** Parses the workflow's result file; throws an Error naming the first problem. */
export function parsePanelResult(text: string): PanelResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('the result is not valid JSON')
  }
  if (!isRecord(raw) || !Array.isArray(raw.reviewers) || !Array.isArray(raw.findings)) throw new Error('the result needs "reviewers" and "findings" arrays')
  const reviewers = raw.reviewers.filter(isRecord).map(reviewerOf)
  const findings = raw.findings.filter(isRecord).map(findingOf)
  // The file went through an agent to reach the disk: an entry lost on the way must not pass as a clean review.
  const counts = isRecord(raw.counts) ? raw.counts : {}
  if (counts.reviewers !== reviewers.length || counts.findings !== findings.length) throw new Error('the result does not match its own counts: an entry was lost when it was written')
  if (counts.open !== openFindings({ reviewers, findings }).length) throw new Error('the result does not match its own count of open findings')

  return { reviewers, findings }
}

function reviewerOf(one: Record<string, unknown>): PanelReviewer {
  return { lens: text(one.lens), model: text(one.model), answered: one.answered === true, summary: text(one.summary) }
}

function findingOf(one: Record<string, unknown>): PanelFinding {
  const severity = SEVERITIES.includes(one.severity as PanelFinding['severity']) ? (one.severity as PanelFinding['severity']) : 'note'
  const verdict = VERDICTS.includes(one.verdict as PanelVerdict) ? (one.verdict as PanelVerdict) : 'unverified'

  return {
    id: text(one.id),
    file: text(one.file),
    line: typeof one.line === 'number' ? one.line : null,
    severity,
    claim: text(one.claim),
    rule: text(one.rule),
    failureScenario: text(one.failure_scenario),
    fix: text(one.fix),
    lenses: Array.isArray(one.lenses) ? one.lenses.filter((l): l is string => typeof l === 'string') : [],
    verdict,
    verdictReason: text(one.verdict_reason),
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** What still stands in the way: a blocking finding a verifier confirmed, or one nobody could check. */
export function openFindings(result: PanelResult): PanelFinding[] {
  return result.findings.filter(f => f.severity === 'blocking' && (f.verdict === 'confirmed' || f.verdict === 'unverified'))
}

/** The lenses to run again once the open findings are fixed. */
export function lensesToRerun(result: PanelResult): string[] {
  return [...new Set(openFindings(result).flatMap(f => f.lenses))]
}

export function reviewersMissing(result: PanelResult): string[] {
  return result.reviewers.filter(r => !r.answered).map(r => r.lens)
}

/** One sentence for the status, the Issue and the pull request. */
export function panelSummary(result: PanelResult): string {
  const open = openFindings(result).length
  const refuted = result.findings.filter(f => f.verdict === 'refuted').length
  const notes = result.findings.filter(f => f.severity !== 'blocking').length
  const verdict = open === 0 ? 'no blocking finding stands' : `${open} blocking finding${open === 1 ? '' : 's'} to fix`

  return `${result.reviewers.length} reviewers: ${verdict}, ${refuted} refuted by a verifier, ${notes} warnings and notes.`
}

/** The report a person and the fixing run read: open findings first, then the rest. */
export function renderPanelReport(result: PanelResult, round: number): string {
  const open = openFindings(result)
  const rest = result.findings.filter(f => !open.includes(f))

  return [
    `# Final review, round ${round}`,
    '',
    panelSummary(result),
    '',
    '## To fix',
    '',
    ...(open.length === 0 ? ['Nothing.'] : open.flatMap(findingLines)),
    '',
    '## Reviewers',
    '',
    ...result.reviewers.map(r => `- **${r.lens}** (${r.model})${r.answered ? `: ${oneLine(r.summary)}` : ': no answer'}`),
    '',
    '## Other findings',
    '',
    ...(rest.length === 0 ? ['None.'] : rest.flatMap(findingLines)),
    '',
  ].join('\n')
}

function findingLines(f: PanelFinding): string[] {
  const where = f.line === null ? f.file : `${f.file}:${f.line}`
  const status = f.severity === 'blocking' ? `blocking, ${f.verdict}` : f.severity

  return [
    `### ${f.id} · ${where} · ${status}`,
    '',
    oneLine(f.claim),
    '',
    ...(f.rule ? [`- Rule: ${oneLine(f.rule)}`] : []),
    `- What goes wrong: ${oneLine(f.failureScenario)}`,
    `- Fix: ${oneLine(f.fix)}`,
    `- Raised by: ${f.lenses.join(', ')}`,
    ...(f.verdictReason ? [`- Verifier: ${oneLine(f.verdictReason)}`] : []),
    '',
  ]
}

function oneLine(value: string): string {
  return value.replace(/\s*[\r\n]+\s*/g, ' ').trim()
}
