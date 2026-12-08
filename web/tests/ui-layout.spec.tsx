import { act, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { LayoutSidebarShell } from '@/features/ui-layout/slots'
import { useCapabilityLabel, useUiLayoutLabel } from '@/features/ui-layout/tokens'
import { applyExtensionPayload } from '@/lib/settings-extensions'
import { UI_LAYOUT_STORAGE_KEY, writeStoredUiLayout } from '@/lib/ui-layout'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/sidebar/SidebarShell', () => ({ SidebarShell: () => <nav>modern sidebar</nav> }))
vi.mock('@/features/ui-layout/study/StudySidebarShell', () => ({ StudySidebarShell: () => <nav>study sidebar</nav> }))

beforeEach(() => {
  localStorage.clear()
})

function Labels() {
  const space = useUiLayoutLabel('space')
  const capabilityLabel = useCapabilityLabel()
  return (
    <p>
      {[space, capabilityLabel({ value: '', label: 'Chat' }), capabilityLabel({ value: 'deep_solve', label: 'Deep Solve' })].join(' / ')}
    </p>
  )
}

it('renders the modern UI by default and swaps only the sidebar for study', () => {
  render(<><LayoutSidebarShell /><Labels /></>)
  expect(screen.getByText('modern sidebar')).toBeInTheDocument()
  expect(screen.getByText('navigation.resources / Auto / Deep Solve')).toBeInTheDocument()

  act(() => writeStoredUiLayout('study'))

  expect(screen.getByText('study sidebar')).toBeInTheDocument()
  expect(screen.queryByText('modern sidebar')).not.toBeInTheDocument()
  // Study keeps modern's pages, and so their copy.
  expect(screen.getByText('navigation.resources / Auto / Deep Solve')).toBeInTheDocument()
})

it('applies a drafted layout with no endpoint and rejects unknown values', async () => {
  await applyExtensionPayload('ui-layout', 'study')
  expect(localStorage.getItem(UI_LAYOUT_STORAGE_KEY)).toBe('study')

  // `classic` was a layout once; a stored or drafted value must not revive it.
  for (const unknown of ['retro', 'classic']) {
    await expect(applyExtensionPayload('ui-layout', unknown)).rejects.toThrow('Invalid UI layout')
  }
  expect(localStorage.getItem(UI_LAYOUT_STORAGE_KEY)).toBe('study')
})
