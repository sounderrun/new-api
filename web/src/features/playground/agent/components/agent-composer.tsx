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
import {
  CpuIcon,
  SendIcon,
  ShieldCheckIcon,
  SquareIcon,
  ZapIcon,
} from 'lucide-react'
import { type KeyboardEvent, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  PromptInput,
  PromptInputButton,
  PromptInputFooter,
  PromptInputTextarea,
} from '@/components/ai-elements/prompt-input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'

import { showAgentError } from '../api'
import {
  filterSlashEntries,
  parseSlashInput,
  type SlashEntry,
} from '../lib/slash'
import type { AgentPermissionMode, AgentPromptInput } from '../types'

type AgentComposerProps = {
  disabled?: boolean
  isRunning: boolean
  mode: AgentPermissionMode
  model?: string
  models: string[]
  slashEntries: SlashEntry[]
  onModeChange: (mode: AgentPermissionMode) => void
  onModelChange: (model: string) => Promise<void>
  onSend: (input: AgentPromptInput) => Promise<void>
  onStop: () => Promise<void>
}

export function AgentComposer(props: AgentComposerProps) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [isStopping, setIsStopping] = useState(false)
  const [isSwitching, setIsSwitching] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [dismissedText, setDismissedText] = useState<string | null>(null)
  const suggestions = useMemo(
    () =>
      dismissedText === text
        ? []
        : filterSlashEntries(text, props.slashEntries),
    [dismissedText, props.slashEntries, text]
  )
  const active = suggestions[Math.min(activeIndex, suggestions.length - 1)]
  const canSend =
    text.trim().length > 0 && !isSending && !props.isRunning && !props.disabled

  const handleSubmit = async () => {
    const prompt = text.trim()
    if (!prompt || !canSend) return
    setIsSending(true)
    try {
      await props.onSend(parseSlashInput(prompt, props.slashEntries))
      setText('')
    } catch (error) {
      showAgentError(error, 'Failed to send the message')
    } finally {
      setIsSending(false)
    }
  }

  const handleModelChange = async (model: string) => {
    if (model === props.model) return
    setIsSwitching(true)
    try {
      await props.onModelChange(model)
    } catch (error) {
      showAgentError(error, 'Failed to switch the model')
    } finally {
      setIsSwitching(false)
    }
  }

  const complete = (entry: SlashEntry) => {
    setText(`/${entry.name} `)
    setActiveIndex(0)
  }

  // Passing onKeyDown replaces the textarea's own handler, so Enter-to-send is repeated here.
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (active) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setActiveIndex(
          (index) => (index + step + suggestions.length) % suggestions.length
        )
        return
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault()
        complete(active)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setDismissedText(text)
        return
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  const handleStop = async () => {
    setIsStopping(true)
    try {
      await props.onStop()
    } catch (error) {
      showAgentError(error, 'Failed to stop the agent')
    } finally {
      setIsStopping(false)
    }
  }

  return (
    <div className='relative'>
      {active && (
        <div
          className='bg-popover text-popover-foreground absolute right-0 bottom-full left-0 z-20 mb-2 overflow-hidden rounded-lg border p-1 shadow-lg'
          role='listbox'
        >
          {suggestions.map((entry) => (
            <button
              key={`${entry.kind}:${entry.name}`}
              aria-selected={entry === active}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm',
                entry === active ? 'bg-muted' : 'hover:bg-muted/60'
              )}
              onClick={() => complete(entry)}
              onMouseDown={(event) => event.preventDefault()}
              role='option'
              type='button'
            >
              <span className='shrink-0 font-mono'>/{entry.name}</span>
              <span className='text-muted-foreground bg-muted shrink-0 rounded px-1.5 text-[10px] uppercase'>
                {entry.kind === 'command' ? t('Command') : t('Skill')}
              </span>
              {entry.description && (
                <span className='text-muted-foreground min-w-0 truncate text-xs'>
                  {entry.description}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      <PromptInput
        groupClassName='bg-background/95 dark:bg-background/80 border-border/70 ring-1 ring-foreground/5 rounded-xl overflow-hidden shadow-[0_18px_60px_-32px_rgba(0,0,0,0.65)] focus-within:border-primary/45 focus-within:ring-primary/15'
        onSubmit={handleSubmit}
      >
        <PromptInputTextarea
          disabled={props.disabled}
          autoComplete='off'
          className='min-h-20 px-5 pt-4 pb-3 leading-7 md:text-base'
          onChange={(event) => {
            setText(event.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={handleKeyDown}
          placeholder={
            props.isRunning
              ? t('The agent is working…')
              : t('Describe a task for the agent')
          }
          spellCheck={false}
          value={text}
        />
        <PromptInputFooter className='border-border/60 bg-muted/20 dark:bg-muted/10 flex items-center justify-between gap-2 border-t px-3 py-2'>
          <div className='flex min-w-0 items-center gap-2'>
            <Select
              disabled={props.disabled}
              value={props.mode}
              onValueChange={(value) => {
                if (value === 'ask' || value === 'auto') {
                  props.onModeChange(value)
                }
              }}
            >
              <SelectTrigger
                aria-label={t('Permission mode')}
                className='h-8 gap-1.5 text-xs'
                size='sm'
              >
                {props.mode === 'auto' ? (
                  <ZapIcon className='text-warning size-3.5' />
                ) : (
                  <ShieldCheckIcon className='size-3.5' />
                )}
                <SelectValue>
                  {(value: string) =>
                    value === 'auto' ? t('Auto-approve') : t('Ask permissions')
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='ask'>{t('Ask permissions')}</SelectItem>
                <SelectItem value='auto'>{t('Auto-approve')}</SelectItem>
              </SelectContent>
            </Select>
            <Select
              disabled={
                props.disabled || isSwitching || props.models.length === 0
              }
              value={props.model ?? null}
              onValueChange={(value) => {
                if (typeof value === 'string') void handleModelChange(value)
              }}
            >
              <SelectTrigger
                aria-label={t('Model')}
                className='text-muted-foreground h-8 gap-1.5 font-mono text-xs'
                size='sm'
              >
                <CpuIcon className='size-3.5' />
                <SelectValue placeholder={t('Model')} />
              </SelectTrigger>
              <SelectContent>
                {props.models.map((model) => (
                  <SelectItem
                    key={model}
                    className='font-mono text-xs'
                    value={model}
                  >
                    {model}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {props.isRunning ? (
            <PromptInputButton
              className='border-destructive/25 bg-destructive/10 text-destructive hover:bg-destructive/15 font-medium'
              disabled={isStopping}
              onClick={() => void handleStop()}
              variant='secondary'
            >
              <SquareIcon className='fill-current' size={16} />
              <span>{t('Stop')}</span>
            </PromptInputButton>
          ) : (
            <PromptInputButton
              className='bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground h-8 px-3 font-medium shadow-sm'
              disabled={!canSend}
              type='submit'
              variant='default'
            >
              <SendIcon size={16} />
              <span>{t('Send')}</span>
            </PromptInputButton>
          )}
        </PromptInputFooter>
      </PromptInput>
    </div>
  )
}
