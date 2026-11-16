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
import { ChevronRightIcon, RefreshCwIcon, XIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

import { getAgentErrorKey } from '../api'
import { useAgentExtensions } from '../hooks/use-agent-extensions'
import type { AgentMcpServer } from '../types'

const STATUS_DOT: Record<string, string> = {
  connected: 'bg-emerald-500',
  pending: 'bg-amber-500 animate-pulse',
  failed: 'bg-red-500',
  needs_auth: 'bg-amber-500',
}

const STATUS_LABEL: Record<string, string> = {
  connected: 'Connected',
  pending: 'Connecting…',
  failed: 'Failed',
  needs_auth: 'Needs sign-in',
  disabled: 'Disabled',
}

type SectionProps = {
  title: string
  count: number
  defaultOpen?: boolean
  children: ReactNode
}

function Section(props: SectionProps) {
  return (
    <Collapsible
      className='border-b py-1 last:border-b-0'
      defaultOpen={props.defaultOpen}
    >
      <CollapsibleTrigger className='hover:bg-muted/60 group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left'>
        <ChevronRightIcon className='text-muted-foreground size-3.5 shrink-0 transition-transform group-data-[panel-open]:rotate-90' />
        <span className='flex-1 text-sm font-medium'>{props.title}</span>
        <span className='text-muted-foreground font-mono text-xs'>
          {props.count}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className='space-y-0.5 px-1 pt-1 pb-2'>
        {props.children}
      </CollapsibleContent>
    </Collapsible>
  )
}

function Connector(props: { server: AgentMcpServer }) {
  const { t } = useTranslation()
  const status = props.server.status.status
  return (
    <div className='px-2 py-1.5'>
      <div className='flex items-center gap-2'>
        <span
          aria-hidden='true'
          className={cn(
            'size-2 shrink-0 rounded-full',
            STATUS_DOT[status] ?? 'bg-muted-foreground/40'
          )}
        />
        <span className='min-w-0 flex-1 truncate text-sm'>
          {props.server.name}
        </span>
        <span className='text-muted-foreground shrink-0 text-xs'>
          {t(STATUS_LABEL[status] ?? status)}
        </span>
      </div>
      {props.server.status.error && (
        <p className='text-destructive mt-1 line-clamp-3 pl-4 text-xs break-all'>
          {props.server.status.error}
        </p>
      )}
    </div>
  )
}

type AgentContextPanelProps = {
  directory: string
  onClose: () => void
}

export function AgentContextPanel(props: AgentContextPanelProps) {
  const { t } = useTranslation()
  const query = useAgentExtensions(props.directory)
  const data = query.data

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='flex h-11 shrink-0 items-center justify-between border-b px-3'>
        <span className='text-sm font-medium'>{t('Context')}</span>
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
              {t(getAgentErrorKey(query.error) ?? 'Failed to load context')}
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
        {data && (
          <>
            <Section
              count={data.mcp.length}
              defaultOpen
              title={t('Connectors')}
            >
              {data.mcp.length === 0 && (
                <p className='text-muted-foreground px-2 py-1 text-xs'>
                  {t('No MCP servers configured')}
                </p>
              )}
              {data.mcp.map((server) => (
                <Connector key={server.name} server={server} />
              ))}
            </Section>
            <Section
              count={data.plugins.length}
              defaultOpen
              title={t('Plugins')}
            >
              {data.plugins.length === 0 && (
                <p className='text-muted-foreground px-2 py-1 text-xs'>
                  {t('No Claude Code plugins enabled')}
                </p>
              )}
              {data.plugins.map((plugin) => (
                <div
                  key={`${plugin.name}@${plugin.marketplace}`}
                  className='px-2 py-1.5'
                >
                  <div className='flex items-center gap-2'>
                    <span className='min-w-0 flex-1 truncate text-sm'>
                      {plugin.name}
                    </span>
                    <span className='text-muted-foreground shrink-0 font-mono text-xs'>
                      {plugin.version}
                    </span>
                  </div>
                  <p className='text-muted-foreground text-xs'>
                    {t(
                      '{{skills}} skills · {{commands}} commands · {{mcp}} MCP',
                      {
                        skills: plugin.skills,
                        commands: plugin.commands.length,
                        mcp: plugin.mcp.length,
                      }
                    )}
                  </p>
                </div>
              ))}
            </Section>
            <Section count={data.skills.length} title={t('Skills')}>
              {data.skills.map((skill) => (
                <div key={skill.id} className='px-2 py-1.5' title={skill.path}>
                  <div className='truncate font-mono text-xs'>/{skill.id}</div>
                  {skill.description && (
                    <p className='text-muted-foreground line-clamp-2 text-xs'>
                      {skill.description}
                    </p>
                  )}
                </div>
              ))}
            </Section>
            <Section count={data.commands.length} title={t('Commands')}>
              {data.commands.map((command) => (
                <div key={command.name} className='px-2 py-1.5'>
                  <div className='truncate font-mono text-xs'>
                    /{command.name}
                  </div>
                  {command.description && (
                    <p className='text-muted-foreground line-clamp-2 text-xs'>
                      {command.description}
                    </p>
                  )}
                </div>
              ))}
            </Section>
          </>
        )}
      </div>
    </div>
  )
}
