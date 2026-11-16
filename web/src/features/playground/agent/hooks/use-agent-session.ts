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
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SSE } from 'sse.js'

import { getFreshAuthHeaders } from '@/lib/api'

import {
  getAgentEventsUrl,
  getAgentMessages,
  getAgentPermissions,
  replyAgentPermission,
  sendAgentPrompt,
  stopAgentSession,
} from '../api'
import {
  readPermissionMode,
  selectAutoApprovals,
  writePermissionMode,
} from '../lib/permission-mode'
import {
  applyAgentEvent,
  EMPTY_LIVE_STATE,
  isSessionRunning,
  mergeTimeline,
  pruneLiveState,
  type LiveState,
} from '../lib/timeline'
import type {
  AgentEvent,
  AgentMessage,
  AgentPermission,
  AgentPermissionMode,
  AgentPromptInput,
} from '../types'

export const agentDiffQueryKey = (sessionId: string) =>
  ['playground-agent', 'diff', sessionId] as const

export type PendingPrompt = { id: string; text: string; created: number }

// Events after which the persisted history has new finished content.
const SYNC_EVENTS = new Set([
  'session.inbox.delivered',
  'session.step.ended',
  'session.step.failed',
  'session.shell.ended',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
])
const DIFF_EVENTS = new Set([
  'session.tool.success',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
])
const MAX_RECONNECT_DELAY_MS = 15_000

export function useAgentSession(sessionId: string) {
  const queryClient = useQueryClient()
  const [history, setHistory] = useState<AgentMessage[]>([])
  const [live, setLive] = useState<LiveState>(EMPTY_LIVE_STATE)
  const [permissions, setPermissions] = useState<AgentPermission[]>([])
  const [pendingPrompts, setPendingPrompts] = useState<PendingPrompt[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [isConnected, setIsConnected] = useState(false)
  const [mode, setModeState] = useState<AgentPermissionMode>(() =>
    readPermissionMode(sessionId)
  )
  const [autoFailed, setAutoFailed] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const sentReplies = useRef(new Set<string>())
  const pendingReplies = useRef(new Set<string>())
  const [pendingReplyIds, setPendingReplyIds] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncGeneration = useRef(0)

  const sync = useCallback(async () => {
    const generation = ++syncGeneration.current
    try {
      const [messages, pending] = await Promise.all([
        getAgentMessages(sessionId),
        getAgentPermissions(sessionId),
      ])
      if (generation !== syncGeneration.current) return
      setHistory(messages)
      setPermissions(pending)
      setLive((current) => pruneLiveState(current, messages))
      const ids = new Set(messages.map((message) => message.id))
      setPendingPrompts((current) =>
        current.filter((prompt) => !ids.has(prompt.id))
      )
      setLoadError(null)
    } catch (error) {
      if (generation === syncGeneration.current) setLoadError(error)
    } finally {
      if (generation === syncGeneration.current) setIsLoading(false)
    }
  }, [sessionId])

  const scheduleSync = useCallback(() => {
    if (syncTimer.current) clearTimeout(syncTimer.current)
    syncTimer.current = setTimeout(() => {
      syncTimer.current = null
      void sync()
    }, 250)
  }, [sync])

  // Event stream. It has no replay, so every (re)connect resyncs history.
  // Callers key this hook's component by session, so state starts fresh.
  useEffect(() => {
    void sync()
    let source: SSE | null = null
    let disposed = false
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let delay = 1000

    const handleEvent = (event: AgentEvent) => {
      setLive((current) => applyAgentEvent(current, event))
      if (event.type === 'permission.asked') {
        const request = event.data as unknown as AgentPermission
        setPermissions((current) =>
          current.some((item) => item.id === request.id)
            ? current
            : [...current, request]
        )
      } else if (
        event.type === 'permission.replied' ||
        event.type === 'permission.rejected'
      ) {
        const id = String(event.data.requestID ?? event.data.id ?? '')
        setPermissions((current) => current.filter((item) => item.id !== id))
      }
      if (SYNC_EVENTS.has(event.type)) scheduleSync()
      if (DIFF_EVENTS.has(event.type)) {
        void queryClient.invalidateQueries({
          queryKey: agentDiffQueryKey(sessionId),
        })
      }
    }

    const connect = async () => {
      let headers: Record<string, string>
      try {
        headers = await getFreshAuthHeaders()
      } catch {
        headers = {}
      }
      if (disposed) return
      const next = new SSE(getAgentEventsUrl(sessionId), {
        headers: { ...headers, Accept: 'text/event-stream' },
        method: 'GET',
        start: false,
      })
      source = next
      next.addEventListener('open', () => {
        delay = 1000
        setIsConnected(true)
        void sync()
      })
      next.addEventListener('message', (message: MessageEvent) => {
        try {
          const parsed = JSON.parse(String(message.data)) as AgentEvent
          if (parsed && typeof parsed.type === 'string') handleEvent(parsed)
        } catch {
          // Ignore keep-alive and malformed frames.
        }
      })
      next.addEventListener(
        'readystatechange',
        (event: Event & { readyState?: number }) => {
          if (event.readyState !== SSE.CLOSED || disposed) return
          setIsConnected(false)
          reconnectTimer = setTimeout(() => void connect(), delay)
          delay = Math.min(delay * 2, MAX_RECONNECT_DELAY_MS)
        }
      )
      next.stream()
    }

    void connect()
    return () => {
      disposed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      if (syncTimer.current) clearTimeout(syncTimer.current)
      source?.close()
      setIsConnected(false)
    }
  }, [queryClient, scheduleSync, sessionId, sync])

  const reply = useCallback(
    async (requestId: string, decision: 'once' | 'reject') => {
      if (pendingReplies.current.has(requestId)) {
        throw new Error('Approval reply already pending')
      }
      pendingReplies.current.add(requestId)
      setPendingReplyIds(new Set(pendingReplies.current))
      sentReplies.current.add(requestId)
      try {
        await replyAgentPermission(sessionId, requestId, decision)
        setPermissions((current) =>
          current.filter((item) => item.id !== requestId)
        )
      } catch (error) {
        sentReplies.current.delete(requestId)
        throw error
      } finally {
        pendingReplies.current.delete(requestId)
        setPendingReplyIds(new Set(pendingReplies.current))
      }
    },
    [sessionId]
  )

  // Auto-approve runs in this page: requests wait while the tab is closed.
  // A failed automatic reply is not retried; its card is shown instead.
  useEffect(() => {
    for (const request of selectAutoApprovals(
      mode,
      permissions,
      sentReplies.current
    )) {
      sentReplies.current.add(request.id)
      pendingReplies.current.add(request.id)
      setPendingReplyIds(new Set(pendingReplies.current))
      replyAgentPermission(sessionId, request.id, 'once')
        .then(() =>
          setPermissions((current) =>
            current.filter((item) => item.id !== request.id)
          )
        )
        .finally(() => {
          pendingReplies.current.delete(request.id)
          setPendingReplyIds(new Set(pendingReplies.current))
        })
        .catch(() =>
          setAutoFailed((current) => new Set(current).add(request.id))
        )
    }
  }, [mode, permissions, sessionId])

  const setMode = useCallback(
    (next: AgentPermissionMode) => {
      writePermissionMode(sessionId, next)
      setModeState(next)
    },
    [sessionId]
  )

  const send = useCallback(
    async (input: AgentPromptInput) => {
      const ack = await sendAgentPrompt(sessionId, input)
      setLive((current) => ({ ...current, running: null }))
      const id = ack?.id
      if (id) {
        const text = input.command
          ? `/${input.command} ${input.text}`.trim()
          : input.text
        setPendingPrompts((current) => [
          ...current,
          { id, text, created: Date.now() },
        ])
      }
      scheduleSync()
    },
    [scheduleSync, sessionId]
  )

  const stop = useCallback(async () => {
    await stopAgentSession(sessionId)
    scheduleSync()
  }, [scheduleSync, sessionId])

  const messages = useMemo(() => mergeTimeline(history, live), [history, live])
  const visiblePendingPrompts = useMemo(() => {
    const ids = new Set(messages.map((message) => message.id))
    return pendingPrompts.filter((prompt) => !ids.has(prompt.id))
  }, [messages, pendingPrompts])
  const visiblePermissions = useMemo(
    () =>
      mode === 'auto'
        ? permissions.filter((item) => autoFailed.has(item.id))
        : permissions,
    [autoFailed, mode, permissions]
  )

  return {
    messages,
    pendingPrompts: visiblePendingPrompts,
    permissions: visiblePermissions,
    allPermissions: permissions,
    pendingReplyIds,
    isRunning: isSessionRunning(history, live, visiblePendingPrompts.length),
    isLoading,
    loadError,
    isConnected,
    mode,
    setMode,
    send,
    stop,
    reply,
    retry: sync,
  }
}
