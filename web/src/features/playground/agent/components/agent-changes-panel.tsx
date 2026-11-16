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
import { useQuery } from '@tanstack/react-query'
import { ChevronRightIcon, RefreshCwIcon, XIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Skeleton } from '@/components/ui/skeleton'

import { getAgentDiff, getAgentErrorKey } from '../api'
import { agentDiffQueryKey } from '../hooks/use-agent-session'
import type { AgentFileDiff } from '../types'
import { PatchView } from './patch-view'

const STATUS_LETTER: Record<AgentFileDiff['status'], string> = {
  added: 'A',
  deleted: 'D',
  modified: 'M',
}

type AgentChangesPanelProps = {
  sessionId: string
  onClose: () => void
}

export function AgentChangesPanel(props: AgentChangesPanelProps) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: agentDiffQueryKey(props.sessionId),
    queryFn: () => getAgentDiff(props.sessionId),
  })
  const files = query.data ?? []

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='flex h-11 shrink-0 items-center justify-between border-b px-3'>
        <span className='text-sm font-medium'>
          {t('Changes')}
          {files.length > 0 && (
            <span className='text-muted-foreground ml-1.5'>{files.length}</span>
          )}
        </span>
        <div className='flex items-center gap-1'>
          <Button
            aria-label={t('Refresh')}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
            size='icon-sm'
            variant='ghost'
          >
            <RefreshCwIcon className={query.isFetching ? 'animate-spin' : ''} />
          </Button>
          <Button
            aria-label={t('Close')}
            onClick={props.onClose}
            size='icon-sm'
            variant='ghost'
          >
            <XIcon />
          </Button>
        </div>
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto p-2'>
        {query.isLoading && (
          <div className='space-y-2 p-1'>
            <Skeleton className='h-8 w-full' />
            <Skeleton className='h-8 w-full' />
          </div>
        )}
        {query.isError && (
          <div className='space-y-2 p-3 text-sm'>
            <p className='text-destructive'>
              {t(getAgentErrorKey(query.error) ?? 'Failed to load changes')}
            </p>
            <Button
              onClick={() => void query.refetch()}
              size='sm'
              variant='outline'
            >
              {t('Retry')}
            </Button>
          </div>
        )}
        {query.isSuccess && files.length === 0 && (
          <div className='text-muted-foreground space-y-1 p-3 text-sm'>
            <p>{t('No file changes yet')}</p>
            <p className='text-xs'>
              {t('File changes are tracked only in Git repositories')}
            </p>
          </div>
        )}
        {query.isSuccess && files.length > 0 && (
          <div className='space-y-1'>
            {files.map((file) => (
              <Collapsible key={file.file} defaultOpen={files.length === 1}>
                <CollapsibleTrigger className='hover:bg-muted/60 group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left'>
                  <ChevronRightIcon className='text-muted-foreground size-3.5 shrink-0 transition-transform group-data-[panel-open]:rotate-90' />
                  <span className='text-muted-foreground w-3 shrink-0 font-mono text-xs'>
                    {STATUS_LETTER[file.status]}
                  </span>
                  <span className='min-w-0 flex-1 truncate font-mono text-xs'>
                    {file.file}
                  </span>
                  <span className='shrink-0 font-mono text-xs text-emerald-600 dark:text-emerald-400'>
                    +{file.additions}
                  </span>
                  <span className='shrink-0 font-mono text-xs text-red-600 dark:text-red-400'>
                    -{file.deletions}
                  </span>
                </CollapsibleTrigger>
                <CollapsibleContent className='px-1 pt-1 pb-2'>
                  {file.patch ? (
                    <PatchView patch={file.patch} />
                  ) : (
                    <p className='text-muted-foreground px-2 text-xs'>
                      {t('No text diff for this file')}
                    </p>
                  )}
                </CollapsibleContent>
              </Collapsible>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
