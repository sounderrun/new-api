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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BlocksIcon,
  FileDiffIcon,
  FolderIcon,
  RotateCcwIcon,
  Undo2Icon,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { Loader } from '@/components/ai-elements/loader'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { Shimmer } from '@/components/ai-elements/shimmer'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable'
import { cn } from '@/lib/utils'

import {
  changeAgentMessage,
  getAgentErrorKey,
  getAgentModels,
  resumeAgentResponse,
  showAgentError,
  switchAgentModel,
  undoAgentMessageChange,
} from '../api'
import { useAgentExtensions } from '../hooks/use-agent-extensions'
import { useAgentSession } from '../hooks/use-agent-session'
import { writePermissionMode } from '../lib/permission-mode'
import { getSlashEntries } from '../lib/slash'
import { getPendingToolIds } from '../lib/timeline'
import type {
  AgentMessageAction,
  AgentMessageEdit,
  AgentSession,
} from '../types'
import { AgentChangesPanel } from './agent-changes-panel'
import { AgentComposer } from './agent-composer'
import { AgentContextPanel } from './agent-context-panel'
import { AgentMessageView } from './agent-message'
import { AgentPermissionCard } from './agent-permission-card'

type AgentSessionViewProps = {
  session: AgentSession
  onSessionReplaced: (previousId: string, session: AgentSession) => void
  editing: AgentMessageEdit | null
  onEditTextChange: (messageId: string, text: string | null) => void
}

export function AgentSessionView(props: AgentSessionViewProps) {
  const { t } = useTranslation()
  const agent = useAgentSession(props.session.id)
  const queryClient = useQueryClient()
  const [panel, setPanel] = useState<'changes' | 'context' | null>(null)
  const [model, setModel] = useState(props.session.model?.id)
  const replaceSession = (session: AgentSession) => {
    writePermissionMode(session.id, agent.mode)
    props.onSessionReplaced(props.session.id, session)
  }
  const historyError = (error: unknown, fallback: string) => {
    const replacement = (
      error as { response?: { data?: { data?: AgentSession } } }
    ).response?.data?.data
    if (replacement?.id && replacement.location?.directory) {
      replaceSession(replacement)
    } else {
      void queryClient.invalidateQueries({
        queryKey: ['playground-agent', 'sessions'],
      })
    }
    showAgentError(error, fallback)
  }
  const messageChange = useMutation({
    mutationFn: (input: { messageId: string; action: AgentMessageAction }) =>
      changeAgentMessage(props.session.id, input.messageId, input.action),
    onSuccess: replaceSession,
    onError: (error) => historyError(error, 'Failed to change the message'),
  })
  const undo = useMutation({
    mutationFn: () => undoAgentMessageChange(props.session.id),
    onSuccess: replaceSession,
    onError: (error) =>
      historyError(error, 'Failed to undo the message change'),
  })
  const resume = useMutation({
    mutationFn: () => resumeAgentResponse(props.session.id),
    onSuccess: (session) => {
      replaceSession(session)
      void agent.retry()
    },
    onError: (error) =>
      historyError(
        error,
        'The response could not start. Retry the pending response.'
      ),
  })
  const isChanging =
    messageChange.isPending || undo.isPending || resume.isPending
  const isPendingResponse = Boolean(
    props.session.metadata?.playgroundHistoryPending
  )
  const changeMessage = async (
    messageId: string,
    action: AgentMessageAction
  ): Promise<boolean> => {
    if (
      agent.isRunning ||
      isChanging ||
      isPendingResponse ||
      (props.editing && props.editing.messageId !== messageId)
    ) {
      return false
    }
    try {
      await messageChange.mutateAsync({ messageId, action })
      return true
    } catch {
      return false
    }
  }
  const modelsQuery = useQuery({
    queryKey: ['playground-agent', 'models'],
    queryFn: getAgentModels,
    staleTime: Infinity,
  })
  const extensions = useAgentExtensions(props.session.location.directory)
  const slashEntries = useMemo(
    () => getSlashEntries(extensions.data),
    [extensions.data]
  )
  const changeModel = async (next: string) => {
    await switchAgentModel(props.session.id, next)
    setModel(next)
    queryClient.setQueryData<AgentSession[]>(
      ['playground-agent', 'sessions'],
      (current) =>
        current?.map((session) =>
          session.id === props.session.id
            ? { ...session, model: { id: next, providerID: 'playground' } }
            : session
        )
    )
  }
  const togglePanel = (next: 'changes' | 'context') =>
    setPanel((current) => (current === next ? null : next))
  const pendingToolIds = useMemo(
    () => getPendingToolIds(agent.allPermissions),
    [agent.allPermissions]
  )
  const hasContent =
    agent.messages.length > 0 || agent.pendingPrompts.length > 0
  const last = agent.messages.at(-1)
  const showWorking =
    agent.isRunning &&
    agent.permissions.length === 0 &&
    !(last?.type === 'assistant' && !last.time.completed)

  const renderTimeline = () => {
    if (agent.isLoading) {
      return (
        <div className='flex justify-center py-10'>
          <Loader />
        </div>
      )
    }
    if (agent.loadError && !hasContent) {
      return (
        <ConversationEmptyState
          description={t(
            getAgentErrorKey(agent.loadError) ?? 'Failed to load this session'
          )}
          title={t('Could not load the session')}
        />
      )
    }
    if (!hasContent) {
      return (
        <ConversationEmptyState
          description={t(
            'The agent can read, edit and run commands in this folder. It asks before edits and commands unless auto-approve is on.'
          )}
          icon={<FolderIcon className='size-8' />}
          title={props.session.location.directory}
        />
      )
    }
    return (
      <>
        {agent.messages.map((message) => (
          <AgentMessageView
            key={message.id}
            editText={
              props.editing?.messageId === message.id
                ? props.editing.text
                : null
            }
            isChanging={
              isChanging ||
              isPendingResponse ||
              Boolean(props.editing && props.editing.messageId !== message.id)
            }
            isRunning={agent.isRunning}
            message={message}
            onAction={changeMessage}
            onEditTextChange={(text) =>
              props.onEditTextChange(message.id, text)
            }
            pendingToolIds={pendingToolIds}
          />
        ))}
        {agent.pendingPrompts.map((prompt) => (
          <Message key={prompt.id} from='user'>
            <MessageContent className='rounded-xl text-sm' variant='flat'>
              <div className='py-1 whitespace-pre-wrap'>{prompt.text}</div>
            </MessageContent>
          </Message>
        ))}
      </>
    )
  }

  const conversation = (
    <div className='flex h-full min-h-0 flex-col'>
      <Conversation>
        <ConversationContent className='mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6'>
          {renderTimeline()}
          {showWorking && (
            <Shimmer className='text-sm'>{t('Working…')}</Shimmer>
          )}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <div className='mx-auto w-full max-w-3xl space-y-3 px-4 pb-4'>
        {isPendingResponse && (
          <Alert>
            <AlertDescription>
              {t('The response could not start. Retry the pending response.')}
            </AlertDescription>
          </Alert>
        )}
        {agent.permissions.map((permission) => (
          <AgentPermissionCard
            key={permission.id}
            isPending={agent.pendingReplyIds.has(permission.id)}
            onEnableAuto={() => agent.setMode('auto')}
            onReply={agent.reply}
            permission={permission}
          />
        ))}
        <AgentComposer
          disabled={isChanging || isPendingResponse || Boolean(props.editing)}
          isRunning={agent.isRunning}
          mode={agent.mode}
          model={model}
          models={modelsQuery.data ?? []}
          onModeChange={agent.setMode}
          onModelChange={changeModel}
          onSend={agent.send}
          onStop={agent.stop}
          slashEntries={slashEntries}
        />
      </div>
    </div>
  )

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <header className='flex h-11 shrink-0 items-center justify-between gap-3 border-b px-4'>
        <div className='flex min-w-0 items-center gap-2'>
          <span
            aria-label={
              agent.isConnected ? t('Live updates on') : t('Reconnecting…')
            }
            className={cn(
              'size-2 shrink-0 rounded-full',
              agent.isConnected ? 'bg-emerald-500' : 'bg-muted-foreground/40'
            )}
            role='status'
            title={
              agent.isConnected ? t('Live updates on') : t('Reconnecting…')
            }
          />
          <span className='truncate text-sm font-medium'>
            {props.session.title || t('Untitled session')}
          </span>
          <span className='text-muted-foreground hidden truncate font-mono text-xs md:inline'>
            {props.session.location.directory}
          </span>
        </div>
        <div className='flex shrink-0 items-center gap-1'>
          {isPendingResponse && (
            <Button
              disabled={isChanging}
              onClick={() => resume.mutate()}
              size='sm'
              variant='ghost'
            >
              <RotateCcwIcon />
              {t('Retry response')}
            </Button>
          )}
          {props.session.metadata?.playgroundHistoryParent && (
            <Button
              aria-label={t('Undo message change')}
              disabled={
                isChanging ||
                agent.isRunning ||
                isPendingResponse ||
                Boolean(props.editing)
              }
              onClick={() => undo.mutate()}
              size='sm'
              title={t(
                'Restore the previous conversation. File changes are kept.'
              )}
              variant='ghost'
            >
              <Undo2Icon />
              {t('Undo')}
            </Button>
          )}
          <Button
            aria-pressed={panel === 'context'}
            onClick={() => togglePanel('context')}
            size='sm'
            variant={panel === 'context' ? 'secondary' : 'ghost'}
          >
            <BlocksIcon />
            {t('Context')}
          </Button>
          <Button
            aria-pressed={panel === 'changes'}
            onClick={() => togglePanel('changes')}
            size='sm'
            variant={panel === 'changes' ? 'secondary' : 'ghost'}
          >
            <FileDiffIcon />
            {t('Changes')}
          </Button>
        </div>
      </header>
      <div className='min-h-0 flex-1'>
        {panel ? (
          <ResizablePanelGroup orientation='horizontal'>
            <ResizablePanel defaultSize='62' minSize='35'>
              {conversation}
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel defaultSize='38' minSize='20'>
              {panel === 'changes' && (
                <AgentChangesPanel
                  onClose={() => setPanel(null)}
                  sessionId={props.session.id}
                />
              )}
              {panel === 'context' && (
                <AgentContextPanel
                  directory={props.session.location.directory}
                  onClose={() => setPanel(null)}
                />
              )}
            </ResizablePanel>
          </ResizablePanelGroup>
        ) : (
          conversation
        )}
      </div>
    </div>
  )
}
