// The Gemba pane: a second view of the session state, never a prerequisite.
// It only reads atoms; the buttons call the same code as the /gemba commands.
//
// Top to bottom it answers, in this order: which feature, where in the flow, what is
// happening and what to do about it, then the stories and the last verdict.

import type { EngineInterface, RenderChildren, RenderInput } from 'claude-code'

import type { FeatureState, SessionEntry, Stage, Story, TeamFeature } from '../../types'
import { age, runCommand } from './commands'
import { makeCtx } from './driver'
import { MAX_RETRIES, STAGES, activeLayers, isStoryStage, panelOf, runOrder } from './machine'
import { isStale } from './sessions'
import { getFeature, getNotice, getSessions, getTeam } from './state'
import type { Settings } from './state'

const STORY_MARK: Record<Story['status'], { glyph: string; color: string; label: string }> = {
  todo: { glyph: '○', color: 'inactive', label: '' },
  'in-progress': { glyph: '▶', color: 'warning', label: 'in progress' },
  'in-review': { glyph: '◆', color: 'suggestion', label: 'in review' },
  done: { glyph: '✓', color: 'success', label: '' },
  blocked: { glyph: '✗', color: 'error', label: 'blocked' },
}

const BAR_WIDTH = 20
const SUMMARY_MAX = 180

export async function renderPane($: EngineInterface, e: RenderInput<'Pane'>, settings: Settings) {
  const ui = $.ui.resolve(e)
  const { Box, Text } = ui
  const [feature, sessions, team, notice, now] = await Promise.all([
    getFeature($),
    getSessions($),
    getTeam($),
    getNotice($),
    $.clock.now(),
  ])
  const act = (args: string) => () => {
    void runFromPane($, settings, args)
      .then(text => $.ui.toast(text))
      .catch(error => $.ui.log(`gemba: ${String(error)}`))
  }

  return (
    <Box flexDirection="column" gap={1}>
      {feature === null ? (
        <Text dimColor>No feature bound. Run /gemba start &lt;slug&gt;.</Text>
      ) : (
        featureBlock(ui, feature, act, now)
      )}
      {notice !== null && <Text color="warning">! {notice}</Text>}
      {peersBlock(ui, sessions, now)}
      {teamBlock(ui, team, now, feature?.slug ?? null)}
    </Box>
  )
}

async function runFromPane($: EngineInterface, settings: Settings, args: string): Promise<string> {
  return runCommand($, await makeCtx($, settings), args)
}

type Ui = ReturnType<EngineInterface['ui']['resolve']>
type Act = (args: string) => () => void

function featureBlock(ui: Ui, feature: FeatureState, act: Act, now: number) {
  const { Box, Text } = ui
  const issue = feature.issue === null ? '' : ` · Issue #${feature.issue}`

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column">
        <Text bold>{feature.title}</Text>
        <Text dimColor>
          {feature.slug} · {feature.branch ?? 'no branch'}
          {issue}
        </Text>
      </Box>
      <Box flexDirection="column">
        {stageStrip(ui, feature)}
        {storyLine(ui, feature)}
      </Box>
      {statusCard(ui, feature, act, now)}
      {storiesBlock(ui, feature)}
      {verdictBlock(ui, feature)}
      {exceptionsBlock(ui, feature)}
    </Box>
  )
}

/** The flow as a row: passed stages ticked, the current one marked by its state, the rest dimmed. */
function stageStrip(ui: Ui, feature: FeatureState) {
  const { Box, Text } = ui
  const at = STAGES.indexOf(feature.stage)
  const shown = STAGES.filter(s => s !== 'done')
  if (feature.stage === 'done') {
    return (
      <Text color="success" bold>
        ✓ every stage done
      </Text>
    )
  }

  return (
    <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
      {shown.map((stage, i) => {
        if (i < at) return <Text color="success">✓ {stage}</Text>
        if (i > at) return <Text dimColor>· {stage}</Text>

        return (
          <Text bold color={currentColor(feature)}>
            {currentGlyph(feature)} {stage}
          </Text>
        )
      })}
    </Box>
  )
}

function currentGlyph(feature: FeatureState): string {
  if (feature.gate !== null) return '⏸'
  if (feature.status === 'failed') return '✗'

  return feature.status === 'running' ? '●' : '▶'
}

function currentColor(feature: FeatureState): string {
  if (feature.gate !== null) return 'warning'
  if (feature.status === 'failed') return 'error'

  return feature.status === 'running' ? 'suggestion' : 'text'
}

/** Under the strip, for a story stage: which story, which layer of it, which attempt. */
function storyLine(ui: Ui, feature: FeatureState) {
  const { Text } = ui
  if (feature.stage === 'panel') {
    const panel = panelOf(feature)

    return (
      <Text dimColor>
        whole feature · round {panel.round} · {panel.phase === 'fix' ? 'fixing the findings' : 'panel of reviewers'}
      </Text>
    )
  }
  if (!isStoryStage(feature.stage) || feature.currentStory === null) return null
  const layers = activeLayers(feature)
  const layer = feature.stage === 'implement' && layers.length > 0 ? ` · ${layers[feature.layerIdx] ?? layers[0]} (${Math.min(feature.layerIdx + 1, layers.length)}/${layers.length})` : ''
  const attempt = feature.attempts > 0 ? ` · attempt ${feature.attempts + 1} of ${MAX_RETRIES + 1}` : ''

  return (
    <Text dimColor>
      {feature.currentStory}
      {layer}
      {attempt}
    </Text>
  )
}

/** What is happening now and the one thing to do about it, in a frame coloured by the state. */
function statusCard(ui: Ui, feature: FeatureState, act: Act, now: number) {
  const { Box, Text, Button, Input } = ui
  const card = (color: string, children: RenderChildren) => (
    <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={1}>
      {children}
    </Box>
  )
  if (feature.gate !== null) {
    const failed = feature.gateReason === 'failed'

    return card(failed ? 'error' : 'warning', [
      <Text bold color={failed ? 'error' : 'warning'}>
        ⏸ Your approval is needed: {feature.gate}
      </Text>,
      <Text wrap="wrap">{gateHint(feature)}</Text>,
      failed ? (
        <Button key="approve" label="Accept anyway (checks failed)" variant="secondary" onPress={act('approve --override')} />
      ) : (
        <Button key="approve" label={`Approve ${feature.gate}`} variant="primary" onPress={act('approve')} />
      ),
      <Input key="reject" label="Or send it back" placeholder="what must change" submitLabel="Reject" onSubmit={reason => act(`reject ${reason}`)()} />,
    ])
  }
  if (feature.stage === 'done') {
    return card('success', [
      <Text bold color="success">
        ✓ Feature done
      </Text>,
    ])
  }
  if (feature.status === 'failed') {
    return card('error', [
      <Text bold color="error">
        ✗ {feature.stage} failed
      </Text>,
      <Text wrap="wrap">{feature.failure ?? 'No reason was recorded.'}</Text>,
      <Button key="next" label={`Retry ${feature.stage}`} variant="primary" onPress={act('next --retry')} />,
    ])
  }
  if (feature.status === 'running') {
    const where = feature.running?.inMain || feature.stage === 'define' ? 'in this conversation' : 'in a subagent'
    const since = feature.running ? ` · started ${age(feature.running.startedAt, now)}` : ''

    return card('suggestion', [
      <Text bold color="suggestion">
        ● {feature.stage} is running
      </Text>,
      <Text dimColor wrap="wrap">
        {where}
        {since}
      </Text>,
      <Button key="next" label={`Restart ${feature.stage}`} variant="secondary" onPress={act('next --retry')} />,
    ])
  }

  return card('inactive', [
    <Text bold>▶ Ready: {feature.stage}</Text>,
    <Text dimColor wrap="wrap">
      {readyHint(feature)}
    </Text>,
    <Button key="next" label={`Run ${feature.stage}`} variant="primary" onPress={act('next')} />,
  ])
}

function gateHint(feature: FeatureState): string {
  if (feature.gate === 'definition') return 'Read feature.md and stories.json, then approve to plan the architecture.'
  if (feature.gate === 'plan') return 'Read plan.md, then approve to start implementing the stories.'
  if (feature.gate === 'panel') {
    return `The final review still has blocking findings that its fixes did not resolve (${feature.panel?.summary ?? 'see the report'}). Reject it with a reason for another round of fixes, or accept the feature with them listed in the pull request.`
  }
  const story = feature.currentStory ?? 'The story'

  return feature.gateReason === 'failed'
    ? `${story} failed its checks after every retry. Reject it with a reason to try again, or accept it as it is.`
    : `${story} passed review and test. Approve to move on.`
}

function readyHint(feature: FeatureState): string {
  const hints: Partial<Record<Stage, string>> = {
    define: 'Writes the definition and the stories with you, in this conversation.',
    architect: 'Plans the architecture from the stories.',
    panel: 'Every story is done. A panel of reviewers now reads the whole feature, in this conversation.',
    pr: 'Every story is done. Commit the changes; this then pushes the branch and opens the pull request.',
  }
  if (feature.currentStory !== null) return `Next: ${feature.currentStory}. The stories after it follow on their own.`

  return hints[feature.stage] ?? 'Picks the next story that is ready.'
}

/** Progress first, then the stories in the order they are built, each marked by its status. */
function storiesBlock(ui: Ui, feature: FeatureState) {
  const { Box, Text } = ui
  if (feature.stories.length === 0) return null
  const done = feature.stories.filter(s => s.status === 'done').length
  const filled = Math.round((done / feature.stories.length) * BAR_WIDTH)
  const stories = runOrder(feature.stories)

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" columnGap={1}>
        <Text bold>Stories</Text>
        <Text color="success">{'█'.repeat(filled)}</Text>
        <Text dimColor>{'░'.repeat(BAR_WIDTH - filled)}</Text>
        <Text dimColor>
          {done}/{feature.stories.length} done
        </Text>
      </Box>
      {stories.map((s, at) => storyRow(ui, s, at + 1, s.id === feature.currentStory))}
    </Box>
  )
}

function storyRow(ui: Ui, story: Story, position: number, isCurrent: boolean) {
  const { Box, Text } = ui
  const mark = STORY_MARK[story.status]
  const tail = [mark.label, story.holder ? `held by ${story.holder}` : ''].filter(Boolean).join(' · ')

  return (
    <Box flexDirection="row" columnGap={1}>
      <Text color={mark.color}>{mark.glyph}</Text>
      <Text bold={isCurrent} dimColor={story.status === 'done'} wrap="truncate-end">
        {position}. {story.id} {story.title}
        {tail ? ` · ${tail}` : ''}
      </Text>
    </Box>
  )
}

function verdictBlock(ui: Ui, feature: FeatureState) {
  const { Box, Text } = ui
  const verdict = feature.lastVerdict
  if (verdict === null) return null
  const summary = verdict.summary.length > SUMMARY_MAX ? `${verdict.summary.slice(0, SUMMARY_MAX)}…` : verdict.summary

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" columnGap={1}>
        <Text bold>Last result</Text>
        <Text color={verdict.ok ? 'success' : 'error'}>
          {verdict.ok ? '✓' : '✗'} {verdict.stage}
          {verdict.storyId ? ` of ${verdict.storyId}` : ''}
        </Text>
      </Box>
      {summary !== '' && (
        <Text dimColor wrap="wrap">
          {summary}
        </Text>
      )}
    </Box>
  )
}

/** Checks the flow did not see pass: the same list the pull request will carry. */
function exceptionsBlock(ui: Ui, feature: FeatureState) {
  const { Box, Text } = ui
  if (feature.exceptions.length === 0) return null

  return (
    <Box flexDirection="column">
      <Text bold color="warning">
        Not verified by the flow
      </Text>
      {feature.exceptions.map(x => (
        <Text color="warning" wrap="wrap">
          ! {x.storyId} {x.kind === 'override' ? `accepted with a failed ${x.stage}` : `${x.stage} marked done by hand`}
        </Text>
      ))}
    </Box>
  )
}

function peersBlock(ui: Ui, sessions: SessionEntry[], now: number) {
  const { Box, Text } = ui
  if (sessions.length === 0) return null

  return (
    <Box flexDirection="column">
      <Text bold>Other sessions here</Text>
      {sessions.map(p => (
        <Text dimColor={isStale(p, now)} wrap="truncate-end">
          {p.sessionId.slice(0, 8)} {p.feature ?? '(no feature)'} {p.stage ?? ''}
          {p.story ? ` ${p.story}` : ''} · {age(p.updatedAt, now)}
        </Text>
      ))}
    </Box>
  )
}

function teamBlock(ui: Ui, team: TeamFeature[], now: number, bound: string | null) {
  const { Box, Text } = ui
  const others = team.filter(t => t.slug !== bound)
  if (others.length === 0) return null

  return (
    <Box flexDirection="column">
      <Text bold>Team</Text>
      {others.map(t => (
        <Text wrap="truncate-end">
          #{t.issue} {t.slug} {t.stage ?? '?'}
          {t.gate ? ` ⏸ ${t.gate}` : ''} · {t.assignee ?? 'unassigned'} · {age(t.updatedAt, now)}
        </Text>
      ))}
    </Box>
  )
}
