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
import { getFreshAuthHeaders } from '@/lib/api'

import type { ChatMessage, ToolDefinition } from '../types'
import {
  applyStreamDelta,
  finalizeTurn,
  type ChatTurn,
  type StreamDelta,
} from './stream-delta'

const CHAT_COMPLETIONS_URL = '/pg/chat/completions'
const STREAM_DONE = '[DONE]'

type StreamChunk = {
  choices?: { delta?: StreamDelta }[]
  error?: { message?: string }
}

/**
 * The gateway refused the request before any of the reply was streamed (no
 * channel for the model in that group, upstream out of accounts, and so on),
 * so it is safe to send the same request again through another group.
 */
export class ChatRequestRejectedError extends Error {}

async function readErrorMessage(response: Response): Promise<string> {
  const text = await response.text()
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } }
    if (parsed.error?.message) return parsed.error.message
  } catch {
    /* not JSON: fall through to the raw text */
  }
  return text || `HTTP ${response.status}`
}

/**
 * Run one streaming chat completion with tools through the dashboard
 * playground endpoint (session-authenticated, billed to the current user).
 */
export async function streamChatTurn(
  request: {
    model: string
    group?: string
    messages: ChatMessage[]
    tools: ToolDefinition[]
  },
  onContent: (chunk: string) => void,
  signal: AbortSignal
): Promise<ChatTurn> {
  const headers = await getFreshAuthHeaders()
  const response = await fetch(CHAT_COMPLETIONS_URL, {
    method: 'POST',
    credentials: 'include',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...request, tool_choice: 'auto', stream: true }),
    signal,
  })
  if (!response.ok || !response.body) {
    throw new ChatRequestRejectedError(await readErrorMessage(response))
  }

  const turn: ChatTurn = { content: '', toolCalls: [] }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (!data || data === STREAM_DONE) continue
      const chunk = JSON.parse(data) as StreamChunk
      if (chunk.error) {
        throw new Error(chunk.error.message || 'Stream error')
      }
      const delta = chunk.choices?.[0]?.delta
      if (!delta) continue
      applyStreamDelta(turn, delta)
      if (delta.content) onContent(delta.content)
    }
  }
  return finalizeTurn(turn)
}

/**
 * Run one chat turn, trying each group that offers the model until the
 * gateway accepts the request. Returns the turn and the group that served it
 * so later turns can go straight there.
 */
export async function streamChatTurnAcrossGroups(
  request: {
    model: string
    messages: ChatMessage[]
    tools: ToolDefinition[]
  },
  groups: string[],
  onContent: (chunk: string) => void,
  signal: AbortSignal
): Promise<{ turn: ChatTurn; group?: string }> {
  // Without group information the gateway falls back to the user's own group.
  const candidates: (string | undefined)[] =
    groups.length > 0 ? groups : [undefined]
  let rejection: unknown
  for (const group of candidates) {
    try {
      const turn = await streamChatTurn(
        { ...request, group },
        onContent,
        signal
      )
      return { turn, group }
    } catch (error: unknown) {
      if (!(error instanceof ChatRequestRejectedError)) throw error
      rejection = error
    }
  }
  throw rejection
}
