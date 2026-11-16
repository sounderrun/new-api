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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BotIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConversationEmptyState } from '@/components/ai-elements/conversation'
import { Button } from '@/components/ui/button'

import { getAgentErrorKey, getAgentModels, getAgentSessions } from './api'
import { AgentNewSessionDialog } from './components/agent-new-session-dialog'
import { AgentSessionList } from './components/agent-session-list'
import { AgentSessionView } from './components/agent-session-view'
import type { AgentMessageEdit, AgentSession } from './types'

const SESSIONS_QUERY_KEY = ['playground-agent', 'sessions'] as const
const SELECTED_SESSION_KEY = 'playground_agent_selected_session'
const LAST_DIRECTORY_KEY = 'playground_agent_last_directory'

export function AgentWorkspace() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    localStorage.getItem(SELECTED_SESSION_KEY)
  )
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editing, setEditing] = useState<AgentMessageEdit | null>(null)
  const selectedIdRef = useRef(selectedId)
  selectedIdRef.current = selectedId
  const sessionsQuery = useQuery({
    queryKey: SESSIONS_QUERY_KEY,
    queryFn: getAgentSessions,
  })
  const modelsQuery = useQuery({
    queryKey: ['playground-agent', 'models'],
    queryFn: getAgentModels,
    staleTime: Infinity,
  })
  const sessions = sessionsQuery.data ?? []
  const selected = sessions.find((session) => session.id === selectedId)

  const select = (id: string) => {
    localStorage.setItem(SELECTED_SESSION_KEY, id)
    setSelectedId(id)
  }

  const handleDeleted = (id: string) => {
    if (id !== selectedId) return
    localStorage.removeItem(SELECTED_SESSION_KEY)
    setSelectedId(null)
  }

  const handleCreated = (session: AgentSession) => {
    localStorage.setItem(LAST_DIRECTORY_KEY, session.location.directory)
    queryClient.setQueryData<AgentSession[]>(SESSIONS_QUERY_KEY, (current) => [
      session,
      ...(current ?? []).filter((item) => item.id !== session.id),
    ])
    setIsDialogOpen(false)
    select(session.id)
  }

  const handleReplaced = (previousId: string, session: AgentSession) => {
    queryClient.setQueryData<AgentSession[]>(SESSIONS_QUERY_KEY, (current) => [
      session,
      ...(current ?? []).filter(
        (item) => item.id !== previousId && item.id !== session.id
      ),
    ])
    if (selectedIdRef.current === previousId) {
      if (previousId !== session.id) setEditing(null)
      select(session.id)
    }
    void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
  }

  const listError = sessionsQuery.error
    ? t(getAgentErrorKey(sessionsQuery.error) ?? 'Failed to load sessions')
    : undefined

  return (
    <div className='flex min-h-0 flex-1'>
      <aside
        className='bg-muted/20 flex w-64 shrink-0 flex-col border-r'
        inert={Boolean(editing)}
      >
        <AgentSessionList
          errorText={listError}
          isLoading={sessionsQuery.isLoading}
          onCreate={() => setIsDialogOpen(true)}
          onDeleted={handleDeleted}
          onRetry={() => void sessionsQuery.refetch()}
          onSelect={select}
          selectedId={selected?.id ?? null}
          sessions={sessions}
        />
      </aside>
      <main className='flex min-w-0 flex-1 flex-col'>
        {selected ? (
          <AgentSessionView
            editing={editing}
            key={selected.id}
            onEditTextChange={(messageId, text) =>
              setEditing(text === null ? null : { messageId, text })
            }
            onSessionReplaced={handleReplaced}
            session={selected}
          />
        ) : (
          <ConversationEmptyState>
            <BotIcon className='text-muted-foreground size-8' />
            <div className='space-y-1'>
              <h3 className='text-sm font-medium'>{t('Agent mode')}</h3>
              <p className='text-muted-foreground max-w-md text-sm'>
                {t(
                  'Pick a folder and the agent will read files, edit them and run commands there, asking for your approval.'
                )}
              </p>
            </div>
            <Button
              disabled={!modelsQuery.data?.length}
              onClick={() => setIsDialogOpen(true)}
            >
              {t('New session')}
            </Button>
          </ConversationEmptyState>
        )}
      </main>
      {isDialogOpen && (
        <AgentNewSessionDialog
          defaultDirectory={localStorage.getItem(LAST_DIRECTORY_KEY) ?? ''}
          models={modelsQuery.data ?? []}
          onCreated={handleCreated}
          onOpenChange={setIsDialogOpen}
          open
        />
      )}
    </div>
  )
}
