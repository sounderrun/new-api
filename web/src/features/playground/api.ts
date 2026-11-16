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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import { API_ENDPOINTS, ERROR_MESSAGES } from './constants'
import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ModelOption,
  GroupOption,
} from './types'

/**
 * Send chat completion request (non-streaming)
 */
export async function sendChatCompletion(
  payload: ChatCompletionRequest,
  signal?: AbortSignal
): Promise<ChatCompletionResponse> {
  const res = await api.post(API_ENDPOINTS.CHAT_COMPLETIONS, payload, {
    signal,
    skipErrorHandler: true,
  } as Record<string, unknown>)
  return res.data
}

export async function sendSpeech(
  payload: { model: string; group?: string; input: string; voice: string },
  signal?: AbortSignal
): Promise<string> {
  let audio: Blob
  try {
    const res = await api.post<Blob>(
      API_ENDPOINTS.SPEECH,
      {
        ...payload,
        response_format: 'mp3',
      },
      { signal, responseType: 'blob', skipErrorHandler: true }
    )
    audio = res.data
  } catch (error: unknown) {
    const data = (error as { response?: { data?: unknown } })?.response?.data
    if (data instanceof Blob) {
      let details:
        | { error?: { message?: string }; message?: string }
        | undefined
      try {
        details = JSON.parse(await data.text())
      } catch {
        throw error
      }
      throw new Error(
        details?.error?.message ||
          details?.message ||
          ERROR_MESSAGES.API_REQUEST_ERROR,
        { cause: error }
      )
    }
    throw error
  }
  if (
    !audio.size ||
    (!audio.type.startsWith('audio/') &&
      audio.type !== 'application/octet-stream')
  ) {
    throw new Error(ERROR_MESSAGES.PARSE_ERROR)
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => resolve(reader.result as string))
    reader.addEventListener('error', () =>
      reject(reader.error ?? new Error(ERROR_MESSAGES.PARSE_ERROR))
    )
    reader.readAsDataURL(
      new Blob([audio], {
        type:
          audio.type === 'application/octet-stream' ? 'audio/mpeg' : audio.type,
      })
    )
  })
}

export async function sendImageGeneration(
  payload: { model: string; group?: string; prompt: string },
  signal?: AbortSignal
): Promise<string> {
  const res = await api.post<{ data?: { b64_json?: string; url?: string }[] }>(
    API_ENDPOINTS.IMAGES_GENERATIONS,
    { ...payload, response_format: 'b64_json' },
    { signal, skipErrorHandler: true }
  )
  const images = res.data.data
  if (!Array.isArray(images)) throw new Error(ERROR_MESSAGES.PARSE_ERROR)
  const content = images
    .map((image) => {
      if (image.b64_json) return `![](data:image/png;base64,${image.b64_json})`
      return image.url ? `![](<${image.url}>)` : ''
    })
    .filter(Boolean)
    .join('\n\n')
  if (!content) throw new Error(ERROR_MESSAGES.PARSE_ERROR)
  return content
}

/**
 * Get user available models
 */
export async function getUserModels(group: string): Promise<ModelOption[]> {
  const res = await api.get(API_ENDPOINTS.USER_MODELS, {
    params: { group },
  })
  const { data } = res
  requireServerSuccess(data)

  if (!data.success || !Array.isArray(data.data)) {
    return []
  }

  return data.data.map((model: string) => ({
    label: model,
    value: model,
  }))
}

/**
 * Get user groups
 */
export async function getUserGroups(): Promise<GroupOption[]> {
  const res = await api.get(API_ENDPOINTS.USER_GROUPS)
  const { data } = res
  requireServerSuccess(data)

  if (!data.success || !data.data) {
    return []
  }

  const groupData = data.data as Record<
    string,
    { desc: string; ratio: number | string }
  >

  // label is for button display (name only); desc is for dropdown content
  return Object.entries(groupData).map(([group, info]) => ({
    label: group,
    value: group,
    ratio: info.ratio,
    desc: info.desc,
  }))
}
