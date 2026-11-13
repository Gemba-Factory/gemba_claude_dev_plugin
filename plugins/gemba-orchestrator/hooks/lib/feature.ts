// The feature folder in the project repo: docs/features/<slug>/.
// feature.md and stories.json are the source of truth for what the feature is.

import type { EngineInterface } from 'claude-code'

import type { FeatureState, Layer, Story, StoryStatus } from '../../types'

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/
const STORY_ID = /^[A-Z][A-Z0-9]*-\d{2,}$/
const LAYERS: readonly Layer[] = ['backend', 'web', 'mobile']
const STATUSES: readonly StoryStatus[] = ['todo', 'in-progress', 'in-review', 'done', 'blocked']

export type ParsedStories = { prefix: string; title: string; issue: number | null; stories: Story[] }

export function isValidSlug(slug: string): boolean {
  return SLUG.test(slug)
}

export function featureDir(root: string, featuresDir: string, slug: string): string {
  const base = featuresDir.replace(/^\/+|\/+$/g, '')

  return `${root.replace(/[\\/]+$/, '')}/${base}/${slug}`
}

export const paths = (dir: string) => ({
  feature: `${dir}/feature.md`,
  stories: `${dir}/stories.json`,
  plan: `${dir}/plan.md`,
  report: (kind: 'reviews' | 'tests', storyId: string, attempt: number) =>
    `${dir}/${kind}/${storyId}-${attempt + 1}.md`,
  /** `who` is the layer an agent implemented, or `main` when the main conversation did the work. */
  implementReport: (storyId: string, who: string, attempt: number) =>
    `${dir}/implement/${storyId}-${who}-${attempt + 1}.md`,
  /** Every implement report of a story, whatever the layer and the attempt. */
  implementReports: (storyId: string) => `${dir}/implement/${storyId}-*.md`,
  /** The final review, by round: what the workflow wrote, the report made from it, what the fixing run answered. */
  panelResult: (round: number) => `${dir}/reviews/final/result-${round}.json`,
  panelReport: (round: number) => `${dir}/reviews/final/report-${round}.md`,
  panelFix: (round: number) => `${dir}/reviews/final/fix-${round}.md`,
})

/** Parses and validates stories.json; throws an Error naming the first problem. */
export function parseStories(text: string): ParsedStories {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('stories.json is not valid JSON')
  }
  if (!isRecord(raw) || !Array.isArray(raw.stories)) throw new Error('stories.json needs a "stories" array')
  const stories = raw.stories.map((one, at) => parseStory(one, at))
  const ids = new Set(stories.map(s => s.id))
  if (ids.size !== stories.length) throw new Error('stories.json has duplicate story IDs')
  for (const story of stories) {
    const unknown = story.dependsOn.find(dep => !ids.has(dep))
    if (unknown) throw new Error(`${story.id} depends on unknown story ${unknown}`)
  }
  const stuck = unorderable(stories)
  if (stuck.length > 0) throw new Error(`stories.json has a dependency cycle: ${stuck.join(', ')} can never start`)

  return {
    prefix: typeof raw.prefix === 'string' ? raw.prefix : (stories[0]?.id.split('-')[0] ?? ''),
    title: typeof raw.title === 'string' ? raw.title : typeof raw.slug === 'string' ? raw.slug : '',
    issue: typeof raw.issue === 'number' ? raw.issue : null,
    stories,
  }
}

/** The stories no order can reach: the ones in a dependency cycle and the ones waiting on them. */
function unorderable(stories: readonly Story[]): string[] {
  const placed = new Set<string>()
  let left = [...stories]
  for (let ready = left; ready.length > 0; ) {
    ready = left.filter(s => s.dependsOn.every(dep => placed.has(dep)))
    ready.forEach(s => placed.add(s.id))
    left = left.filter(s => !placed.has(s.id))
  }

  return left.map(s => s.id)
}

function parseStory(one: unknown, at: number): Story {
  if (!isRecord(one)) throw new Error(`story #${at + 1} is not an object`)
  const id = typeof one.id === 'string' ? one.id : ''
  if (!STORY_ID.test(id)) throw new Error(`story #${at + 1} has an invalid id "${id}"`)
  const layers = stringList(one.layers).filter((l): l is Layer => LAYERS.includes(l as Layer))
  const status = STATUSES.includes(one.status as StoryStatus) ? (one.status as StoryStatus) : 'todo'

  return {
    id,
    title: typeof one.title === 'string' ? one.title : id,
    priority: typeof one.priority === 'string' ? one.priority : 'Must',
    dependsOn: stringList(one.dependsOn),
    // No layer is not a backend story: the main conversation works out where it belongs.
    layers,
    acceptance: stringList(one.acceptance),
    status,
    holder: typeof one.holder === 'string' ? one.holder : null,
  }
}

/** Writes the current story statuses and the issue number back into stories.json, keeping other fields. */
export async function syncStoriesFile($: EngineInterface, feature: FeatureState): Promise<void> {
  const file = paths(feature.dir).stories
  if (!(await $.fs.exists(file))) return
  const raw: unknown = JSON.parse(String(await $.fs.read(file)))
  if (!isRecord(raw) || !Array.isArray(raw.stories)) return
  const byId = new Map(feature.stories.map(s => [s.id, s]))
  const stories = raw.stories.map(one => {
    const known = isRecord(one) && typeof one.id === 'string' ? byId.get(one.id) : undefined

    return known && isRecord(one) ? { ...one, status: known.status } : one
  })
  const next = { ...raw, issue: feature.issue ?? raw.issue ?? null, stories }
  await $.fs.write(file, JSON.stringify(next, null, 2) + '\n')
}

export async function readStoriesIfDefined(
  $: EngineInterface,
  dir: string,
): Promise<ParsedStories | null> {
  const file = paths(dir).stories
  if (!(await $.fs.exists(file))) return null
  const parsed = parseStories(String(await $.fs.read(file)))

  return parsed.stories.length > 0 ? parsed : null
}

/** A short hash of stories.json, or null when it does not exist: tells a rewritten file from the old one. */
export function storiesHash($: EngineInterface, dir: string): Promise<string | null> {
  return fileHash($, paths(dir).stories)
}

/** A short hash of a file, or null when it does not exist. */
export async function fileHash($: EngineInterface, file: string): Promise<string | null> {
  if (!(await $.fs.exists(file))) return null
  const text = String(await $.fs.read(file))
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0

  return `${text.length}:${hash.toString(36)}`
}

export function featureStub(slug: string): string {
  return [
    `# ${slug}`,
    '',
    '_Not defined yet. Run `/gemba next` to write the feature definition, the user stories and',
    'their acceptance criteria with `/gemba-product:define-feature`._',
    '',
  ].join('\n')
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
