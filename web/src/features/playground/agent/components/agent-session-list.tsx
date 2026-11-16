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
import { PlusIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatTimestampRelative } from '@/lib/format'
import { cn } from '@/lib/utils'

import { getFolderName } from '../lib/timeline'
import type { AgentSession } from '../types'
import { AgentSessionActions } from './agent-session-actions'

type AgentSessionListProps = {
  sessions: AgentSession[]
  selectedId: string | null
  isLoading: boolean
  errorText?: string
  onSelect: (id: string) => void
  onDeleted: (id: string) => void
  onCreate: () => void
  onRetry: () => void
}

export function AgentSessionList(props: AgentSessionListProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage)

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='p-2'>
        <Button
          className='w-full justify-start'
          onClick={props.onCreate}
          variant='outline'
        >
          <PlusIcon />
          {t('New session')}
        </Button>
      </div>
      <nav
        aria-label={t('Agent sessions')}
        className='min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2'
      >
        {props.isLoading && (
          <div className='space-y-2 p-1'>
            <Skeleton className='h-11 w-full' />
            <Skeleton className='h-11 w-full' />
          </div>
        )}
        {!props.isLoading && props.errorText && (
          <div className='space-y-2 p-2 text-sm'>
            <p className='text-destructive'>{props.errorText}</p>
            <Button onClick={props.onRetry} size='sm' variant='outline'>
              {t('Retry')}
            </Button>
          </div>
        )}
        {!props.isLoading &&
          !props.errorText &&
          props.sessions.length === 0 && (
            <p className='text-muted-foreground p-2 text-sm'>
              {t('No sessions yet')}
            </p>
          )}
        {!props.isLoading &&
          !props.errorText &&
          props.sessions.map((session) => (
            <div key={session.id} className='group relative'>
              <button
                aria-current={
                  session.id === props.selectedId ? 'page' : undefined
                }
                className={cn(
                  'hover:bg-muted/70 w-full rounded-md py-2 pr-9 pl-2.5 text-left transition-colors',
                  session.id === props.selectedId && 'bg-muted'
                )}
                onClick={() => props.onSelect(session.id)}
                type='button'
              >
                <div className='truncate text-sm'>
                  {session.title || getFolderName(session.location.directory)}
                </div>
                <div className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                  <span className='min-w-0 truncate font-mono'>
                    {getFolderName(session.location.directory)}
                  </span>
                  <span aria-hidden='true'>·</span>
                  <span className='shrink-0'>
                    {formatTimestampRelative(
                      session.time.updated,
                      'milliseconds',
                      locale
                    )}
                  </span>
                </div>
              </button>
              <AgentSessionActions
                onDeleted={props.onDeleted}
                session={session}
              />
            </div>
          ))}
      </nav>
    </div>
  )
}
