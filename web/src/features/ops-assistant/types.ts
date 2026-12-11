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
// ----------------------------------------------------------------------------
// Backend contracts (/api/ops_assistant/*)
// ----------------------------------------------------------------------------

export type ChannelRef = {
  id: number
  name: string
  status: number
}

export type UpstreamPending = {
  channel_id: number
  channel_name: string
  add_models: string[]
  remove_models: string[]
  last_check_time: number
}

export type OpsAssistantOverview = {
  model: string
  upstream: {
    pending: UpstreamPending[]
    pending_add_count: number
    pending_remove_count: number
    unchecked_channels: ChannelRef[]
  }
}

export type PriceEdit = {
  per_call?: number
  input_per_1m?: number
  output_per_1m?: number
  image_1k?: number
  image_2k?: number
  image_4k?: number
  task_mode?: 'per-second' | 'per-request'
  task_default?: number
  task_resolution?: Record<string, number>
}

export type ChangeType =
  | 'model_listing'
  | 'model_price'
  | 'upstream_models'
  | 'upstream_check'
  | 'channel_status'

/** One write the assistant proposes; previewed first, applied on confirm. */
export type ChangeRequest = {
  type: ChangeType
  model_names?: string[]
  action?: 'list' | 'hide' | 'remove'
  channel_ids?: number[]
  model_name?: string
  price?: PriceEdit
  channel_id?: number
  add_models?: string[]
  remove_models?: string[]
  ignore_models?: string[]
  enabled?: boolean
}

export type ChangeItem = {
  target: string
  field: string
  before: string
  after: string
}

export type ChangePlan = {
  type: ChangeType
  items: ChangeItem[] | null
  warnings: string[] | null
}

export type ApiEnvelope<T> = {
  success: boolean
  message?: string
  data?: T
}

// ----------------------------------------------------------------------------
// Chat completion wire format (OpenAI-compatible, via /pg/chat/completions)
// ----------------------------------------------------------------------------

export type ToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export type ToolDefinition = {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

// ----------------------------------------------------------------------------
// Conversation timeline shown in the panel
// ----------------------------------------------------------------------------

export type ChangeCardStatus =
  | 'pending'
  | 'applying'
  | 'applied'
  | 'cancelled'
  | 'failed'

/** A staged change waiting for (or resolved by) the administrator. */
export type ChangeTimelineItem = {
  kind: 'change'
  id: string
  request: ChangeRequest
  plan: ChangePlan
  status: ChangeCardStatus
  error?: string
}

export type TimelineItem =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'assistant'; id: string; text: string; streaming: boolean }
  | {
      kind: 'tool'
      id: string
      name: string
      status: 'running' | 'done' | 'error'
    }
  | ChangeTimelineItem
  // `localized` marks text that is an i18n key rather than a server message.
  | { kind: 'error'; id: string; text: string; localized?: boolean }
