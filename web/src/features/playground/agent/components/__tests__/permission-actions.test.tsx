/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import type { AgentPermission } from '../../types'
import { AgentPermissionCard } from '../agent-permission-card'

const permission: AgentPermission = {
  id: 'per_edit',
  sessionID: 'ses_one',
  action: 'edit',
  resources: ['dummy.txt'],
  metadata: {
    files: [
      { file: 'dummy.txt', patch: '@@ -1 +1 @@\n-old text\n+new text\n' },
    ],
  },
}

test('edit approval shows the runtime file patch before the user decides', () => {
  render(
    <AgentPermissionCard
      isPending={false}
      permission={permission}
      onReply={vi.fn()}
      onEnableAuto={vi.fn()}
    />
  )
  expect(screen.getByText('+new text')).toBeVisible()
  expect(screen.getByText('-old text')).toBeVisible()
})

test('shell approval shows the full command with wrapped lines', () => {
  const command = 'Get-ChildItem -File | Select-Object Name,Length'
  render(
    <AgentPermissionCard
      isPending={false}
      permission={{
        ...permission,
        action: 'shell',
        resources: [command],
        metadata: undefined,
      }}
      onReply={vi.fn()}
      onEnableAuto={vi.fn()}
    />
  )
  expect(screen.getByText(command)).toBeVisible()
})

test.each([
  ['Allow once', 'once'],
  ['Deny', 'reject'],
] as const)(
  '%s answers the current request without enabling Auto',
  async (label, decision) => {
    const user = userEvent.setup()
    const onReply = vi.fn().mockResolvedValue(undefined)
    const onEnableAuto = vi.fn()
    render(
      <AgentPermissionCard
        isPending={false}
        permission={permission}
        onReply={onReply}
        onEnableAuto={onEnableAuto}
      />
    )
    await user.click(screen.getByRole('button', { name: label }))
    expect(onReply).toHaveBeenCalledWith(permission.id, decision)
    expect(onEnableAuto).not.toHaveBeenCalled()
  }
)

test('the approval dropdown supports keyboard selection and enables Auto only after approval succeeds', async () => {
  const user = userEvent.setup()
  let complete: () => void = () => {
    throw new Error('Approval not started')
  }
  const onReply = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve
      })
  )
  const onEnableAuto = vi.fn()
  render(
    <AgentPermissionCard
      isPending={false}
      permission={permission}
      onReply={onReply}
      onEnableAuto={onEnableAuto}
    />
  )
  const trigger = screen.getByRole('button', { name: 'More approval options' })
  await user.click(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  expect(
    screen.getByRole('menuitem', { name: /Allow and switch to Auto/ })
  ).toBeVisible()
  expect(
    screen.getByText('Approve future requests in this session.')
  ).toBeVisible()
  expect(onReply).not.toHaveBeenCalled()
  await user.keyboard('{ArrowDown}{Enter}')
  await waitFor(() =>
    expect(onReply).toHaveBeenCalledWith(permission.id, 'once')
  )
  expect(onEnableAuto).not.toHaveBeenCalled()
  for (const label of ['Allow once', 'Deny', 'More approval options']) {
    expect(screen.getByRole('button', { name: label })).toBeDisabled()
  }
  await act(async () => complete())
  expect(onEnableAuto).toHaveBeenCalledTimes(1)
})

test('failed approval keeps Auto disabled and lets the user retry', async () => {
  const user = userEvent.setup()
  const onReply = vi.fn().mockRejectedValue(new Error('Network unavailable'))
  const onEnableAuto = vi.fn()
  render(
    <AgentPermissionCard
      isPending={false}
      permission={permission}
      onReply={onReply}
      onEnableAuto={onEnableAuto}
    />
  )
  await user.click(
    screen.getByRole('button', { name: 'More approval options' })
  )
  await user.click(
    screen.getByRole('menuitem', { name: /Allow and switch to Auto/ })
  )
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeEnabled()
  )
  expect(onReply).toHaveBeenCalledTimes(1)
  expect(onEnableAuto).not.toHaveBeenCalled()
})
