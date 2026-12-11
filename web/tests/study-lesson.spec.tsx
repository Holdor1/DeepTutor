import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { MessageItem } from '@/features/chat/ChatStateAdapter'
import { StudyCourseOutline } from '@/features/ui-layout/study/StudyCourseOutline'
import { StudyLessonAids } from '@/features/ui-layout/study/StudyLessonAids'
import { StudyLessonHead } from '@/features/ui-layout/study/StudyLessonHead'
import { StudySourcePanel } from '@/features/ui-layout/study/StudySourcePanel'
import { citedPages } from '@/features/ui-layout/study/lesson'
import type { StudyLessonProps } from '@/features/ui-layout/types'
import type { MasteryTopic } from '@/lib/learning-api'

const api = vi.hoisted(() => ({
  report: vi.fn(),
  files: vi.fn(),
  fetch: vi.fn(),
  pageUrl: vi.fn((url: string | null) => ({ kind: 'ready', buffer: new ArrayBuffer(0), objectUrl: `blob:${url}` })),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh' } }),
}))
vi.mock('@/lib/learning-api', () => ({ fetchObjectiveReport: api.report }))
vi.mock('@/features/knowledge/api/client', () => ({ listKnowledgeBaseFiles: api.files }))
vi.mock('@/components/chat/preview/previewers/useBinarySource', () => ({ useBinarySource: api.pageUrl }))
vi.mock('@/lib/api', () => ({ apiUrl: (path: string) => path, apiFetch: api.fetch }))

const point = (id: string, name: string, status = 'new') => ({ id, name, status, type: 'design' })
const topic = {
  path_id: 'topic_1',
  path_revision: 3,
  sources: [{ kind: 'knowledge_base', source_id: 'book', metadata: {} }],
  next: { action: 'probe', knowledge_point_id: 'a1' },
  map: {
    modules: [
      { id: 'a', name: '代码质量观', mastered: 0, total: 1, knowledge_points: [point('a1', '评价标准')] },
      {
        id: 'b',
        name: 'SOLID 设计原则',
        mastered: 1,
        total: 3,
        knowledge_points: [point('b1', '单一职责', 'mastered'), point('b2', '接口隔离'), point('b3', '依赖反转')],
      },
    ],
  },
} as unknown as MasteryTopic

/** A finished assistant turn that called these tools about one knowledge point. */
function turn(content: string, tools: string[], pointId = 'b2'): MessageItem {
  return {
    role: 'assistant',
    content,
    events: tools.map((tool) => ({ type: 'tool_call', content: tool, metadata: { args: { knowledge_point_id: pointId } } })),
  } as unknown as MessageItem
}

function lesson(overrides: Partial<StudyLessonProps> = {}): StudyLessonProps {
  return { topic, pointId: 'a1', pointName: '评价标准', mode: 'study', messages: [], isStreaming: false, onSend: vi.fn(() => true), ...overrides }
}

beforeEach(() => {
  localStorage.clear()
  api.report.mockReset().mockResolvedValue({ attempts: [], evidence_count: 0 })
  api.files.mockReset().mockResolvedValue([{ name: '03-设计原则.pdf' }, { name: '09-Unix 设计模式应用.pdf' }, { name: 'notes.md' }])
  api.pageUrl.mockClear()
  api.fetch.mockReset().mockResolvedValue({ ok: true, json: async () => ({ preparing: true }) })
})

it('opens the chapter being studied and follows the point the tutor is actually on', () => {
  const onSend = vi.fn(() => true)
  const outline = { topic, currentPointId: 'a1', collapsed: false, onToggleCollapsed: vi.fn(), onSend }
  const row = (name: string) => screen.getByRole('button', { name }).closest('li')
  const { rerender } = render(<StudyCourseOutline {...outline} messages={[]} />)

  expect(screen.getByRole('button', { name: /代码质量观/ })).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('button', { name: /SOLID 设计原则.*1\/3/ })).toHaveAttribute('aria-expanded', 'false')
  expect(row('评价标准')).toHaveAttribute('aria-current', 'step')

  // The learner asked for another point: the path's "next" no longer says where the lesson is.
  rerender(<StudyCourseOutline {...outline} messages={[turn('讲解', ['mastery_prepare_lesson'])]} />)
  expect(row('接口隔离')).toHaveClass('is-current')
  expect(row('单一职责')).toHaveClass('is-mastered')
  expect(screen.queryByText('评价标准')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: /代码质量观/ }))
  expect(screen.getByText('评价标准')).toBeInTheDocument()

  // That point is mastered now, and the tutor has gone on to the path's next one.
  rerender(<StudyCourseOutline {...outline} messages={[turn('通过了，接下来学评价标准', ['mastery_assess'], 'b1')]} />)
  expect(row('评价标准')).toHaveClass('is-current')
})

it('studies any knowledge point the learner picks, after a second press', () => {
  const onSend = vi.fn(() => true)
  render(<StudyCourseOutline topic={topic} currentPointId="b2" collapsed={false} onToggleCollapsed={vi.fn()} messages={[]} onSend={onSend} />)

  fireEvent.click(screen.getByRole('button', { name: /代码质量观/ }))
  fireEvent.click(screen.getByRole('button', { name: '评价标准' }))
  expect(onSend).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '学这个知识点' }))
  expect(onSend).toHaveBeenCalledWith('我想现在学「评价标准」这个知识点，直接开始讲。')
  expect(screen.queryByRole('button', { name: '学这个知识点' })).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: '单一职责' }))
  expect(screen.getByRole('button', { name: '再讲一遍' })).toBeInTheDocument()
})

it('moves from explaining to checking once the point has been taught', async () => {
  const { rerender } = render(<StudyLessonHead {...lesson({ pointId: 'b3' })} />)
  expect(screen.getByRole('heading', { name: '依赖反转' })).toBeInTheDocument()
  expect(screen.getByText('讲解').closest('li')).toHaveAttribute('aria-current', 'step')
  await waitFor(() => expect(api.report).toHaveBeenCalledWith('topic_1', 'b3', expect.anything()))

  rerender(<StudyLessonHead {...lesson({ messages: [turn('这是讲解', ['mastery_prepare_lesson'])] })} />)
  expect(screen.getByRole('heading', { name: '接口隔离' })).toBeInTheDocument()
  expect(screen.getByText('讲解').closest('li')).toHaveClass('is-done')
  expect(screen.getByText('检验').closest('li')).toHaveAttribute('aria-current', 'step')

  rerender(<StudyLessonHead {...lesson({ mode: 'review' })} />)
  expect(screen.queryByRole('heading')).not.toBeInTheDocument()
})

it('shows the stage the path has on record even in a new conversation', async () => {
  api.report.mockResolvedValue({ explained: { summary: '', timestamp: 1 }, attempts: [], evidence_count: 0 })
  render(<StudyLessonHead {...lesson({ pointId: 'b3' })} />)
  await waitFor(() => expect(screen.getByText('检验').closest('li')).toHaveAttribute('aria-current', 'step'))
})

it('asks for the next lessons to be prepared when the lesson opens and after each turn that moved the path', async () => {
  const ahead = ['/api/course-builder/ahead/topic_1', { method: 'POST' }]
  const { rerender } = render(<StudyLessonHead {...lesson()} />)
  expect(api.fetch).toHaveBeenCalledTimes(1)
  expect(api.fetch).toHaveBeenLastCalledWith(...ahead)

  // Not while a turn runs, nor again for the same state of the path.
  rerender(<StudyLessonHead {...lesson({ isStreaming: true })} />)
  rerender(<StudyLessonHead {...lesson()} />)
  expect(api.fetch).toHaveBeenCalledTimes(2)
  rerender(<StudyLessonHead {...lesson({ topic: { ...topic, path_revision: topic.path_revision + 1 } })} />)
  expect(api.fetch).toHaveBeenCalledTimes(3)
  await act(async () => {})
})

it('sends a quick reply as the learner and holds them while a turn runs', () => {
  const onSend = vi.fn(() => true)
  const { rerender, container } = render(<StudyLessonAids {...lesson({ onSend })} />)
  expect(container).toBeEmptyDOMElement()

  rerender(<StudyLessonAids {...lesson({ onSend, messages: [turn('讲解', [])] })} />)
  fireEvent.click(screen.getByRole('button', { name: '直接考我' }))
  expect(onSend).toHaveBeenCalledWith('直接出题考我。')

  rerender(<StudyLessonAids {...lesson({ onSend, isStreaming: true, messages: [turn('', ['mastery_status'])] })} />)
  expect(screen.getByRole('button', { name: '直接考我' })).toBeDisabled()
})

it('says what a running turn is doing and for how long', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(1_000_000_000))
  const running = (content: string, tools: string[]) => {
    const message = { ...turn(content, tools), trace: { started_at: 1_000_000 - 64 } }
    return <StudyLessonAids {...lesson({ isStreaming: true, messages: [message] })} />
  }
  const { rerender } = render(running('', ['mastery_status']))
  expect(screen.getByRole('status')).toHaveTextContent('已等 1m 4s')
  expect(screen.getByText('查看进度')).toHaveClass('is-on')

  rerender(running('', ['mastery_status', 'mastery_prepare_lesson']))
  expect(screen.getByText('查看进度')).toHaveClass('is-done')
  expect(screen.getByText('读原书备课')).toHaveClass('is-on')

  rerender(running('', ['mastery_assess']))
  expect(screen.getByText('核对并评分')).toHaveClass('is-on')

  rerender(running('你的回答', ['mastery_assess']))
  expect(screen.getByText('写回答')).toHaveClass('is-on')
  act(() => void vi.advanceTimersByTime(2000))
  expect(screen.getByRole('status')).toHaveTextContent('已等 1m 6s')
  vi.useRealTimers()
})

it('reads cited pages out of the tutor\'s prose, for the path\'s own files only', () => {
  const docs = [
    { kb: 'book', path: '03-设计原则.pdf' },
    { kb: 'book', path: '09-Unix 设计模式应用.pdf' },
  ]
  const said = (content: string) => ({ role: 'assistant', content }) as MessageItem
  expect(
    citedPages(
      [
        said('根据教材（`03-设计原则.pdf` 第 4 页），以及 09-Unix 设计模式应用.pdf，第 12–13 页。别处的 other.pdf 第 2 页不算。'),
        { role: 'user', content: '03-设计原则.pdf 第 9 页' } as MessageItem,
        said('教材（`03-设计原则.pdf` 第 5 页）里的代码，回看 `03-设计原则.pdf` 第 4 页。'),
      ],
      docs,
    ).map((cited) => `${cited.path}#${cited.page}`),
  ).toEqual(['09-Unix 设计模式应用.pdf#12', '03-设计原则.pdf#5', '03-设计原则.pdf#4'])
})

it('turns the book to the page the tutor cites, and lets the learner page on', async () => {
  const shown = () => decodeURIComponent(String(api.pageUrl.mock.lastCall?.[0]))
  const said = (content: string) => [{ role: 'assistant', content } as MessageItem]
  const { rerender } = render(<StudySourcePanel {...lesson()} />)

  await screen.findByRole('combobox', { name: '文件' })
  expect(api.files).toHaveBeenCalledWith('book')
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['03-设计原则', '09-Unix 设计模式应用'])
  expect(shown()).toBe('/api/knowledge-bases/book/source-page?source_path=03-设计原则.pdf&page=1')

  rerender(<StudySourcePanel {...lesson({ messages: said('见 `09-Unix 设计模式应用.pdf` 第 7 页') })} />)
  expect(shown()).toContain('source_path=09-Unix+设计模式应用.pdf&page=7')
  expect(screen.getByRole('button', { name: '09-Unix 设计模式应用 · P7' })).toHaveAttribute('aria-pressed', 'true')

  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  expect(screen.getByText('第 8 页')).toBeInTheDocument()
  expect(shown()).toContain('page=8')

  // A new citation takes the panel back from wherever the learner had paged to.
  rerender(<StudySourcePanel {...lesson({ messages: said('见 `09-Unix 设计模式应用.pdf` 第 7 页，另见 `03-设计原则.pdf` 第 4 页') })} />)
  expect(shown()).toContain('source_path=03-设计原则.pdf&page=4')

  fireEvent.click(screen.getByRole('button', { name: '放大原文' }))
  expect(screen.getByRole('complementary', { name: '原文' })).toHaveClass('is-wide')

  fireEvent.click(screen.getByRole('button', { name: '收起原文' }))
  expect(screen.getByRole('button', { name: '展开原文' })).toBeInTheDocument()
  expect(localStorage.getItem('dt.study.source')).toBe('0')
})
