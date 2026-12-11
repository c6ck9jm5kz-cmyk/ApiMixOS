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

import type {
  ApiEnvelope,
  ChangePlan,
  ChangeRequest,
  OpsAssistantOverview,
} from './types'

// The assistant reports failures inside the conversation, so its requests opt
// out of the global error toasts.
const QUIET = { skipBusinessError: true, skipErrorHandler: true }

/**
 * Resolve a `{ success, message, data }` response to its data, turning both
 * transport failures and business failures into an Error carrying the server
 * message.
 */
async function unwrap<T>(
  request: Promise<{ data: ApiEnvelope<T> }>
): Promise<T> {
  let envelope: ApiEnvelope<T>
  try {
    envelope = (await request).data
  } catch (error: unknown) {
    const response = (error as { response?: { data?: { message?: string } } })
      .response
    const fallback = error instanceof Error ? error.message : 'Request failed'
    throw new Error(response?.data?.message || fallback, { cause: error })
  }
  if (!envelope?.success) {
    throw new Error(envelope?.message || 'Request failed')
  }
  return envelope.data as T
}

export function getOverview(): Promise<OpsAssistantOverview> {
  return unwrap(api.get('/api/ops_assistant/overview', QUIET))
}

export function saveAssistantModel(model: string): Promise<{ model: string }> {
  return unwrap(api.put('/api/ops_assistant/settings', { model }, QUIET))
}

export function listCatalogModels(params: {
  keyword?: string
  listed?: string
  limit?: number
}): Promise<unknown> {
  return unwrap(api.get('/api/ops_assistant/models', { ...QUIET, params }))
}

export function getIncidents(hours?: number): Promise<unknown> {
  return unwrap(
    api.get('/api/ops_assistant/incidents', { ...QUIET, params: { hours } })
  )
}

export function previewChange(change: ChangeRequest): Promise<ChangePlan> {
  return unwrap(api.post('/api/ops_assistant/changes/preview', change, QUIET))
}

export function applyChange(change: ChangeRequest): Promise<ChangePlan> {
  return unwrap(api.post('/api/ops_assistant/changes/apply', change, QUIET))
}

export type ChannelRow = {
  id: number
  name: string
  type: number
  status: number
  group?: string
  tag?: string | null
  models?: string
  response_time?: number
  test_time?: number
  balance?: number
  used_quota?: number
  priority?: number | null
  settings?: string
}

export async function listChannels(): Promise<ChannelRow[]> {
  const page = await unwrap<{ items: ChannelRow[] }>(
    api.get('/api/channel', { ...QUIET, params: { p: 1, page_size: 100 } })
  )
  return page.items ?? []
}

export type ChannelTestResult = {
  success: boolean
  message?: string
  time?: number
}

/** A failed channel test is a normal answer here, not an error. */
export async function testChannel(
  id: number,
  model?: string
): Promise<ChannelTestResult> {
  const res = await api.get(`/api/channel/test/${id}`, {
    ...QUIET,
    params: { model: model || undefined },
    disableDuplicate: true,
  })
  return res.data
}

export type UpstreamDetection = {
  channel_id: number
  channel_name: string
  add_models: string[]
  remove_models: string[]
}

export function detectChannelUpstream(id: number): Promise<UpstreamDetection> {
  return unwrap(api.post('/api/channel/upstream_updates/detect', { id }, QUIET))
}

export type CostStatisticsRow = {
  model_name: string
  channel_id: number
  currency: string
  request_count: number
  success_count: number
  failure_count: number
  actual_cost_micros: number
  revenue_micros: number
  gross_profit_micros: number
  usage_missing_count: number
}

export type CostStatisticsSummary = {
  rows: CostStatisticsRow[] | null
  currency: string
  mixed_currency: boolean
  request_count: number
  success_count: number
  failure_count: number
  actual_cost_micros: number
  revenue_micros: number
  gross_profit_micros: number
  profit_rate: number
}

export function getCostStatistics(params: {
  start_timestamp: number
  end_timestamp: number
  model_name?: string
  channel?: number
}): Promise<CostStatisticsSummary> {
  return unwrap(api.get('/api/cost-statistics', { ...QUIET, params }))
}

export type LogRow = {
  created_at: number
  type: number
  username: string
  model_name: string
  channel: number
  channel_name?: string
  quota: number
  use_time: number
  content: string
  request_id?: string
}

export async function listLogs(params: {
  type: number
  start_timestamp: number
  model_name?: string
  channel?: number
  username?: string
  page_size: number
}): Promise<LogRow[]> {
  const page = await unwrap<{ items: LogRow[] }>(
    api.get('/api/log/', { ...QUIET, params: { p: 1, ...params } })
  )
  return page.items ?? []
}

export type AssistantModelGroups = {
  /** Every chat-callable model name, across all of the user's groups. */
  models: string[]
  /** For each model, the groups that offer it, cheapest group first. */
  groupsByModel: Record<string, string[]>
}

/**
 * List the models the current user can call together with the groups that
 * offer each one. A playground request is routed inside one group, so the
 * assistant has to send a group that really has a channel for its model.
 */
export async function listAssistantModelGroups(): Promise<AssistantModelGroups> {
  const groups = await unwrap<Record<string, { ratio: number | string }>>(
    api.get('/api/user/self/groups', QUIET)
  )
  // "auto" is a routing alias, not a group with its own channels.
  const groupNames = Object.keys(groups ?? {})
    .filter((name) => name !== 'auto')
    .sort((a, b) => {
      const ratioDelta = Number(groups[a].ratio) - Number(groups[b].ratio)
      return ratioDelta || a.localeCompare(b)
    })
  const modelLists = await Promise.all(
    groupNames.map((group) =>
      unwrap<string[]>(
        api.get('/api/user/models', { ...QUIET, params: { group } })
      )
    )
  )

  const groupsByModel: Record<string, string[]> = {}
  groupNames.forEach((group, index) => {
    for (const model of modelLists[index] ?? []) {
      groupsByModel[model] = [...(groupsByModel[model] ?? []), group]
    }
  })
  return { models: Object.keys(groupsByModel), groupsByModel }
}
