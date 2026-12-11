import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { StudyCourseBuilder } from '@/features/ui-layout/study/StudyCourseBuilder'

const api = vi.hoisted(() => ({ fetch: vi.fn() }))

vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _prefetch, ...props }: { href: string; children: React.ReactNode; prefetch?: boolean }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'zh' } }) }))
vi.mock('@/lib/api', () => ({ apiFetch: api.fetch, apiUrl: (path: string) => path }))
vi.mock('@/lib/workspace-scope', () => ({ scopedUrl: (path: string) => path, activeWorkspaceId: () => '' }))

const step = (state: string, current = 0, total = 0) => ({ state, current, total })

function build(overrides: Record<string, unknown> = {}) {
  return {
    id: 'aaaaaaaaaaaa',
    name: '设计模式之美',
    filename: 'book.epub',
    status: 'running',
    error: '',
    courses: [{ path_id: 'topic_1', name: '设计模式之美', points: [] }],
    chapters: Array.from({ length: 13 }),
    steps: {
      convert: step('done'),
      split: step('done'),
      index: step('done'),
      outline: step('done', 13, 13),
      course: step('done'),
      lessons: step('running', 3, 4),
    },
    lessons: { done: ['a', 'b'], failed: { e: 'no pages' } },
    ...overrides,
  }
}

const json = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body })
let jobs: unknown[]

beforeEach(() => {
  jobs = []
  api.fetch.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST' && path === '/api/course-builder/jobs') return json(build({ id: 'bbbbbbbbbbbb', courses: [] }))
    if (init?.method) return json({})
    return json({ jobs })
  })
})

/** Lets the page's own fetches land, so no update arrives after the test has ended. */
const settle = () => act(async () => {})

it('shows how far a build has got and lets the learner start early', async () => {
  jobs = [build()]
  render(<StudyCourseBuilder />)

  const card = (await screen.findByRole('heading', { name: '设计模式之美' })).closest('article') as HTMLElement
  const steps = within(card).getAllByRole('listitem')
  expect(steps.map((item) => item.className)).toEqual(['is-done', 'is-done', 'is-done', 'is-done', 'is-done', 'is-running'])
  expect(steps[1]).toHaveTextContent('13 章')
  expect(steps[5]).toHaveTextContent('2/4 · 1 个没备好')
  expect(steps[5]).toHaveAttribute('aria-current', 'step')
  expect(within(card).getByRole('link', { name: '进入课程' })).toHaveAttribute('href', '/learning/mastery/topic_1')
  expect(within(card).getByText(/现在就能学。学的时候，后台会提前备好/)).toBeInTheDocument()

  fireEvent.click(within(card).getByRole('button', { name: '暂停' }))
  expect(api.fetch).toHaveBeenCalledWith('/api/course-builder/jobs/aaaaaaaaaaaa/pause', { method: 'POST' })
  await settle()
})

it('uploads a chosen book under the name the learner gave it', async () => {
  render(<StudyCourseBuilder />)
  await settle()

  fireEvent.change(screen.getByLabelText('书的文件'), { target: { files: [new File(['x'], '重构.epub')] } })
  const name = screen.getByLabelText('课程名')
  expect(name).toHaveValue('重构')
  fireEvent.change(name, { target: { value: '重构（第二版）' } })
  fireEvent.click(screen.getByRole('button', { name: '开始准备' }))
  await settle()

  const [, init] = api.fetch.mock.calls.find(([, options]) => options?.method === 'POST') as [string, RequestInit]
  const body = init.body as FormData
  expect(body.get('name')).toBe('重构（第二版）')
  expect((body.get('file') as File).name).toBe('重构.epub')
  expect(await screen.findByRole('heading', { name: '设计模式之美' })).toBeInTheDocument()
})

it('refuses a file it cannot turn into a book', async () => {
  render(<StudyCourseBuilder />)
  await settle()

  fireEvent.change(screen.getByLabelText('书的文件'), { target: { files: [new File(['x'], 'movie.mp4')] } })
  expect(screen.getByRole('alert')).toHaveTextContent('不支持这种文件')
  expect(screen.queryByRole('button', { name: '开始准备' })).not.toBeInTheDocument()
})

it('offers a retry when a build failed, and removes only on a second press', async () => {
  jobs = [build({ status: 'failed', error: 'model is down', courses: [], steps: { ...build().steps, outline: step('failed', 2, 13), course: step('pending'), lessons: step('pending') } })]
  render(<StudyCourseBuilder />)

  expect(await screen.findByRole('alert')).toHaveTextContent('model is down')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(api.fetch).toHaveBeenCalledWith('/api/course-builder/jobs/aaaaaaaaaaaa/resume', { method: 'POST' })
  await settle()

  fireEvent.click(screen.getByRole('button', { name: '移除记录' }))
  expect(api.fetch).not.toHaveBeenCalledWith('/api/course-builder/jobs/aaaaaaaaaaaa', { method: 'DELETE' })
  fireEvent.click(screen.getByRole('button', { name: '确认移除（课程保留）' }))
  expect(api.fetch).toHaveBeenCalledWith('/api/course-builder/jobs/aaaaaaaaaaaa', { method: 'DELETE' })
  await settle()
})

it('uploads the documents and pictures of a chosen folder, leaving videos behind', async () => {
  render(<StudyCourseBuilder />)
  await settle()

  const file = (path: string) => {
    const made = new File(['x'], path.split('/').at(-1) as string)
    Object.defineProperty(made, 'webkitRelativePath', { value: path })
    return made
  }
  const folder = [
    file('Agent课程/README.md'),
    file('Agent课程/05-tool/README.md'),
    file('Agent课程/05-tool/images/img_01.webp'),
    file('Agent课程/05-tool/videos/vid_01.mp4'),
    file('Agent课程/.deeptutor/notes.md'),
    file('Agent课程/sync_course.py'),
  ]
  fireEvent.change(screen.getByLabelText('课程文件夹'), { target: { files: folder } })
  expect(screen.getByLabelText('课程名')).toHaveValue('Agent课程')
  expect(screen.getByText(/Agent课程\/ · 2 个文档/)).toHaveTextContent('略过 3 个视频等其他文件')
  fireEvent.click(screen.getByRole('button', { name: '开始准备' }))
  await settle()

  const [, init] = api.fetch.mock.calls.find(([, options]) => options?.method === 'POST') as [string, RequestInit]
  const body = init.body as FormData
  expect(body.getAll('paths')).toEqual(['Agent课程/README.md', 'Agent课程/05-tool/README.md', 'Agent课程/05-tool/images/img_01.webp'])
  expect(body.getAll('files')).toHaveLength(3)
  expect(body.get('file')).toBeNull()
})

it('links every course of a book that was split into several', async () => {
  jobs = [
    build({
      status: 'done',
      courses: [
        { path_id: 'topic_1', name: '课（1/2）', points: [] },
        { path_id: 'topic_2', name: '课（2/2）', points: [] },
      ],
      steps: { ...build().steps, lessons: step('done', 8, 8) },
    }),
  ]
  render(<StudyCourseBuilder />)

  const card = (await screen.findByRole('heading', { name: '设计模式之美' })).closest('article') as HTMLElement
  expect(within(card).getAllByRole('listitem')[4]).toHaveTextContent('2 门课')
  expect(within(card).getByRole('link', { name: '第 1 门' })).toHaveAttribute('href', '/learning/mastery/topic_1')
  expect(within(card).getByRole('link', { name: '第 2 门' })).toHaveAttribute('href', '/learning/mastery/topic_2')
  expect(within(card).getByText(/按顺序分成了 2 门课/)).toBeInTheDocument()
})
