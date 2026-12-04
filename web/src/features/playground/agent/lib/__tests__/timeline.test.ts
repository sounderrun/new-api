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
import { describe, expect, test } from 'vitest'

import type {
  AgentAssistantMessage,
  AgentEvent,
  AgentMessage,
  AgentToolPart,
} from '../../types'
import {
  applyAgentEvent,
  BRIDGE_PROMPT_PREFIX,
  EMPTY_LIVE_STATE,
  getFolderName,
  getToolTitle,
  getToolViewState,
  isSessionRunning,
  mergeTimeline,
  normalizeMessages,
  pruneLiveState,
  type LiveState,
} from '../timeline'

const SESSION = 'ses_one'
const MESSAGE = 'msg_assistant'

const event = (
  type: string,
  data: Record<string, unknown> = {}
): AgentEvent => ({
  type,
  data: { sessionID: SESSION, ...data },
})
const step = (type: string, data: Record<string, unknown> = {}) =>
  event(type, { assistantMessageID: MESSAGE, ...data })

const fold = (events: AgentEvent[], start: LiveState = EMPTY_LIVE_STATE) =>
  events.reduce(applyAgentEvent, start)

// Event order captured from the OpenCode v2.1.4 runtime through the bridge.
const EDIT_TURN = [
  event('session.execution.started'),
  step('session.step.started', {
    agent: 'build',
    model: { id: 'gpt-6.1-sol', providerID: 'playground' },
    started: 100,
  }),
  step('session.tool.input.started', { id: 'call_1', name: 'patch' }),
  step('session.tool.input.ended', { id: 'call_1', text: '{"patchText":"…"}' }),
  step('session.tool.called', {
    id: 'call_1',
    input: {
      patchText:
        '*** Begin Patch\n*** Add File: notes.txt\n+hello\n*** End Patch',
    },
    executed: false,
  }),
  step('session.tool.success', {
    id: 'call_1',
    content: [
      {
        type: 'text',
        text: 'Success. Updated the following files:\nA notes.txt',
      },
    ],
    metadata: {
      files: [{ file: 'notes.txt', patch: '@@ -0,0 +1 @@\n+hello\n' }],
    },
  }),
  step('session.text.started', { ordinal: 0 }),
  step('session.text.delta', { ordinal: 0, delta: 'Created ' }),
  step('session.text.delta', { ordinal: 0, delta: 'notes.txt' }),
  step('session.step.ended', { finish: 'stop' }),
  event('session.execution.succeeded'),
]

describe('normalizeMessages', () => {
  test('hides bridge instructions, unrendered kinds and keys assistant parts', () => {
    const messages = normalizeMessages([
      { type: 'agent-switched', id: 'm0', time: { created: 1 } },
      {
        type: 'user',
        id: 'm1',
        time: { created: 2 },
        text: `${BRIDGE_PROMPT_PREFIX}Fix the bug`,
      },
      {
        type: 'assistant',
        id: 'm2',
        time: { created: 3, completed: 4 },
        content: [
          { type: 'reasoning', text: 'thinking' },
          { type: 'text', text: 'a' },
          {
            type: 'tool',
            id: 'call_1',
            name: 'shell',
            state: { status: 'running', input: {} },
          },
          { type: 'text', text: 'b' },
        ],
      },
      { type: 'idle', id: 'm3', time: { created: 5 }, outcome: 'succeeded' },
    ])

    expect(messages.map((message) => message.type)).toEqual([
      'user',
      'assistant',
      'idle',
    ])
    expect((messages[0] as { text: string }).text).toBe('Fix the bug')
    expect(
      (messages[1] as AgentAssistantMessage).content.map((part) => part.key)
    ).toEqual(['reasoning:0', 'text:0', 'tool:call_1', 'text:1'])
  })

  test('keeps user text that does not start with the bridge prefix', () => {
    const [message] = normalizeMessages([
      { type: 'user', id: 'm1', time: { created: 1 }, text: 'plain' },
    ])
    expect((message as { text: string }).text).toBe('plain')
  })

  test('strips the legacy folder-restricted bridge prefix too', () => {
    const [message] = normalizeMessages([
      {
        type: 'user',
        id: 'm1',
        time: { created: 1 },
        text: `Work only in this session's selected folder. ${BRIDGE_PROMPT_PREFIX}Fix it`,
      },
    ])
    expect((message as { text: string }).text).toBe('Fix it')
  })
})

describe('applyAgentEvent', () => {
  test('builds a complete assistant message from a streamed edit turn', () => {
    const live = fold(EDIT_TURN)
    const message = live.messages[MESSAGE]

    expect(live.running).toBe(false)
    expect(live.order).toEqual([MESSAGE])
    expect(message.complete).toBe(true)
    expect(message.model).toEqual({ id: 'gpt-6.1-sol' })
    expect(message.finish).toBe('stop')
    expect(message.time.completed).toBeTypeOf('number')
    expect(message.content.map((part) => part.key)).toEqual([
      'tool:call_1',
      'text:0',
    ])
    const tool = message.content[0] as AgentToolPart
    expect(tool.name).toBe('patch')
    expect(tool.state.status).toBe('completed')
    expect(
      tool.state.status === 'completed' && tool.state.input
    ).toHaveProperty('patchText')
    expect(message.content[1]).toMatchObject({
      type: 'text',
      text: 'Created notes.txt',
    })
  })

  test('marks a run as active between execution start and end', () => {
    expect(fold([event('session.execution.started')]).running).toBe(true)
    expect(
      fold([
        event('session.execution.started'),
        event('session.execution.interrupted'),
      ]).running
    ).toBe(false)
  })

  test('text.ended replaces partial deltas with the final text', () => {
    const live = fold([
      step('session.text.delta', { ordinal: 0, delta: 'Hel' }),
      step('session.text.ended', { ordinal: 0, text: 'Hello' }),
    ])
    expect(live.messages[MESSAGE].content[0]).toMatchObject({ text: 'Hello' })
    // Joined mid-step: the stream did not see the message start.
    expect(live.messages[MESSAGE].complete).toBe(false)
  })

  test('streams reasoning separately from text', () => {
    const live = fold([
      step('session.step.started', { started: 1 }),
      step('session.reasoning.delta', { ordinal: 0, delta: 'plan' }),
      step('session.text.delta', { ordinal: 0, delta: 'answer' }),
    ])
    expect(live.messages[MESSAGE].content).toMatchObject([
      { type: 'reasoning', text: 'plan' },
      { type: 'text', text: 'answer' },
    ])
  })

  test('records tool failures with their error message', () => {
    const live = fold([
      step('session.step.started', { started: 1 }),
      step('session.tool.input.started', { id: 'call_2', name: 'shell' }),
      step('session.tool.called', {
        id: 'call_2',
        input: { command: 'exit 1' },
      }),
      step('session.tool.failed', {
        id: 'call_2',
        error: { type: 'tool', message: 'rejected by user' },
      }),
    ])
    const tool = live.messages[MESSAGE].content[0] as AgentToolPart
    expect(tool.state).toMatchObject({
      status: 'error',
      input: { command: 'exit 1' },
      error: { message: 'rejected by user' },
    })
  })

  test('ignores events without a message and unknown event types', () => {
    const start = fold([step('session.step.started', { started: 1 })])
    expect(applyAgentEvent(start, event('session.usage.updated'))).toBe(start)
    expect(applyAgentEvent(start, step('session.unknown.kind'))).toBe(start)
  })
})

describe('mergeTimeline', () => {
  const user: AgentMessage = {
    type: 'user',
    id: 'msg_user',
    time: { created: 1 },
    text: 'hi',
  }
  const partial: AgentAssistantMessage = {
    type: 'assistant',
    id: MESSAGE,
    time: { created: 2 },
    content: [{ type: 'text', text: 'Created', key: 'text:0' }],
  }

  test('appends streamed messages that history does not have yet', () => {
    const live = fold(EDIT_TURN)
    const merged = mergeTimeline([user], live)
    expect(merged.map((message) => message.id)).toEqual(['msg_user', MESSAGE])
  })

  test('prefers a fully streamed copy over unfinished history', () => {
    const merged = mergeTimeline([user, partial], fold(EDIT_TURN))
    expect((merged[1] as AgentAssistantMessage).content).toHaveLength(2)
  })

  test('keeps unfinished history when the stream joined mid-message', () => {
    const live = fold([step('session.text.delta', { ordinal: 0, delta: '!' })])
    const merged = mergeTimeline([user, partial], live)
    expect(merged[1]).toBe(partial)
  })

  test('keeps finished history over the streamed copy', () => {
    const finished = { ...partial, time: { created: 2, completed: 3 } }
    const merged = mergeTimeline([user, finished], fold(EDIT_TURN))
    expect(merged[1]).toBe(finished)
  })

  test('pruneLiveState drops messages history holds in finished form', () => {
    const live = fold(EDIT_TURN)
    expect(pruneLiveState(live, [partial]).order).toEqual([MESSAGE])
    const finished = { ...partial, time: { created: 2, completed: 3 } }
    expect(pruneLiveState(live, [finished]).order).toEqual([])
  })
})

describe('isSessionRunning', () => {
  const idle: AgentMessage = {
    type: 'idle',
    id: 'msg_idle',
    time: { created: 3 },
    outcome: 'succeeded',
  }
  const user: AgentMessage = {
    type: 'user',
    id: 'msg_user',
    time: { created: 1 },
    text: 'hi',
  }

  test('derives the run state from history until the stream reports it', () => {
    expect(isSessionRunning([], EMPTY_LIVE_STATE, 0)).toBe(false)
    expect(isSessionRunning([user], EMPTY_LIVE_STATE, 0)).toBe(true)
    expect(isSessionRunning([user, idle], EMPTY_LIVE_STATE, 0)).toBe(false)
    expect(
      isSessionRunning([user, idle], { ...EMPTY_LIVE_STATE, running: true }, 0)
    ).toBe(true)
    expect(
      isSessionRunning([user], { ...EMPTY_LIVE_STATE, running: false }, 0)
    ).toBe(false)
  })

  test('a prompt awaiting delivery counts as running', () => {
    expect(
      isSessionRunning([user, idle], { ...EMPTY_LIVE_STATE, running: false }, 1)
    ).toBe(true)
  })
})

describe('tool presentation', () => {
  const tool = (
    name: string,
    input: Record<string, unknown>
  ): AgentToolPart => ({
    type: 'tool',
    id: 'call_1',
    name,
    state: { status: 'running', input },
  })

  test('titles tools like Claude Code with their main argument', () => {
    expect(
      getToolTitle(tool('shell', { command: 'Get-Content notes.txt' }))
    ).toBe('Shell(Get-Content notes.txt)')
    expect(
      getToolTitle(
        tool('patch', {
          patchText:
            '*** Begin Patch\n*** Update File: src/app.ts\n@@\n*** End Patch',
        })
      )
    ).toBe('Patch(src/app.ts)')
    expect(
      getToolTitle(
        tool('patch', {
          patchText:
            '*** Begin Patch\n*** Add File: notes.txt\n+hi\n*** Update File: seed.txt\n@@\n*** Delete File: old.txt\n*** End Patch',
        })
      )
    ).toBe('Patch(notes.txt +2)')
    expect(getToolTitle(tool('read', { filePath: 'a.ts' }))).toBe('Read(a.ts)')
    expect(getToolTitle(tool('todo', {}))).toBe('Todo')
  })

  test('shortens long and multi-line arguments', () => {
    const title = getToolTitle(
      tool('shell', { command: `${'x'.repeat(100)}\nsecond` })
    )
    expect(title).toHaveLength('Shell()'.length + 80)
    expect(title.endsWith('…)')).toBe(true)
  })

  test('maps runtime state and pending approval to the tool badge', () => {
    const running = tool('shell', { command: 'ls' })
    expect(getToolViewState(running, new Set())).toBe('input-available')
    expect(getToolViewState(running, new Set(['call_1']))).toBe(
      'approval-requested'
    )
    expect(
      getToolViewState(
        { ...running, state: { status: 'completed', input: {}, content: [] } },
        new Set()
      )
    ).toBe('output-available')
  })

  test('getFolderName handles Windows and POSIX paths', () => {
    expect(getFolderName('C:\\Users\\me\\project')).toBe('project')
    expect(getFolderName('/home/me/project/')).toBe('project')
    expect(getFolderName('C:\\')).toBe('C:')
  })
})
