// `/gemba start <slug>`: binds the session to a feature, creating or loading its
// folder, its local state and (with GitHub sync on) its Issue.

import type { EngineInterface } from 'claude-code'

import type { FeatureState } from '../../types'
import { nowIso, publish, save, storeKey } from './driver'
import type { Ctx } from './driver'
import { featureDir, featureStub, isValidSlug, paths, readStoriesIfDefined } from './feature'
import { applyRemote, createIssue, findIssue, formatBody, git, isAuthenticated, isRemoteAhead, login, readIssue, safeRef, toRemote } from './github'
import { advanceStory, newFeature, runOrder } from './machine'
import { notifyPeers } from './sessions'
import { getFeature, setNotice, setPaneOpen } from './state'

export async function startFeature($: EngineInterface, ctx: Ctx, slug: string): Promise<string> {
  if (!isValidSlug(slug)) return 'Usage: /gemba start <slug>, the slug in lowercase letters, digits and hyphens.'
  const root = (await $.session.repo())?.root ?? (await $.session.cwd())
  const dir = featureDir(root, ctx.settings.featuresDir, slug)
  const bound = await getFeature($)
  if (bound !== null && bound.slug !== slug && bound.status === 'running') {
    return `This session is running ${bound.stage} of ${bound.slug}; wait for it or /gemba stop first.`
  }
  const feature = bound?.slug === slug ? bound : await loadOrCreate($, ctx, slug, root, dir)
  const located = await withBranch($, feature)
  const warnings: string[] = []
  const synced = ctx.settings.githubSync ? await connectIssue($, ctx, located, warnings) : located
  if (synced.branch === null || ['main', 'master'].includes(synced.branch)) {
    warnings.push(`You are on ${synced.branch ?? 'no branch'}: create a feature branch before implementing.`)
  }
  await save($, ctx, synced)
  await publish($, ctx, synced, synced, null)
  await notifyPeers($, ctx.self, synced, null).catch(() => undefined)
  await setNotice($, warnings.length ? warnings.join(' ') : null)
  const opened = await $.ui.open({ id: 'gemba', title: 'Gemba' }).catch(() => null)
  if (opened?.isPlaced) await setPaneOpen($, true)

  return [`Bound to ${slug} (${dir}).`, nextHint(synced), ...warnings].join('\n')
}

async function loadOrCreate($: EngineInterface, ctx: Ctx, slug: string, root: string, dir: string): Promise<FeatureState> {
  const fresh = newFeature(slug, root, dir, await nowIso($))
  const stored = await $.store.get(storeKey(fresh))
  // Over a fresh state, so a feature stored by an earlier version gets the fields added since.
  if (isFeature(stored)) return { ...fresh, ...stored, root, dir }
  const parsed = await readStoriesIfDefined($, dir).catch(() => null)
  if (parsed === null) {
    if (!(await $.fs.exists(paths(dir).feature))) await $.fs.write(paths(dir).feature, featureStub(slug))

    return fresh
  }
  // Stories without a plan are ready to be planned; with one, the first story not done is next.
  const defined: FeatureState = { ...fresh, prefix: parsed.prefix, title: parsed.title || slug, issue: parsed.issue, stories: parsed.stories, stage: 'architect' }

  return (await $.fs.exists(paths(dir).plan)) ? advanceStory(defined, ctx.settings.finalReview) : defined
}

async function withBranch($: EngineInterface, feature: FeatureState): Promise<FeatureState> {
  const branch = await git($, feature.root, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const head = await git($, feature.root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])

  return {
    ...feature,
    branch: branch.ok && branch.out !== 'HEAD' ? branch.out : feature.branch,
    baseRef: safeRef(head.ok && head.out ? head.out : feature.baseRef),
  }
}

/**
 * Finds or creates the feature's Issue. An Issue state this session has not seen is taken over
 * the local one (always on the first bind on a machine), unless a stage is running here.
 */
async function connectIssue($: EngineInterface, ctx: Ctx, feature: FeatureState, warnings: string[]): Promise<FeatureState> {
  if (!(await isAuthenticated($, feature.root))) {
    warnings.push('gh is not authenticated (run `gh auth login`): GitHub sync is off, the local flow works.')

    return feature
  }
  const self = feature.self ?? (await login($, feature.root)) ?? ctx.self.sessionId.slice(0, 8)
  const issue = feature.issue ?? (await findIssue($, feature))
  if (issue === null) {
    const created = await createIssue($, feature, formatBody(feature, toRemote(feature, self, ctx.self.cwd)))
    if (created === null) warnings.push('Could not create the GitHub Issue; GitHub sync is off for now.')

    return { ...feature, self, issue: created, syncedRev: created === null ? null : feature.rev }
  }
  const remote = await readIssue($, feature.root, issue)
  const linked = { ...feature, self, issue }
  const state = remote?.state ?? null
  if (state !== null && linked.status !== 'running' && isRemoteAhead(linked, state)) return applyRemote(linked, state)

  return linked
}

function nextHint(feature: FeatureState): string {
  if (feature.gate !== null) return `Waiting at gate '${feature.gate}': /gemba approve or /gemba reject <reason>.`
  if (feature.stage === 'done') return 'This feature is done.'
  const order = feature.stories.length > 0 ? `\nStories run in this order: ${runOrder(feature.stories).map(s => s.id).join(', ')}.` : ''

  return `Stage ${feature.stage}: /gemba next to run it.${order}`
}

function isFeature(value: unknown): value is FeatureState {
  const v = value as Partial<FeatureState> | null
  return typeof v === 'object' && v !== null && typeof v.slug === 'string' && typeof v.stage === 'string' && Array.isArray(v.stories) && typeof v.rev === 'number'
}
