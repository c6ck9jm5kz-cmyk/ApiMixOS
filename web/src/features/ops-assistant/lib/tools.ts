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
import dayjs from '@/lib/dayjs'

import {
  detectChannelUpstream,
  getCostStatistics,
  getIncidents,
  getOverview,
  listCatalogModels,
  listChannels,
  listLogs,
  previewChange,
  testChannel,
} from '../api'
import type {
  ChangePlan,
  ChangeRequest,
  ToolCall,
  ToolDefinition,
} from '../types'

const QUOTA_PER_USD = 500_000
const MICROS_PER_UNIT = 1_000_000
const LOG_TYPE_CONSUME = 2
const LOG_TYPE_ERROR = 5
const CHANNEL_STATUS_ENABLED = 1

const MAX_RESULT_CHARS = 14_000
const MAX_REPORT_ROWS = 40
const MAX_REPORT_DAYS = 31
const MAX_LOG_ROWS = 30
const MAX_LOG_HOURS = 168
const MAX_LOG_TEXT = 300
const MAX_DETECT_CHANNELS = 30

const modelNameList = { type: 'array', items: { type: 'string' } }

// Tool names and descriptions are read by the LLM, so they are not localized.
export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_models',
      description:
        '查询站内模型目录：是否上架（listed）、能否调用（callable）、由哪些渠道提供、可用分组、当前价格（pricing，单位美元）。改价或上下架之前先用它确认模型名和现状。',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '模型名包含的关键字' },
          listed: {
            type: 'string',
            enum: ['listed', 'hidden'],
            description: '只看已上架或只看已隐藏的模型',
          },
          limit: { type: 'integer', description: '最多返回多少个，默认 60' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_channels',
      description:
        '列出所有渠道（供应商）：状态、分组、模型数量、最近一次测试时间和耗时、余额、是否开启了上游新模型自动检测。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'test_channel',
      description:
        '实测一个渠道现在能不能通，返回是否成功、耗时和报错信息。会向上游发一次真实的小请求。',
      parameters: {
        type: 'object',
        properties: {
          channel_id: { type: 'integer' },
          model: {
            type: 'string',
            description: '用哪个模型测，不填用渠道的默认测试模型',
          },
        },
        required: ['channel_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_incidents',
      description:
        '故障汇总：最近一段时间按「渠道 + 模型」统计的报错次数、成功次数和报错原文样例，失败的异步任务（视频等），以及当前被停用的渠道和停用原因。排查故障先用它。',
      parameters: {
        type: 'object',
        properties: {
          hours: { type: 'integer', description: '看最近多少小时，默认 24' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_recent_logs',
      description:
        '查看最近的请求明细，用来追查某个模型、渠道或用户的具体报错或消费记录。',
      parameters: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['error', 'consume'],
            description: 'error 报错日志，consume 成功扣费日志',
          },
          hours: { type: 'integer', description: '最近多少小时，默认 24' },
          model_name: { type: 'string' },
          channel_id: { type: 'integer' },
          username: { type: 'string' },
          limit: { type: 'integer', description: '最多返回多少条，默认 15' },
        },
        required: ['kind'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_usage_report',
      description:
        '经营数据：最近 N 天按「模型 + 渠道」统计的请求数、成功数、失败数、收入、成本、毛利（美元）以及合计。',
      parameters: {
        type: 'object',
        properties: {
          days: { type: 'integer', description: '最近多少天，默认 1，最多 31' },
          model_name: { type: 'string', description: '只看某个模型' },
          channel_id: { type: 'integer', description: '只看某个渠道' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_upstream_updates',
      description:
        '查看已检测到、等待处理的上游模型变更：每个渠道新增了哪些模型、上游下掉了哪些模型，以及哪些渠道没开自动检测。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'detect_upstream_models',
      description:
        '立刻去各个启用中的渠道拉一次上游模型列表，返回每个渠道新增和消失的模型。只检测、不改动渠道。',
      parameters: {
        type: 'object',
        properties: {
          channel_ids: {
            type: 'array',
            items: { type: 'integer' },
            description: '只检测这些渠道，不填则检测全部启用中的渠道',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_change',
      description:
        '提交一项改动的预览。界面会弹出确认卡，站长确认后才执行；本工具只返回改前改后和注意事项，不会真的改动。type 决定要填哪些字段：model_listing 用 model_names + action（可选 channel_ids）；model_price 用 model_name + price；upstream_models 用 channel_id + add_models / remove_models / ignore_models；upstream_check 用 enabled（可选 channel_ids，不填表示全部启用中的渠道）；channel_status 用 channel_id + enabled。',
      parameters: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'model_listing',
              'model_price',
              'upstream_models',
              'upstream_check',
              'channel_status',
            ],
          },
          model_names: modelNameList,
          action: {
            type: 'string',
            enum: ['list', 'hide', 'remove'],
            description:
              'list 上架；hide 隐藏（仍可调用）；remove 彻底下架（从渠道移除，无法调用）',
          },
          channel_ids: { type: 'array', items: { type: 'integer' } },
          model_name: { type: 'string' },
          price: {
            type: 'object',
            description: '只填要改的价格字段，单位美元',
            properties: {
              per_call: { type: 'number', description: '按次价格' },
              input_per_1m: {
                type: 'number',
                description: '每百万输入 token 的价格',
              },
              output_per_1m: {
                type: 'number',
                description: '每百万输出 token 的价格',
              },
              image_1k: { type: 'number' },
              image_2k: { type: 'number' },
              image_4k: { type: 'number' },
              task_mode: {
                type: 'string',
                enum: ['per-second', 'per-request'],
                description: '异步任务（视频等）的计费单位，首次定价必填',
              },
              task_default: {
                type: 'number',
                description: '异步任务的默认单价',
              },
              task_resolution: {
                type: 'object',
                description: '异步任务按分辨率的单价，例如 {"720p": 0.1}',
                additionalProperties: { type: 'number' },
              },
            },
          },
          channel_id: { type: 'integer' },
          add_models: modelNameList,
          remove_models: modelNameList,
          ignore_models: modelNameList,
          enabled: { type: 'boolean' },
        },
        required: ['type'],
      },
    },
  },
]

export type ToolOutcome = {
  /** JSON text handed back to the model as the tool result. */
  content: string
  ok: boolean
  /** Set when the tool staged a change that needs a confirmation card. */
  change?: { request: ChangeRequest; plan: ChangePlan }
  /** True when the tool refreshed data the launcher badge depends on. */
  overviewStale?: boolean
}

type ToolArguments = Record<string, unknown>

function formatTime(timestamp?: number): string | null {
  return timestamp ? dayjs.unix(timestamp).format('YYYY-MM-DD HH:mm') : null
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function clampInt(value: unknown, fallback: number, max: number): number {
  const parsed = Math.floor(Number(value))
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(parsed, max)
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function optionalInt(value: unknown): number | undefined {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

function upstreamCheckEnabled(settings?: string): boolean {
  if (!settings) return false
  try {
    const parsed = JSON.parse(settings) as {
      upstream_model_update_check_enabled?: boolean
    }
    return parsed.upstream_model_update_check_enabled === true
  } catch {
    return false
  }
}

async function listChannelSummaries() {
  const channels = await listChannels()
  return channels.map((channel) => ({
    id: channel.id,
    name: channel.name,
    status: channel.status,
    enabled: channel.status === CHANNEL_STATUS_ENABLED,
    group: channel.group,
    tag: channel.tag || undefined,
    model_count: channel.models
      ? channel.models.split(',').filter(Boolean).length
      : 0,
    last_test_time: formatTime(channel.test_time),
    last_test_ms: channel.response_time,
    balance_usd: channel.balance,
    used_usd: roundTo((channel.used_quota ?? 0) / QUOTA_PER_USD, 2),
    upstream_check_enabled: upstreamCheckEnabled(channel.settings),
  }))
}

async function buildUsageReport(args: ToolArguments) {
  const days = clampInt(args.days, 1, MAX_REPORT_DAYS)
  const end = dayjs().unix()
  const [summary, channels] = await Promise.all([
    getCostStatistics({
      start_timestamp: end - days * 86_400,
      end_timestamp: end,
      model_name: optionalString(args.model_name),
      channel: optionalInt(args.channel_id),
    }),
    listChannels(),
  ])
  const channelNames = new Map(channels.map((c) => [c.id, c.name]))
  const usd = (micros: number) => roundTo(micros / MICROS_PER_UNIT, 4)
  const rows = [...(summary.rows ?? [])].sort(
    (a, b) => b.request_count - a.request_count
  )
  return {
    days,
    currency: summary.currency,
    mixed_currency: summary.mixed_currency,
    total: {
      requests: summary.request_count,
      success: summary.success_count,
      failure: summary.failure_count,
      revenue: usd(summary.revenue_micros),
      cost: usd(summary.actual_cost_micros),
      profit: usd(summary.gross_profit_micros),
      profit_rate: roundTo(summary.profit_rate, 4),
    },
    row_count: rows.length,
    rows: rows.slice(0, MAX_REPORT_ROWS).map((row) => ({
      model: row.model_name,
      channel_id: row.channel_id,
      channel: channelNames.get(row.channel_id),
      requests: row.request_count,
      success: row.success_count,
      failure: row.failure_count,
      revenue: usd(row.revenue_micros),
      cost: usd(row.actual_cost_micros),
      profit: usd(row.gross_profit_micros),
      cost_unknown_requests: row.usage_missing_count || undefined,
    })),
  }
}

async function listRecentLogs(args: ToolArguments) {
  const hours = clampInt(args.hours, 24, MAX_LOG_HOURS)
  const rows = await listLogs({
    type: args.kind === 'consume' ? LOG_TYPE_CONSUME : LOG_TYPE_ERROR,
    start_timestamp: dayjs().unix() - hours * 3600,
    model_name: optionalString(args.model_name),
    channel: optionalInt(args.channel_id),
    username: optionalString(args.username),
    page_size: clampInt(args.limit, 15, MAX_LOG_ROWS),
  })
  return rows.map((row) => ({
    time: formatTime(row.created_at),
    user: row.username,
    model: row.model_name,
    channel_id: row.channel,
    channel: row.channel_name,
    cost_usd: roundTo(row.quota / QUOTA_PER_USD, 6),
    seconds: row.use_time,
    message: row.content?.slice(0, MAX_LOG_TEXT),
    request_id: row.request_id,
  }))
}

async function detectUpstreamModels(args: ToolArguments) {
  const requested = Array.isArray(args.channel_ids)
    ? new Set(args.channel_ids.map(Number))
    : null
  const channels = (await listChannels())
    .filter((channel) =>
      requested
        ? requested.has(channel.id)
        : channel.status === CHANNEL_STATUS_ENABLED
    )
    .slice(0, MAX_DETECT_CHANNELS)

  const changed: unknown[] = []
  const failed: unknown[] = []
  // Channels are probed one at a time so a burst of upstream calls does not
  // trip the suppliers' rate limits.
  for (const channel of channels) {
    try {
      const detection = await detectChannelUpstream(channel.id)
      const addModels = detection.add_models ?? []
      const removeModels = detection.remove_models ?? []
      if (addModels.length > 0 || removeModels.length > 0) {
        changed.push({
          channel_id: channel.id,
          channel: channel.name,
          add_models: addModels,
          remove_models: removeModels,
        })
      }
    } catch (error: unknown) {
      failed.push({
        channel_id: channel.id,
        channel: channel.name,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { checked_channels: channels.length, changed, failed }
}

/**
 * Execute one tool call from the model. Failures are returned to the model as
 * a tool result instead of thrown, so it can explain them or try another way.
 */
export async function runTool(call: ToolCall): Promise<ToolOutcome> {
  let args: ToolArguments
  try {
    args = call.function.arguments
      ? (JSON.parse(call.function.arguments) as ToolArguments)
      : {}
  } catch {
    return {
      ok: false,
      content: JSON.stringify({ error: '工具参数不是合法的 JSON' }),
    }
  }

  try {
    let result: unknown
    let overviewStale = false
    switch (call.function.name) {
      case 'list_models':
        result = await listCatalogModels({
          keyword: optionalString(args.keyword),
          listed: optionalString(args.listed),
          limit: optionalInt(args.limit),
        })
        break
      case 'list_channels':
        result = await listChannelSummaries()
        break
      case 'test_channel': {
        const channelId = optionalInt(args.channel_id)
        if (!channelId) throw new Error('缺少 channel_id')
        result = await testChannel(channelId, optionalString(args.model))
        break
      }
      case 'get_incidents':
        result = await getIncidents(optionalInt(args.hours))
        break
      case 'get_recent_logs':
        result = await listRecentLogs(args)
        break
      case 'get_usage_report':
        result = await buildUsageReport(args)
        break
      case 'get_upstream_updates':
        result = (await getOverview()).upstream
        break
      case 'detect_upstream_models':
        result = await detectUpstreamModels(args)
        overviewStale = true
        break
      case 'propose_change': {
        const request = args as unknown as ChangeRequest
        const plan = await previewChange(request)
        return {
          ok: true,
          change: { request, plan },
          content: JSON.stringify({
            status: '已生成确认卡，等待站长点击确认；尚未执行',
            plan,
          }),
        }
      }
      default:
        throw new Error(`未知工具：${call.function.name}`)
    }

    const text = JSON.stringify(result)
    return {
      ok: true,
      overviewStale,
      content:
        text.length > MAX_RESULT_CHARS
          ? `${text.slice(0, MAX_RESULT_CHARS)}…（结果过长已截断，请缩小查询范围）`
          : text,
    }
  } catch (error: unknown) {
    return {
      ok: false,
      content: JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
      }),
    }
  }
}

const PLAN_FIELD_NAMES: Record<string, string> = {
  listing: '上架状态',
  channel_add: '加入渠道',
  channel_remove: '移出渠道',
  upstream_ignore: '忽略上游模型',
  upstream_check: '上游检测',
  channel_status: '渠道状态',
}

/**
 * One-line description of a plan for the conversation record the model reads
 * after the administrator confirms or cancels a card.
 */
export function describePlanForModel(plan: ChangePlan): string {
  const items = plan.items ?? []
  const shown = items.slice(0, 6).map((item) => {
    const field = PLAN_FIELD_NAMES[item.field] ?? item.field
    return `${item.target} ${field}：${item.before || '无'} → ${item.after || '无'}`
  })
  const more = items.length > shown.length ? ` 等共 ${items.length} 项` : ''
  return `${plan.type}（${shown.join('；')}${more}）`
}
