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
import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import { createAgentSession, getAgentErrorKey } from '../api'
import type { AgentSession } from '../types'

type AgentNewSessionDialogProps = {
  open: boolean
  models: string[]
  defaultDirectory?: string
  onOpenChange: (open: boolean) => void
  onCreated: (session: AgentSession) => void
}

export function AgentNewSessionDialog(props: AgentNewSessionDialogProps) {
  const { t } = useTranslation()
  const [directory, setDirectory] = useState(props.defaultDirectory ?? '')
  const [model, setModel] = useState(props.models[0] ?? '')
  const [title, setTitle] = useState('')
  const selectedModel = props.models.includes(model) ? model : props.models[0]
  const mutation = useMutation({
    mutationFn: createAgentSession,
    onSuccess: (session) => {
      setTitle('')
      props.onCreated(session)
    },
  })
  const errorKey = mutation.error
    ? (getAgentErrorKey(mutation.error) ?? 'Failed to create the session')
    : null

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!directory.trim() || !selectedModel) return
    mutation.mutate({
      directory: directory.trim(),
      model: selectedModel,
      title: title.trim(),
    })
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <form className='grid gap-5' onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{t('New agent session')}</DialogTitle>
            <DialogDescription>
              {t(
                'Pick a folder and the agent will read files, edit them and run commands there, asking for your approval.'
              )}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={errorKey ? true : undefined}>
              <FieldLabel htmlFor='agent-directory'>{t('Folder')}</FieldLabel>
              <Input
                aria-invalid={errorKey ? true : undefined}
                autoComplete='off'
                autoFocus
                className='font-mono'
                id='agent-directory'
                onChange={(event) => setDirectory(event.target.value)}
                placeholder='C:\Users\you\project'
                spellCheck={false}
                value={directory}
              />
              <FieldDescription>
                {t('Absolute path of an existing folder on this computer')}
              </FieldDescription>
              {errorKey && <FieldError>{t(errorKey)}</FieldError>}
            </Field>
            <Field>
              <FieldLabel htmlFor='agent-model'>{t('Model')}</FieldLabel>
              <Select
                value={selectedModel ?? ''}
                onValueChange={(value) => {
                  if (value) setModel(value)
                }}
              >
                <SelectTrigger className='w-full font-mono' id='agent-model'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {props.models.map((item) => (
                    <SelectItem key={item} className='font-mono' value={item}>
                      {item}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor='agent-title'>
                {t('Title (optional)')}
              </FieldLabel>
              <Input
                autoComplete='off'
                id='agent-title'
                maxLength={120}
                onChange={(event) => setTitle(event.target.value)}
                value={title}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button
              onClick={() => props.onOpenChange(false)}
              type='button'
              variant='outline'
            >
              {t('Cancel')}
            </Button>
            <Button
              disabled={
                !directory.trim() || !selectedModel || mutation.isPending
              }
              type='submit'
            >
              {mutation.isPending ? t('Creating…') : t('Create session')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
