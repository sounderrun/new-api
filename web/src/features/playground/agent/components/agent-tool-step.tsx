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
import { useTranslation } from 'react-i18next'

import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from '@/components/ai-elements/tool'

import {
  getToolPatches,
  getToolText,
  getToolTitle,
  getToolViewState,
} from '../lib/timeline'
import type { AgentToolPart } from '../types'
import { PatchView } from './patch-view'

type AgentToolStepProps = {
  part: AgentToolPart
  pendingToolIds: ReadonlySet<string>
}

export function AgentToolStep(props: AgentToolStepProps) {
  const { t } = useTranslation()
  const { state } = props.part
  const patches = getToolPatches(props.part)
  const output =
    state.status === 'completed' || state.status === 'error'
      ? getToolText(state.content)
      : ''

  return (
    <Tool className='mb-0 rounded-lg'>
      <ToolHeader
        className='px-3 py-2 font-mono'
        state={getToolViewState(props.part, props.pendingToolIds)}
        title={getToolTitle(props.part)}
        type={`tool-${props.part.name}`}
      />
      <ToolContent>
        {state.status === 'streaming' && state.input && (
          <pre className='text-muted-foreground overflow-x-auto px-4 pb-3 font-mono text-xs whitespace-pre-wrap'>
            {state.input}
          </pre>
        )}
        {state.status !== 'streaming' && patches.length > 0 && (
          <div className='space-y-2 p-4'>
            {patches.map((item) => (
              <div key={item.file} className='space-y-1'>
                <div className='text-muted-foreground font-mono text-xs'>
                  {item.file}
                </div>
                <PatchView patch={item.patch} />
              </div>
            ))}
          </div>
        )}
        {state.status !== 'streaming' && patches.length === 0 && (
          <ToolInput input={state.input} />
        )}
        {(output || state.status === 'error') && (
          <ToolOutput
            errorText={
              state.status === 'error' ? state.error.message : undefined
            }
            output={
              output ? (
                <pre className='max-h-80 overflow-auto p-3 font-mono text-xs whitespace-pre-wrap'>
                  {output}
                </pre>
              ) : undefined
            }
          />
        )}
        {state.status === 'running' && (
          <p className='text-muted-foreground px-4 pb-3 text-xs'>
            {t('Running…')}
          </p>
        )}
      </ToolContent>
    </Tool>
  )
}
