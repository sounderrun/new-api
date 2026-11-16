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
import { CircleAlertIcon, CircleStopIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CodeBlock,
  CodeBlockCopyButton,
} from '@/components/ai-elements/code-block'
import { Message, MessageContent } from '@/components/ai-elements/message'
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from '@/components/ai-elements/reasoning'
import { Response } from '@/components/ai-elements/response'

import { MessageActions } from '../../components/message/message-actions'
import { PlaygroundMessageEditor } from '../../components/message/playground-message-editor'
import type { Message as ChatMessage } from '../../types'
import type { AgentMessage, AgentMessageAction } from '../types'
import { AgentToolStep } from './agent-tool-step'

type AgentMessageViewProps = {
  message: AgentMessage
  pendingToolIds: ReadonlySet<string>
  isRunning: boolean
  isChanging: boolean
  onAction: (messageId: string, input: AgentMessageAction) => Promise<boolean>
  editText: string | null
  onEditTextChange: (text: string | null) => void
}

export function AgentMessageView(props: AgentMessageViewProps) {
  const { t } = useTranslation()
  const { message } = props
  const editText = props.editText
  const setEditText = props.onEditTextChange
  const [isSourceVisible, setSourceVisible] = useState(false)

  if (message.type === 'idle') {
    if (message.outcome === 'succeeded') return null
    const interrupted = message.outcome === 'interrupted'
    return (
      <div className='text-muted-foreground flex items-center gap-2 text-xs'>
        {interrupted ? (
          <CircleStopIcon className='size-3.5' />
        ) : (
          <CircleAlertIcon className='text-destructive size-3.5' />
        )}
        <span>
          {interrupted
            ? t('Interrupted by user')
            : message.error?.message || t('The agent run failed')}
        </span>
      </div>
    )
  }

  if (message.type === 'shell') {
    return (
      <div className='rounded-lg border'>
        <div className='text-muted-foreground border-b px-3 py-2 font-mono text-xs'>
          $ {message.command}
        </div>
        {message.output?.output && (
          <pre className='max-h-80 overflow-auto p-3 font-mono text-xs whitespace-pre-wrap'>
            {message.output.output}
          </pre>
        )}
      </div>
    )
  }

  const content =
    message.type === 'user'
      ? message.text
      : message.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('\n\n')
  const isFinal = message.type === 'user' || Boolean(message.time.completed)
  const isBusy = props.isRunning || props.isChanging
  const actionMessage: ChatMessage = {
    key: message.id,
    from: message.type,
    versions: [{ id: message.id, content }],
    status: isFinal ? 'complete' : 'streaming',
  }
  const saveEdit = async (text: string, submit = false) => {
    if (isBusy) return
    if (await props.onAction(message.id, { action: 'edit', text, submit })) {
      setEditText(null)
    }
  }
  const editor = (
    <PlaygroundMessageEditor
      editText={editText ?? content}
      isSaving={isBusy}
      message={actionMessage}
      onCancelEdit={() => setEditText(null)}
      onEditTextChange={setEditText}
      onSaveEdit={(text) => void saveEdit(text)}
      onSaveEditAndSubmit={(text) => void saveEdit(text, true)}
      originalText={content}
    />
  )
  const actions = editText === null && (
    <MessageActions
      alwaysVisible={false}
      className='mt-1.5'
      isGenerating={isBusy}
      isSourceVisible={isSourceVisible}
      message={actionMessage}
      onDelete={() => void props.onAction(message.id, { action: 'delete' })}
      onEdit={() => setEditText(content)}
      onRegenerate={() =>
        void props.onAction(message.id, { action: 'regenerate' })
      }
      onToggleSource={() => setSourceVisible((current) => !current)}
    />
  )

  if (message.type === 'user') {
    return (
      <Message aria-label={t('User message')} from='user' role='group'>
        <div className='flex w-full min-w-0 flex-col items-end'>
          {editText !== null ? (
            editor
          ) : (
            <MessageContent className='rounded-xl text-sm' variant='flat'>
              <div className='py-1 whitespace-pre-wrap'>{message.text}</div>
            </MessageContent>
          )}
          {actions}
        </div>
      </Message>
    )
  }

  const firstTextIndex = message.content.findIndex(
    (part) => part.type === 'text' && Boolean(part.text)
  )
  return (
    <div
      aria-label={t('Assistant message')}
      className='group is-assistant flex min-w-0 flex-col gap-3'
      role='group'
    >
      {editText !== null
        ? editor
        : message.content.map((part, index) => {
            const key = part.key ?? `${part.type}-${index}`
            if (part.type === 'tool') {
              return (
                <AgentToolStep
                  key={key}
                  part={part}
                  pendingToolIds={props.pendingToolIds}
                />
              )
            }
            if (part.type === 'reasoning') {
              if (!part.text.trim()) return null
              return (
                <Reasoning
                  key={key}
                  className='mb-0'
                  defaultOpen={false}
                  isStreaming={!isFinal && !part.time?.completed}
                >
                  <ReasoningTrigger />
                  <ReasoningContent>{part.text}</ReasoningContent>
                </Reasoning>
              )
            }
            if (!part.text) return null
            if (isSourceVisible) {
              if (index !== firstTextIndex) return null
              return (
                <CodeBlock
                  key={key}
                  code={content}
                  defaultCollapsed={false}
                  language='markdown'
                  showLineNumbers
                  showToolbar
                  title={t('Raw response')}
                >
                  <CodeBlockCopyButton />
                </CodeBlock>
              )
            }
            return (
              <Message key={key} from='assistant'>
                <MessageContent className='w-full' variant='flat'>
                  <Response final={isFinal} parserId={`${message.id}-${key}`}>
                    {part.text}
                  </Response>
                </MessageContent>
              </Message>
            )
          })}
      {message.error && (
        <div className='text-destructive flex items-center gap-2 text-xs'>
          <CircleAlertIcon className='size-3.5' />
          <span>{message.error.message}</span>
        </div>
      )}
      {actions}
    </div>
  )
}
