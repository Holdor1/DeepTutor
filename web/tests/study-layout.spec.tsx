import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { StudySidebarShell } from '@/features/ui-layout/study/StudySidebarShell'
import { applyUiLayoutToDocument } from '@/lib/ui-layout'
import type { SessionSummary } from '@/lib/session-api'

const route = vi.hoisted(() => ({ pathname: '/learning' }))

vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }))
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _prefetch, ...props }: { href: string; children: React.ReactNode; prefetch?: boolean }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh' } }),
}))
vi.mock('@/components/layout/AppShell', () => ({ useSidebarDrawer: () => null }))
vi.mock('@/hooks/useDevice', () => ({ useDevice: () => ({ isMobile: false }) }))

function session(id: string, title: string, updatedAt: number, preferences: SessionSummary['preferences']): SessionSummary {
  return { id, session_id: id, title, created_at: 0, updated_at: updatedAt, message_count: 1, last_message: '', preferences }
}

const study = { workspace_mode: 'mastery_path', mastery_path_id: 'topic_1' } as SessionSummary['preferences']

beforeEach(() => {
  route.pathname = '/learning'
})

it('lists the study workflow in order and marks the page that is open', () => {
  route.pathname = '/learning/mastery'
  render(<StudySidebarShell />)

  const labels = screen.getAllByRole('link').map((link) => link.textContent)
  expect(labels).toEqual(['学书房', '今日', '我的课程', '复习', '资料库', '笔记', '自由问答', '更多', '设置'])
  // /learning/mastery sits under /learning too; only the closer entry is current.
  expect(screen.getByRole('link', { name: '我的课程' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('link', { name: '今日' })).not.toHaveAttribute('aria-current')
})

it('names recent study conversations and leaves ordinary chats out', () => {
  const onSelectSession = vi.fn()
  render(
    <StudySidebarShell
      showSessions
      onSelectSession={onSelectSession}
      masteryTopics={[{ path_id: 'topic_1', name: '设计模式之美', emoji: '' }]}
      sessions={[
        session('older', '观察者模式', 10, study),
        session('newer', '接口隔离原则', 20, study),
        session('untitled', '', 5, study),
        session('chat', '随便聊聊', 30, {} as SessionSummary['preferences']),
      ]}
    />,
  )

  const rows = screen.getAllByRole('button').map((row) => row.textContent)
  expect(rows).toEqual(['接口隔离原则设计模式之美', '观察者模式设计模式之美', '设计模式之美'])

  fireEvent.click(screen.getByRole('button', { name: /接口隔离原则/ }))
  expect(onSelectSession).toHaveBeenCalledWith('newer')
})

it('shrinks to a rail while a lesson is open', () => {
  route.pathname = '/learning/mastery/topic_1/sessions/unified_1'
  const { container } = render(<StudySidebarShell showSessions onSelectSession={vi.fn()} sessions={[session('s', '观察者模式', 1, study)]} />)

  expect(container.querySelector('aside')).toHaveClass('is-rail')
  expect(screen.getByRole('link', { name: '课程' })).toHaveAttribute('aria-current', 'page')
  expect(screen.queryByText('最近学习')).not.toBeInTheDocument()
})

it('paints modern page styling under the study shell', () => {
  applyUiLayoutToDocument('study')
  expect(document.documentElement).toHaveAttribute('data-ui-layout', 'modern')
})
