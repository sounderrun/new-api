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
  ChevronDownIcon,
  FilePenLineIcon,
  ShieldCheckIcon,
  TerminalIcon,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Confirmation,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRequest,
  ConfirmationTitle,
} from '@/components/ai-elements/confirmation'
import { Button } from '@/components/ui/button'
import { ButtonGroup, ButtonGroupSeparator } from '@/components/ui/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'

import { showAgentError } from '../api'
import type { AgentPermission } from '../types'
import { PatchView } from './patch-view'

type AgentPermissionCardProps = {
  permission: AgentPermission
  onReply: (requestId: string, decision: 'once' | 'reject') => Promise<void>
  onEnableAuto: () => void
  isPending: boolean
}

export function AgentPermissionCard(props: AgentPermissionCardProps) {
  const { t } = useTranslation()
  const [isSubmitting, setIsReplying] = useState(false)
  const isReplying = isSubmitting || props.isPending
  const { action, resources, metadata } = props.permission
  const files = Array.isArray(metadata?.files) ? metadata.files : []
  const patches = files.flatMap((file: unknown) => {
    if (!file || typeof file !== 'object') return []
    const value = file as Record<string, unknown>
    return typeof value.file === 'string' && typeof value.patch === 'string'
      ? [{ file: value.file, patch: value.patch }]
      : []
  })
  if (
    patches.length === 0 &&
    typeof metadata?.diff === 'string' &&
    metadata.diff
  ) {
    patches.push({ file: resources.join(', '), patch: metadata.diff })
  }
  const target = resources.join(', ')
  const command =
    typeof metadata?.command === 'string'
      ? metadata.command
      : resources.join('\n')
  const description =
    props.permission.message ||
    (typeof metadata?.description === 'string' ? metadata.description : '')
  let Icon = ShieldCheckIcon
  if (action === 'shell') Icon = TerminalIcon
  else if (action === 'edit') Icon = FilePenLineIcon

  let title = t('Allow {{action}}?', { action })
  if (action === 'edit') title = t('Allow edit to {{file}}?', { file: target })
  else if (action === 'shell') title = t('Allow this command?')

  const reply = async (decision: 'once' | 'reject', enableAuto = false) => {
    setIsReplying(true)
    try {
      await props.onReply(props.permission.id, decision)
      if (enableAuto) props.onEnableAuto()
    } catch (error) {
      showAgentError(error, 'Failed to send the answer')
      setIsReplying(false)
    }
  }

  return (
    <Confirmation
      approval={{ approved: false }}
      aria-busy={isReplying}
      aria-label={title}
      className='gap-0 overflow-hidden rounded-xl p-0 font-sans shadow-sm'
      state='approval-requested'
    >
      <div className='bg-muted/35 flex items-start gap-3 px-4 py-3'>
        <Icon
          aria-hidden
          className='text-muted-foreground mt-0.5 size-4 shrink-0'
        />
        <ConfirmationTitle className='text-foreground min-w-0 text-sm leading-6 font-medium wrap-anywhere'>
          {title}
        </ConfirmationTitle>
      </div>
      <ConfirmationRequest>
        <div className='flex min-w-0 flex-col gap-3 px-4 py-3'>
          {description && (
            <p className='text-muted-foreground text-xs leading-5 wrap-anywhere'>
              {description}
            </p>
          )}
          {patches.length > 0 ? (
            <div className='flex max-h-64 flex-col gap-3 overflow-auto'>
              {patches.map((item) => (
                <div key={item.file} className='flex min-w-0 flex-col gap-2'>
                  <p className='text-muted-foreground font-mono text-xs wrap-anywhere'>
                    {item.file}
                  </p>
                  <PatchView patch={item.patch} />
                </div>
              ))}
            </div>
          ) : (
            command && (
              <pre className='bg-muted/45 max-h-56 overflow-auto rounded-lg border px-3 py-2.5 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap'>
                {command}
              </pre>
            )
          )}
        </div>
      </ConfirmationRequest>
      <Separator />
      <ConfirmationActions className='w-full flex-wrap self-stretch px-4 py-3'>
        <ConfirmationAction
          disabled={isReplying}
          onClick={() => void reply('reject')}
          variant='outline'
        >
          {t('Deny')}
        </ConfirmationAction>
        <ButtonGroup>
          <ConfirmationAction
            disabled={isReplying}
            onClick={() => void reply('once')}
          >
            {isReplying && <Spinner aria-hidden data-icon='inline-start' />}
            {t('Allow once')}
          </ConfirmationAction>
          <ButtonGroupSeparator className='bg-primary-foreground/20' />
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={isReplying}
              render={
                <Button
                  aria-label={t('More approval options')}
                  className='h-8 w-8 px-0'
                />
              }
            >
              <ChevronDownIcon aria-hidden className='size-3.5' />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align='end'
              className='w-72 max-w-[calc(100vw-2rem)] font-sans'
              side='top'
              sideOffset={8}
            >
              <DropdownMenuGroup>
                <DropdownMenuItem
                  disabled={isReplying}
                  className='items-start gap-2.5 p-2.5'
                  onClick={() => void reply('once', true)}
                >
                  <ShieldCheckIcon
                    aria-hidden
                    className='mt-0.5 size-4 shrink-0'
                  />
                  <div className='flex flex-col gap-1'>
                    <span className='text-sm font-medium'>
                      {t('Allow and switch to Auto')}
                    </span>
                    <span className='text-muted-foreground text-xs leading-5'>
                      {t('Approve future requests in this session.')}
                    </span>
                  </div>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </ButtonGroup>
      </ConfirmationActions>
    </Confirmation>
  )
}
