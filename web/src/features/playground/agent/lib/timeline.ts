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
import type {
  AgentAssistantMessage,
  AgentAssistantPart,
  AgentEvent,
  AgentMessage,
  AgentPermission,
  AgentStructuredError,
  AgentToolContent,
  AgentToolPart,
} from '../types'

// The bridge prepends these instructions to every prompt (see
// controller/playground_agent.go). They are hidden from the user's bubble.
export const BRIDGE_PROMPT_PREFIX =
  'Never permanently delete files or folders; use the operating system Recycle Bin. Call tools directly: the runtime pauses edits and commands for approval. Do not replace tool calls with approval questions in chat. Do not bypass a rejected permission or retry an interrupted command.\n\n'

const LEGACY_BRIDGE_PROMPT_PREFIX =
  `Work only in this session's selected folder. ${BRIDGE_PROMPT_PREFIX}`

export function stripBridgePrefix(text: string): string {
  for (const prefix of [BRIDGE_PROMPT_PREFIX, LEGACY_BRIDGE_PROMPT_PREFIX]) {
    if (text.startsWith(prefix)) return text.slice(prefix.length)
  }
  return text
}

function keyParts(parts: AgentAssistantPart[]): AgentAssistantPart[] {
  const counts = { text: 0, reasoning: 0 }
  return parts.map((part) =>
    part.type === 'tool'
      ? { ...part, key: `tool:${part.id}` }
      : { ...part, key: `${part.type}:${counts[part.type]++}` }
  )
}

const DISPLAYED_TYPES = new Set(['user', 'assistant', 'shell', 'idle'])

/** Keep the message kinds the timeline renders; strip injected prompt text. */
export function normalizeMessages(raw: unknown[]): AgentMessage[] {
  const messages: AgentMessage[] = []
  for (const item of raw) {
    const message = item as AgentMessage
    if (!message || !DISPLAYED_TYPES.has(message.type)) continue
    if (message.type === 'user') {
      messages.push({ ...message, text: stripBridgePrefix(message.text ?? '') })
    } else if (message.type === 'assistant') {
      messages.push({ ...message, content: keyParts(message.content ?? []) })
    } else {
      messages.push(message)
    }
  }
  return messages
}

// ---------------------------------------------------------------------------
// Live stream state
// ---------------------------------------------------------------------------

export type LivePart = AgentAssistantPart & { key: string }

export type LiveMessage = Omit<AgentAssistantMessage, 'content'> & {
  content: LivePart[]
  /** True when the stream delivered this message from its first step event. */
  complete: boolean
}

export type LiveState = {
  messages: Record<string, LiveMessage>
  order: string[]
  /** null until an execution event arrives; then the stream's run state. */
  running: boolean | null
}

export const EMPTY_LIVE_STATE: LiveState = {
  messages: {},
  order: [],
  running: null,
}

const str = (value: unknown, fallback = '') =>
  typeof value === 'string' ? value : fallback
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

function toError(value: unknown, fallback: string): AgentStructuredError {
  const error = record(value)
  return {
    type: str(error.type, 'error'),
    message: str(error.message, fallback),
  }
}

function withMessage(
  state: LiveState,
  id: string,
  update: (message: LiveMessage) => LiveMessage,
  init?: Partial<LiveMessage>
): LiveState {
  const existing = state.messages[id]
  const base: LiveMessage = existing ?? {
    type: 'assistant',
    id,
    time: { created: Date.now() },
    content: [],
    complete: false,
    ...init,
  }
  return {
    ...state,
    messages: { ...state.messages, [id]: update(base) },
    order: existing ? state.order : [...state.order, id],
  }
}

function withPart(
  message: LiveMessage,
  key: string,
  create: () => AgentAssistantPart,
  update: (part: LivePart) => AgentAssistantPart
): LiveMessage {
  const index = message.content.findIndex((part) => part.key === key)
  const content = [...message.content]
  if (index === -1) {
    content.push({ ...update({ ...create(), key }), key })
  } else {
    content[index] = { ...update(content[index]), key }
  }
  return { ...message, content }
}

function updateTool(
  message: LiveMessage,
  id: string,
  name: string | undefined,
  update: (part: AgentToolPart) => AgentToolPart
): LiveMessage {
  return withPart(
    message,
    `tool:${id}`,
    () => ({
      type: 'tool',
      id,
      name: name ?? 'tool',
      state: { status: 'streaming', input: '' },
    }),
    (part) => update(part as AgentToolPart & LivePart)
  )
}

function textKind(type: string): 'text' | 'reasoning' | null {
  if (type.startsWith('session.text.')) return 'text'
  if (type.startsWith('session.reasoning.')) return 'reasoning'
  return null
}

/** Fold one bridge SSE event into the live overlay. */
export function applyAgentEvent(
  state: LiveState,
  event: AgentEvent
): LiveState {
  const data = record(event.data)
  const messageId = str(data.assistantMessageID)

  switch (event.type) {
    case 'session.execution.started':
      return { ...state, running: true }
    case 'session.execution.succeeded':
    case 'session.execution.failed':
    case 'session.execution.interrupted':
      return { ...state, running: false }
  }
  if (!messageId) return state

  if (event.type === 'session.step.started') {
    const model = record(data.model)
    return withMessage(state, messageId, (message) => message, {
      time: {
        created: typeof data.started === 'number' ? data.started : Date.now(),
      },
      model: model.id ? { id: str(model.id) } : undefined,
      complete: true,
    })
  }
  if (event.type === 'session.step.ended') {
    return withMessage(state, messageId, (message) => ({
      ...message,
      finish: str(data.finish) || undefined,
      time: { ...message.time, completed: Date.now() },
    }))
  }
  if (event.type === 'session.step.failed') {
    return withMessage(state, messageId, (message) => ({
      ...message,
      error: toError(data.error, 'The step failed'),
      time: { ...message.time, completed: Date.now() },
    }))
  }

  const kind = textKind(event.type)
  if (kind) {
    const ordinal = typeof data.ordinal === 'number' ? data.ordinal : 0
    const phase = event.type.slice(event.type.lastIndexOf('.') + 1)
    return withMessage(state, messageId, (message) =>
      withPart(
        message,
        `${kind}:${ordinal}`,
        () => ({ type: kind, text: '' }),
        (part) => {
          const current = part as LivePart & { text: string }
          if (phase === 'delta') {
            return { ...current, text: current.text + str(data.delta) }
          }
          if (phase === 'ended') {
            return { ...current, text: str(data.text, current.text) }
          }
          return current
        }
      )
    )
  }

  const toolId = str(data.id)
  if (!event.type.startsWith('session.tool.') || !toolId) return state
  const name = str(data.name) || undefined

  return withMessage(state, messageId, (message) =>
    updateTool(message, toolId, name, (part) => {
      const input = part.state.status === 'streaming' ? {} : part.state.input
      switch (event.type) {
        case 'session.tool.input.delta':
          return part.state.status === 'streaming'
            ? {
                ...part,
                state: {
                  status: 'streaming',
                  input: part.state.input + str(data.delta),
                },
              }
            : part
        case 'session.tool.input.ended':
          return part.state.status === 'streaming'
            ? {
                ...part,
                state: { status: 'streaming', input: str(data.text) },
              }
            : part
        case 'session.tool.called':
          return {
            ...part,
            state: { status: 'running', input: record(data.input) },
          }
        case 'session.tool.progress':
          return part.state.status === 'running'
            ? {
                ...part,
                state: {
                  ...part.state,
                  metadata: {
                    ...part.state.metadata,
                    ...record(data.metadata),
                  },
                },
              }
            : part
        case 'session.tool.success':
          return {
            ...part,
            state: {
              status: 'completed',
              input,
              content: (data.content as AgentToolContent[]) ?? [],
              metadata: record(data.metadata),
            },
          }
        case 'session.tool.failed':
          return {
            ...part,
            state: {
              status: 'error',
              input,
              error: toError(data.error, 'The tool failed'),
            },
          }
        default:
          return part
      }
    })
  )
}

/**
 * History is authoritative. A streamed message replaces its history copy
 * only while the history copy is unfinished and the stream saw the whole
 * message; streamed messages missing from history are appended.
 */
export function mergeTimeline(
  history: AgentMessage[],
  live: LiveState
): AgentMessage[] {
  const historyIds = new Set(history.map((message) => message.id))
  const toMessage = (message: LiveMessage): AgentAssistantMessage => message
  const merged = history.map((message) => {
    const streamed = live.messages[message.id]
    if (
      !streamed ||
      message.type !== 'assistant' ||
      message.time.completed ||
      !streamed.complete
    ) {
      return message
    }
    return toMessage(streamed)
  })
  for (const id of live.order) {
    if (!historyIds.has(id)) merged.push(toMessage(live.messages[id]))
  }
  return merged
}

/** Drop streamed messages that history now holds in finished form. */
export function pruneLiveState(
  live: LiveState,
  history: AgentMessage[]
): LiveState {
  const finished = new Set(
    history
      .filter(
        (message) => message.type !== 'assistant' || message.time.completed
      )
      .map((message) => message.id)
  )
  const order = live.order.filter((id) => !finished.has(id))
  if (order.length === live.order.length) return live
  const messages: Record<string, LiveMessage> = {}
  for (const id of order) messages[id] = live.messages[id]
  return { ...live, messages, order }
}

/** A turn is running until the history ends with an idle marker. */
export function isHistoryRunning(history: AgentMessage[]): boolean {
  const last = history.at(-1)
  return Boolean(last && last.type !== 'idle')
}

export function isSessionRunning(
  history: AgentMessage[],
  live: LiveState,
  pendingPrompts: number
): boolean {
  if (pendingPrompts > 0) return true
  return live.running ?? isHistoryRunning(history)
}

// ---------------------------------------------------------------------------
// Presentation helpers
// ---------------------------------------------------------------------------

export function getFolderName(directory: string): string {
  return (
    directory
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .at(-1) || directory
  )
}

const PATCH_FILE_LINE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm
const TOOL_ARGUMENT_KEYS = [
  'command',
  'filePath',
  'file_path',
  'path',
  'file',
  'pattern',
  'query',
  'url',
  'description',
]

/** Claude Code style one-line label, e.g. `Shell(Get-Content notes.txt)`. */
export function getToolTitle(part: AgentToolPart): string {
  const label = part.name
    ? part.name.charAt(0).toUpperCase() + part.name.slice(1)
    : 'Tool'
  const input = part.state.status === 'streaming' ? {} : part.state.input
  let argument = ''
  const patchText = input.patchText
  if (typeof patchText === 'string') {
    const files = Array.from(patchText.matchAll(PATCH_FILE_LINE), (match) =>
      match[1].trim()
    )
    if (files.length > 0) {
      argument =
        files.length > 1 ? `${files[0]} +${files.length - 1}` : files[0]
    }
  }
  for (const key of TOOL_ARGUMENT_KEYS) {
    if (argument) break
    const value = input[key]
    if (typeof value === 'string' && value.trim()) argument = value.trim()
  }
  const firstLine = argument.split(/\r?\n/)[0]
  const short = firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine
  return short ? `${label}(${short})` : label
}

export type ToolViewState =
  | 'input-streaming'
  | 'input-available'
  | 'approval-requested'
  | 'output-available'
  | 'output-error'

export function getToolViewState(
  part: AgentToolPart,
  pendingToolIds: ReadonlySet<string>
): ToolViewState {
  if (pendingToolIds.has(part.id)) return 'approval-requested'
  switch (part.state.status) {
    case 'streaming':
      return 'input-streaming'
    case 'running':
      return 'input-available'
    case 'completed':
      return 'output-available'
    case 'error':
      return 'output-error'
  }
}

export function getPendingToolIds(permissions: AgentPermission[]): Set<string> {
  const ids = new Set<string>()
  for (const permission of permissions) {
    if (permission.source?.id) ids.add(permission.source.id)
  }
  return ids
}

export function getToolText(content: AgentToolContent[] | undefined): string {
  return (content ?? [])
    .map((item) => (item.type === 'text' ? item.text : (item.name ?? item.uri)))
    .join('\n')
}

export type ToolFilePatch = { file: string; patch: string }

/** Per-file patches that edit tools attach to their metadata. */
export function getToolPatches(part: AgentToolPart): ToolFilePatch[] {
  if (part.state.status === 'streaming') return []
  const files = part.state.metadata?.files
  if (!Array.isArray(files)) return []
  return files.flatMap((item) => {
    const file = record(item)
    return typeof file.file === 'string' && typeof file.patch === 'string'
      ? [{ file: file.file, patch: file.patch }]
      : []
  })
}
