import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StudyToday } from '@/features/ui-layout/study/StudyToday'

const data = vi.hoisted(() => ({
  index: { sources: { mastery: [] as unknown[] }, failed: [] as string[], loading: false, retry: vi.fn() },
  sessions: vi.fn(),
  events: vi.fn(),
  pending: vi.fn(),
  api: vi.fn(),
}))

vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _prefetch, ...props }: { href: string; children: React.ReactNode; prefetch?: boolean }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) => (vars ? `${key} ${JSON.stringify(vars)}` : key),
    i18n: { language: 'zh' },
  }),
}))
vi.mock('@/hooks/useLearningIndex', () => ({ useLearningIndex: () => data.index }))
vi.mock('@/lib/learning-api', () => ({ fetchMasteryTopicSessions: data.sessions, fetchProgressEvents: data.events }))
vi.mock('@/lib/pending-prompt', () => ({ setPendingPrompt: data.pending }))
vi.mock('@/lib/api', () => ({ apiFetch: data.api, apiUrl: (path: string) => path }))
vi.mock('@/lib/workspace-scope', () => ({ scopedUrl: (path: string) => path, activeWorkspaceId: () => '' }))

// Wednesday 8 December 2027, noon local time.
const NOW = new Date(2027, 11, 8, 12)
const at = (day: number, hour = 10) => new Date(2027, 11, day, hour).getTime() / 1000

function course(overrides: Record<string, unknown> = {}) {
  return {
    path_id: 'topic_1',
    name: '设计模式之美',
    path_revision: 4,
    session_count: 1,
    updated_at: 20,
    metadata: { status: 'active', goal: '' },
    next: { action: 'teach', knowledge_point_id: 'b2', knowledge_point_name: '接口隔离', knowledge_point_type: 'design', session_id: '' },
    map: {
      counts: { mastered: 1, total: 4 },
      modules: [
        { id: 'a', name: '代码质量观', mastered: 0, total: 1, knowledge_points: [{ id: 'a1', name: '评价标准' }] },
        {
          id: 'b',
          name: 'SOLID 设计原则',
          mastered: 1,
          total: 3,
          knowledge_points: [
            { id: 'b1', name: '单一职责' },
            { id: 'b2', name: '接口隔离' },
            { id: 'b3', name: '依赖反转' },
          ],
        },
      ],
    },
    reviews: [],
    ...overrides,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  data.index = { sources: { mastery: [course()] }, failed: [], loading: false, retry: vi.fn() }
  data.sessions.mockReset().mockResolvedValue([{ session_id: 'unified_9' }])
  data.events.mockReset().mockResolvedValue([])
  data.pending.mockReset()
  data.api.mockReset().mockResolvedValue({ ok: true, json: async () => ({ jobs: [] }) })
})
afterEach(() => void vi.useRealTimers())

/** Lets the page's own fetches land, so no update arrives after the test has ended. */
const settle = () => act(async () => {})

it('names the next knowledge point and goes back to the latest conversation', async () => {
  render(<StudyToday />)

  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('接着学《设计模式之美》')
  expect(screen.getByRole('heading', { name: '接口隔离' })).toBeInTheDocument()
  expect(screen.getByText(/继续学习 · 02 SOLID 设计原则/)).toBeInTheDocument()
  expect(screen.getByText('设计应用')).toBeInTheDocument()
  expect(screen.getByText('本章共 3 个知识点，已掌握 1 个')).toBeInTheDocument()
  // Until the conversations arrive there is nothing to continue.
  expect(screen.getByRole('link', { name: '开始学习' })).toHaveAttribute('href', '/learning/mastery/topic_1/sessions')
  expect(await screen.findByRole('link', { name: '继续学习' })).toHaveAttribute('href', '/learning/mastery/topic_1/sessions/unified_9')
  expect(screen.getByRole('link', { name: '课程大纲' })).toHaveAttribute('href', '/learning/mastery/topic_1')
  expect(screen.getByRole('link', { name: '新建课程' })).toHaveAttribute('href', '/learning/import')
  await settle()
})

it('lists what is due across courses and opens a review naming the point', async () => {
  const review = (id: string, name: string, due: boolean, dueAt = 0) => ({ id, knowledge_point_id: id, knowledge_point_name: name, due, due_at: dueAt })
  data.index.sources.mastery = [
    course({ reviews: [review('b1', '单一职责', true), review('a1', '评价标准', false, at(20))] }),
    course({ path_id: 'topic_2', name: '重构', updated_at: 5, reviews: [review('r1', '提炼函数', true)] }),
  ]
  render(<StudyToday />)
  await settle()

  expect(screen.getByText('今天有 2 个知识点到期复习。')).toBeInTheDocument()
  const due = within(screen.getByRole('region', { name: /今日复习/ }))
  expect(due.getAllByRole('listitem').map((row) => row.textContent)).toEqual(['单一职责设计模式之美复习', '提炼函数重构复习'])

  const link = due.getAllByRole('link', { name: '复习' })[1]
  expect(link).toHaveAttribute('href', '/learning/mastery/topic_2/sessions?mode=review')
  fireEvent.click(link)
  expect(data.pending).toHaveBeenCalledWith(expect.stringContaining('提炼函数'), 'mastery_opening')

  expect(within(screen.getByRole('region', { name: '其他课程' })).getByRole('link', { name: '重构' })).toHaveAttribute('href', '/learning/mastery/topic_2')
})

it('says when the next review is, when nothing is due today', async () => {
  data.index.sources.mastery = [
    course({ reviews: [{ id: 'b1', knowledge_point_id: 'b1', knowledge_point_name: '单一职责', due: false, due_at: at(20) }] }),
  ]
  render(<StudyToday />)
  await settle()
  expect(screen.getByText('今天没有到期的。下一次在 12月20日。')).toBeInTheDocument()
})

it('counts this week by day and names what was mastered in it', async () => {
  const event = (event_type: string, created_at: number, payload: Record<string, unknown>) => ({ event_type, created_at, payload })
  data.events.mockResolvedValue([
    event('topic.created', at(7), {}),
    event('mastery.assessed', at(1), { knowledge_point_id: 'a1', passed: true }),
    event('objective.explained', at(6), { knowledge_point_id: 'b2' }),
    event('mastery.assessed', at(7), { knowledge_point_id: 'b1', passed: true }),
    event('evidence.recorded', at(7), { knowledge_point_id: 'b1' }),
    event('evidence.recorded', at(7, 11), { knowledge_point_id: 'b1' }),
  ])
  render(<StudyToday />)
  await settle()

  const week = within(screen.getByRole('region', { name: '本周' }))
  // Last week's mastery is not this week's.
  expect(await week.findByText('学了 2 个知识点')).toBeInTheDocument()
  expect(week.getAllByRole('listitem').map((row) => row.textContent)).toEqual(['单一职责已掌握'])
  const bars = [...week.getByText('一').parentElement!.parentElement!.querySelectorAll('i')].map((bar) => bar.className)
  expect(bars).toEqual(['is-active', 'is-busy', '', '', '', '', ''])
  expect(week.getByText('三').closest('div')).toHaveClass('is-today')
})

it('offers the right first step for a course without an outline, and for no course at all', async () => {
  data.index.sources.mastery = [course({ map: { counts: { mastered: 0, total: 0 }, modules: [] }, next: { action: 'complete', knowledge_point_id: '' } })]
  const { unmount } = render(<StudyToday />)
  await settle()
  expect(screen.getByRole('heading', { name: '还没有大纲' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '设计大纲' })).toHaveAttribute('href', '/learning/mastery/topic_1/sessions?mode=outline')
  unmount()

  data.index.sources.mastery = []
  render(<StudyToday />)
  await settle()
  expect(screen.getByRole('heading', { name: '从一份资料开始' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '新建课程' })).toBeInTheDocument()
})

it('shows a course that is still being prepared and leads to its build', async () => {
  const step = (state: string, current = 0, total = 0) => ({ state, current, total })
  const steps = { convert: step('done'), split: step('done'), index: step('done'), outline: step('done', 4, 4), course: step('done'), lessons: step('running', 5, 20) }
  const build = { id: 'a', name: '重构', status: 'running', steps, courses: [], chapters: [], lessons: { done: ['1', '2', '3', '4', '5'], failed: {} } }
  data.api.mockResolvedValue({ ok: true, json: async () => ({ jobs: [build, { ...build, id: 'b', name: '旧书', status: 'done' }] }) })
  render(<StudyToday />)

  const link = await screen.findByRole('link', { name: /《重构》准备中/ })
  expect(link).toHaveAttribute('href', '/learning/import')
  expect(link).toHaveTextContent('预备开头几课 5/20')
  expect(screen.queryByRole('link', { name: /旧书/ })).not.toBeInTheDocument()
  await settle()
})
