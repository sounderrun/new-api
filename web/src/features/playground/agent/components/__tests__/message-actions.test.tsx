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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ComponentProps } from 'react'
import { expect, test, vi } from 'vitest'

import type { AgentAssistantMessage } from '../../types'
import { AgentMessageView } from '../agent-message'

function TestMessage(
  props: Omit<
    ComponentProps<typeof AgentMessageView>,
    'editText' | 'onEditTextChange'
  >
) {
  const [editText, setEditText] = useState<string | null>(null)
  return (
    <AgentMessageView
      {...props}
      editText={editText}
      onEditTextChange={setEditText}
    />
  )
}

const reply: AgentAssistantMessage = {
  id: 'msg_reply',
  type: 'assistant',
  time: { created: 1, completed: 2 },
  content: [
    { type: 'reasoning', text: 'Private reasoning' },
    { type: 'text', text: '**Agent reply**' },
  ],
}

test('completed Agent replies copy only their reply text through the shared toolbar', async () => {
  const user = userEvent.setup()
  const clipboard = vi.spyOn(navigator.clipboard, 'writeText')
  render(
    <TestMessage
      isChanging={false}
      isRunning={false}
      message={reply}
      onAction={vi.fn()}
      pendingToolIds={new Set()}
    />
  )
  await user.click(screen.getByRole('button', { name: 'Copy' }))
  await waitFor(() => expect(clipboard).toHaveBeenCalledWith('**Agent reply**'))
})

test.each([
  reply,
  {
    ...reply,
    content: [{ type: 'text' as const, text: '' }, ...reply.content],
  },
])(
  'show source switches an Agent reply to raw Markdown and back to preview',
  async (message) => {
    const user = userEvent.setup()
    render(
      <TestMessage
        isChanging={false}
        isRunning={false}
        message={message}
        onAction={vi.fn()}
        pendingToolIds={new Set()}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Show source' }))
    expect(
      screen.getByRole('textbox', { name: 'Raw response' })
    ).toHaveAttribute('aria-readonly', 'true')
    expect(
      screen.getByRole('textbox', { name: 'Raw response' })
    ).toHaveTextContent('**Agent reply**')
    await user.click(screen.getByRole('button', { name: 'Show preview' }))
    expect(
      screen.queryByRole('textbox', { name: 'Raw response' })
    ).not.toBeInTheDocument()
    expect(screen.getByText('Agent reply')).toBeInTheDocument()
  }
)

test('regenerate and delete identify the selected Agent message', async () => {
  const user = userEvent.setup()
  const onAction = vi.fn().mockResolvedValue(true)
  render(
    <TestMessage
      isChanging={false}
      isRunning={false}
      message={reply}
      onAction={onAction}
      pendingToolIds={new Set()}
    />
  )
  await user.click(screen.getByRole('button', { name: 'Regenerate' }))
  expect(onAction).toHaveBeenCalledWith('msg_reply', { action: 'regenerate' })
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(onAction).toHaveBeenCalledWith('msg_reply', { action: 'delete' })
})

test('running Agent sessions disable history changes while leaving copy available', () => {
  render(
    <TestMessage
      isChanging={false}
      isRunning
      message={reply}
      onAction={vi.fn()}
      pendingToolIds={new Set()}
    />
  )
  for (const name of ['Regenerate', 'Edit', 'Delete']) {
    expect(screen.getByRole('button', { name })).toBeDisabled()
  }
  expect(screen.getByRole('button', { name: 'Copy' })).toBeEnabled()
})

test('editing an Agent prompt reuses the Chat editor and can cancel without changing history', async () => {
  const user = userEvent.setup()
  const onAction = vi.fn().mockResolvedValue(true)
  render(
    <TestMessage
      isChanging={false}
      isRunning={false}
      message={{
        id: 'msg_prompt',
        type: 'user',
        text: 'Original prompt',
        time: { created: 1 },
      }}
      onAction={onAction}
      pendingToolIds={new Set()}
    />
  )
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  expect(screen.getByRole('textbox', { name: 'Edit' })).toHaveTextContent(
    'Original prompt'
  )
  expect(screen.getByRole('button', { name: 'Save & Submit' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(
    screen.queryByRole('textbox', { name: 'Edit' })
  ).not.toBeInTheDocument()
  expect(onAction).not.toHaveBeenCalled()
})

test.each(['Save', 'Save & Submit'])(
  '%s sends the edited Agent prompt and preserves the editor when saving fails',
  async (button) => {
    const user = userEvent.setup()
    const onAction = vi.fn().mockResolvedValue(false)
    render(
      <TestMessage
        isChanging={false}
        isRunning={false}
        message={{
          id: 'msg_prompt',
          type: 'user',
          text: 'Original prompt',
          time: { created: 1 },
        }}
        onAction={onAction}
        pendingToolIds={new Set()}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const editor = screen.getByRole('textbox', { name: 'Edit' })
    const input = editor.querySelector<HTMLElement>('[contenteditable="true"]')
    if (!input) throw new Error('The message editor is not editable')
    input.focus()
    await user.paste('Changed ')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: button })).toBeEnabled()
    )
    await user.click(screen.getByRole('button', { name: button }))
    await waitFor(() =>
      expect(onAction).toHaveBeenCalledWith('msg_prompt', {
        action: 'edit',
        text: 'Changed Original prompt',
        submit: button === 'Save & Submit',
      })
    )
    expect(editor).toBeInTheDocument()
  }
)

test('a pending Agent history change disables the editor controls', async () => {
  const user = userEvent.setup()
  const props = {
    isChanging: false,
    isRunning: false,
    message: reply,
    onAction: vi.fn().mockResolvedValue(true),
    pendingToolIds: new Set<string>(),
  }
  const { rerender } = render(<TestMessage {...props} />)
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  rerender(<TestMessage {...props} isChanging />)
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  expect(screen.getByRole('textbox', { name: 'Edit' })).toHaveAttribute(
    'aria-readonly',
    'true'
  )
})
