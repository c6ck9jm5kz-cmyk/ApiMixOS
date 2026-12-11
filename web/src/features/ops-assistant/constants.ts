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
import type { ChangeType } from './types'

export const OPS_ASSISTANT_QUERY_KEYS = {
  overview: ['ops-assistant', 'overview'] as const,
  userModels: ['ops-assistant', 'user-models'] as const,
}

// The label values below are i18n keys (English source strings); render them
// with t(). They are registered in src/i18n/static-keys.ts.

export const TOOL_LABEL_KEYS: Record<string, string> = {
  list_models: 'Looking up models',
  list_channels: 'Looking up channels',
  test_channel: 'Testing the channel',
  get_incidents: 'Checking recent failures',
  get_recent_logs: 'Reading recent logs',
  get_usage_report: 'Pulling usage and cost data',
  get_upstream_updates: 'Checking pending upstream changes',
  detect_upstream_models: 'Fetching model lists from suppliers',
  propose_change: 'Preparing a change for your confirmation',
}

export const CHANGE_TITLE_KEYS: Record<ChangeType, string> = {
  model_listing: 'List or unlist models',
  model_price: 'Change model price',
  upstream_models: 'Apply upstream model changes',
  upstream_check: 'Automatic upstream model detection',
  channel_status: 'Enable or disable channel',
}

export const CHANGE_FIELD_LABEL_KEYS: Record<string, string> = {
  listing: 'Listing',
  channel_add: 'Add to channel',
  channel_remove: 'Remove from channel',
  upstream_ignore: 'Ignore upstream model',
  upstream_check: 'Automatic detection',
  channel_status: 'Channel status',
  per_call: 'Price per call',
  input_per_1m: 'Input price per 1M tokens',
  output_per_1m: 'Output price per 1M tokens',
  image_1k: '1K image price',
  image_2k: '2K image price',
  image_4k: '4K image price',
  task_mode: 'Task billing unit',
  task_default: 'Task price',
}

export const TASK_RESOLUTION_FIELD_PREFIX = 'task_resolution:'

/** Display labels for coded before/after values, keyed by field then value. */
export const CHANGE_VALUE_LABEL_KEYS: Record<string, Record<string, string>> = {
  listing: { listed: 'Listed', hidden: 'Hidden from listing' },
  upstream_check: { on: 'On', off: 'Off' },
  channel_status: {
    '1': 'Enabled',
    '2': 'Manually disabled',
    '3': 'Auto disabled',
  },
  task_mode: {
    'per-second': 'Billed per second',
    'per-request': 'Billed per request',
  },
}

export const PRICE_FIELDS = new Set([
  'per_call',
  'input_per_1m',
  'output_per_1m',
  'image_1k',
  'image_2k',
  'image_4k',
  'task_default',
])

export const SUGGESTION_KEYS = [
  'What went wrong today?',
  'Check suppliers for new models',
  'Which models earned the most in the last 7 days?',
  'Show me the hidden models',
]

export const REVIEW_UPSTREAM_PROMPT_KEY =
  'Show me the pending upstream model changes'
export const ENABLE_DETECTION_PROMPT_KEY =
  'Turn on automatic upstream model detection for every channel'
