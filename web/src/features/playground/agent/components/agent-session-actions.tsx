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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontalIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import { deleteAgentSession, renameAgentSession, showAgentError } from '../api'
import { getFolderName } from '../lib/timeline'
import type { AgentSession } from '../types'

const SESSIONS_QUERY_KEY = ['playground-agent', 'sessions'] as const

type AgentSessionActionsProps = {
  session: AgentSession
  onDeleted: (id: string) => void
}

export function AgentSessionActions(props: AgentSessionActionsProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [menuOpen, setMenuOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [title, setTitle] = useState('')
  const name =
    props.session.title || getFolderName(props.session.location.directory)

  const updateSessions = (
    update: (sessions: AgentSession[]) => AgentSession[]
  ) =>
    queryClient.setQueryData<AgentSession[]>(SESSIONS_QUERY_KEY, (current) =>
      current ? update(current) : current
    )

  const rename = useMutation({
    mutationFn: (next: string) => renameAgentSession(props.session.id, next),
    onSuccess: (_, next) => {
      updateSessions((sessions) =>
        sessions.map((session) =>
          session.id === props.session.id
            ? { ...session, title: next }
            : session
        )
      )
      setRenameOpen(false)
    },
    onError: (error) => showAgentError(error, 'Failed to rename the session'),
  })

  const remove = useMutation({
    mutationFn: () => deleteAgentSession(props.session.id),
    onSuccess: () => {
      updateSessions((sessions) =>
        sessions.filter((session) => session.id !== props.session.id)
      )
      setDeleteOpen(false)
      props.onDeleted(props.session.id)
    },
    onError: (error) => showAgentError(error, 'Failed to delete the session'),
  })

  const handleRename = (event: FormEvent) => {
    event.preventDefault()
    const next = title.trim()
    if (next) rename.mutate(next)
  }

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          aria-label={t('Session actions')}
          className={cn(
            'text-muted-foreground hover:bg-background/80 hover:text-foreground absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-md opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100',
            menuOpen && 'bg-background/80 opacity-100'
          )}
        >
          <MoreHorizontalIcon className='size-4' />
        </DropdownMenuTrigger>
        <DropdownMenuContent align='start' className='w-44'>
          <DropdownMenuItem
            onClick={() => {
              setTitle(name)
              setRenameOpen(true)
            }}
          >
            <PencilIcon />
            {t('Rename')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => setDeleteOpen(true)}
            variant='destructive'
          >
            <Trash2Icon />
            {t('Delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className='sm:max-w-md'>
          <form className='grid gap-4' onSubmit={handleRename}>
            <DialogHeader>
              <DialogTitle>{t('Rename session')}</DialogTitle>
            </DialogHeader>
            <Input
              aria-label={t('Session name')}
              autoFocus
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
              value={title}
            />
            <DialogFooter>
              <Button
                onClick={() => setRenameOpen(false)}
                type='button'
                variant='outline'
              >
                {t('Cancel')}
              </Button>
              <Button
                disabled={!title.trim() || rename.isPending}
                type='submit'
              >
                {t('Save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        confirmText={t('Delete')}
        desc={t(
          'The session and its chat history will be removed for good. Files in the folder are not touched.'
        )}
        destructive
        handleConfirm={() => remove.mutate()}
        isLoading={remove.isPending}
        onOpenChange={setDeleteOpen}
        open={deleteOpen}
        title={t('Delete “{{name}}”?', { name })}
      />
    </>
  )
}
