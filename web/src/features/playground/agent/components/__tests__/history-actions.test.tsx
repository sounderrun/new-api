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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'

import { AgentWorkspace } from '../../index'
import type { AgentSession } from '../../types'

const api = vi.hoisted(() => ({
  getAgentSessions: vi.fn(),
  getAgentModels: vi.fn(),
  getAgentMessages: vi.fn(),
  getAgentPermissions: vi.fn(),
  getAgentExtensions: vi.fn(),
  changeAgentMessage: vi.fn(),
  undoAgentMessageChange: vi.fn(),
  resumeAgentResponse: vi.fn(),
  replyAgentPermission: vi.fn(),
}))

vi.mock('../../api', async (original) => ({
  ...(await original<typeof import('../../api')>()),
  ...api,
}))

vi.mock('sse.js', () => ({
  SSE: class {
    static CLOSED = 2
    addEventListener() {}
    stream() {}
    close() {}
  },
}))

const original: AgentSession = {
  id: 'ses_original',
  title: 'History test',
  model: { id: 'gemini-2.5-flash', providerID: 'playground' },
  location: { directory: 'C:\\fixture' },
  time: { created: 1, updated: 2, idle: 2 },
}
const revised: AgentSession = {
  ...original,
  id: 'ses_revised',
  metadata: { playgroundHistoryParent: original.id },
}
const messages = [
  {
    id: 'msg_user',
    type: 'user',
    text: 'Original prompt',
    time: { created: 1 },
  },
  {
    id: 'msg_reply',
    type: 'assistant',
    content: [{ type: 'text', text: '**Agent reply**' }],
    time: { created: 1, completed: 2 },
  },
  { id: 'msg_idle', type: 'idle', outcome: 'succeeded', time: { created: 2 } },
]
let visible: AgentSession

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  localStorage.setItem('playground_agent_selected_session', original.id)
  visible = original
  api.getAgentSessions.mockImplementation(async () => [visible])
  api.getAgentModels.mockResolvedValue(['gemini-2.5-flash'])
  api.getAgentMessages.mockImplementation(async (id: string) =>
    id === original.id ? messages : [messages[0], messages[2]]
  )
  api.getAgentPermissions.mockResolvedValue([])
  api.getAgentExtensions.mockResolvedValue({
    skills: [],
    commands: [],
    mcp: [],
    plugins: [],
  })
})

function renderWorkspace() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <AgentWorkspace />
    </QueryClientProvider>
  )
}

test('opening Context while an approval is pending keeps all reply controls disabled', async () => {
  const user = userEvent.setup()
  let complete: () => void = () => {
    throw new Error('Approval not started')
  }
  api.getAgentPermissions.mockResolvedValue([
    {
      id: 'per_edit',
      sessionID: original.id,
      action: 'edit',
      resources: ['dummy.txt'],
    },
  ])
  api.replyAgentPermission.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve
      })
  )
  renderWorkspace()
  await user.click(await screen.findByRole('button', { name: 'Allow once' }))
  await user.click(screen.getByRole('button', { name: 'Context' }))
  for (const name of ['Allow once', 'Deny', 'More approval options']) {
    expect(screen.getByRole('button', { name })).toBeDisabled()
  }
  expect(api.replyAgentPermission).toHaveBeenCalledTimes(1)
  await act(async () => complete())
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Allow once' })
    ).not.toBeInTheDocument()
  )
})

test('switching from Auto to Ask keeps an in-flight automatic approval disabled', async () => {
  const user = userEvent.setup()
  let complete: () => void = () => {
    throw new Error('Approval not started')
  }
  localStorage.setItem(
    'playground_agent_permission_modes',
    JSON.stringify({ [original.id]: 'auto' })
  )
  api.getAgentPermissions.mockResolvedValue([
    {
      id: 'per_edit',
      sessionID: original.id,
      action: 'edit',
      resources: ['dummy.txt'],
    },
  ])
  api.replyAgentPermission.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve
      })
  )
  renderWorkspace()
  await waitFor(() => expect(api.replyAgentPermission).toHaveBeenCalledTimes(1))
  await user.click(screen.getByRole('combobox', { name: 'Permission mode' }))
  await user.click(screen.getByRole('option', { name: 'Ask permissions' }))
  for (const name of ['Allow once', 'Deny', 'More approval options']) {
    expect(screen.getByRole('button', { name })).toBeDisabled()
  }
  await user.click(screen.getByRole('button', { name: 'Deny' }))
  expect(api.replyAgentPermission).toHaveBeenCalledTimes(1)
  await act(async () => complete())
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Allow once' })
    ).not.toBeInTheDocument()
  )
})

test('failed automatic approval shows a manual retry without repeating automatically', async () => {
  const user = userEvent.setup()
  localStorage.setItem(
    'playground_agent_permission_modes',
    JSON.stringify({ [original.id]: 'auto' })
  )
  api.getAgentPermissions.mockResolvedValue([
    {
      id: 'per_edit',
      sessionID: original.id,
      action: 'edit',
      resources: ['dummy.txt'],
    },
  ])
  api.replyAgentPermission
    .mockRejectedValueOnce(new Error('Network unavailable'))
    .mockResolvedValueOnce(undefined)
  renderWorkspace()
  const allow = await screen.findByRole('button', { name: 'Allow once' })
  expect(allow).toBeEnabled()
  expect(api.replyAgentPermission).toHaveBeenCalledTimes(1)
  await user.click(allow)
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Allow once' })
    ).not.toBeInTheDocument()
  )
  expect(api.replyAgentPermission).toHaveBeenCalledTimes(2)
})

test('deleting an Agent reply selects the replacement history and Undo restores the original', async () => {
  const user = userEvent.setup()
  api.changeAgentMessage.mockImplementation(async () => {
    visible = revised
    return revised
  })
  api.undoAgentMessageChange.mockImplementation(async () => {
    visible = original
    return original
  })
  renderWorkspace()
  const response = await screen.findByRole('group', {
    name: 'Assistant message',
  })
  await user.click(within(response).getByRole('button', { name: 'Delete' }))
  await screen.findByRole('button', { name: 'Undo message change' })
  expect(localStorage.getItem('playground_agent_selected_session')).toBe(
    revised.id
  )
  expect(screen.queryByText('Agent reply')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Undo message change' }))
  await screen.findByText('Agent reply')
  expect(api.undoAgentMessageChange).toHaveBeenCalledWith(revised.id)
  expect(localStorage.getItem('playground_agent_selected_session')).toBe(
    original.id
  )
})

test('failed response activation selects the recoverable history and Retry wakes that response', async () => {
  const user = userEvent.setup()
  api.changeAgentMessage.mockImplementation(async () => {
    visible = {
      ...revised,
      metadata: { ...revised.metadata, playgroundHistoryPending: true },
    }
    throw {
      response: {
        status: 503,
        data: { code: 'AGENT_HISTORY_ACTIVATION_FAILED', data: visible },
      },
    }
  })
  api.resumeAgentResponse.mockImplementation(async () => {
    visible = revised
    return revised
  })
  renderWorkspace()
  const response = await screen.findByRole('group', {
    name: 'Assistant message',
  })
  await user.click(within(response).getByRole('button', { name: 'Regenerate' }))
  await screen.findByRole('button', { name: 'Retry response' })
  expect(localStorage.getItem('playground_agent_selected_session')).toBe(
    revised.id
  )
  expect(
    screen.getByPlaceholderText('Describe a task for the agent')
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Retry response' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Retry response' })
    ).not.toBeInTheDocument()
  )
  expect(api.resumeAgentResponse).toHaveBeenCalledWith(revised.id)
  expect(api.changeAgentMessage).toHaveBeenCalledTimes(1)
  expect(
    screen.getByPlaceholderText('Describe a task for the agent')
  ).toBeEnabled()
})

test('finishing another session mutation preserves the selected session and its edit draft', async () => {
  const user = userEvent.setup()
  const second: AgentSession = {
    ...original,
    id: 'ses_second',
    title: 'Second session',
  }
  api.getAgentSessions.mockImplementation(async () => [visible, second])
  api.getAgentMessages.mockImplementation(async (id: string) =>
    id === second.id
      ? [
          {
            id: 'msg_second',
            type: 'user',
            text: 'Second prompt',
            time: { created: 1 },
          },
          messages[2],
        ]
      : messages
  )
  let completeChange: ((session: AgentSession) => void) | undefined
  api.changeAgentMessage.mockReturnValue(
    new Promise<AgentSession>((resolve) => {
      completeChange = resolve
    })
  )
  renderWorkspace()
  const response = await screen.findByRole('group', {
    name: 'Assistant message',
  })
  await user.click(within(response).getByRole('button', { name: 'Regenerate' }))
  await user.click(
    within(
      screen.getByRole('navigation', { name: 'Agent sessions' })
    ).getByRole('button', { name: /^Second session/ })
  )
  await screen.findByText('Second prompt')
  await user.click(
    within(screen.getByRole('group', { name: 'User message' })).getByRole(
      'button',
      { name: 'Edit' }
    )
  )
  const editor = screen.getByRole('textbox', { name: 'Edit' })
  const input = editor.querySelector<HTMLElement>('[contenteditable="true"]')
  if (!input) throw new Error('The message editor is not editable')
  input.focus()
  await user.paste('Draft ')
  await waitFor(() => expect(editor).toHaveTextContent('Draft Second prompt'))

  await act(async () => {
    visible = revised
    if (!completeChange) throw new Error('The message change has not started')
    completeChange(revised)
  })

  await waitFor(() =>
    expect(
      within(
        screen.getByRole('navigation', { name: 'Agent sessions' })
      ).getByRole('button', { name: /^Second session/ })
    ).toHaveAttribute('aria-current', 'page')
  )
  expect(localStorage.getItem('playground_agent_selected_session')).toBe(
    second.id
  )
  expect(screen.getByRole('textbox', { name: 'Edit' })).toHaveTextContent(
    'Draft Second prompt'
  )
})

test('opening Context preserves an edited prompt and Cancel restores navigation', async () => {
  const user = userEvent.setup()
  renderWorkspace()
  const prompt = await screen.findByRole('group', { name: 'User message' })
  await user.click(within(prompt).getByRole('button', { name: 'Edit' }))
  const input = screen
    .getByRole('textbox', { name: 'Edit' })
    .querySelector<HTMLElement>('[contenteditable="true"]')
  if (!input) throw new Error('The message editor is not editable')
  input.focus()
  await user.paste('Changed ')
  await user.click(screen.getByRole('button', { name: 'Context' }))
  expect(screen.getByRole('textbox', { name: 'Edit' })).toHaveTextContent(
    'Changed Original prompt'
  )
  const reply = screen.getByRole('group', { name: 'Assistant message' })
  expect(within(reply).getByRole('button', { name: 'Delete' })).toBeDisabled()
  expect(
    screen.getByRole('navigation', { name: 'Agent sessions' }).closest('aside')
  ).toHaveAttribute('inert')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.click(screen.getByRole('button', { name: 'Leave' }))
  expect(
    screen.queryByRole('textbox', { name: 'Edit' })
  ).not.toBeInTheDocument()
  expect(within(reply).getByRole('button', { name: 'Delete' })).toBeEnabled()
})

test('a failed save that restores the original session preserves the edited text', async () => {
  const user = userEvent.setup()
  api.changeAgentMessage.mockRejectedValue({
    response: {
      status: 503,
      data: { code: 'AGENT_HISTORY_SWITCH_FAILED', data: original },
    },
  })
  renderWorkspace()
  const prompt = await screen.findByRole('group', { name: 'User message' })
  await user.click(within(prompt).getByRole('button', { name: 'Edit' }))
  const input = screen
    .getByRole('textbox', { name: 'Edit' })
    .querySelector<HTMLElement>('[contenteditable="true"]')
  if (!input) throw new Error('The message editor is not editable')
  input.focus()
  await user.paste('Changed ')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(api.changeAgentMessage).toHaveBeenCalled())
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  )
  expect(screen.getByRole('textbox', { name: 'Edit' })).toHaveTextContent(
    'Changed Original prompt'
  )
  expect(localStorage.getItem('playground_agent_selected_session')).toBe(
    original.id
  )
})
