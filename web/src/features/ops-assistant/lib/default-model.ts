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
// Ordered from the most to the least dependable at multi-step tool calling.
const PREFERRED_FAMILIES: RegExp[] = [
  /claude.*sonnet/i,
  /claude.*opus/i,
  /gpt-5/i,
  /gemini.*pro/i,
  /gpt-4\.1/i,
  /gpt-4o/i,
  /claude/i,
  /deepseek/i,
  /qwen.*(max|plus)/i,
  /glm/i,
  /doubao/i,
]

// Small variants are too error-prone to drive multi-step tool calls. They are
// matched as whole name segments because "gemini" itself contains "mini".
const SMALL_VARIANT_SEGMENTS = new Set([
  'mini',
  'nano',
  'lite',
  'haiku',
  'flash',
  'small',
  'tiny',
])

const NON_CHAT =
  /(image|video|audio|tts|whisper|speech|embedding|rerank|moderation|veo|sora|seedance|seedream|banana|imagen|kling|vidu|wanx|flux|midjourney|suno|realtime)/i

function canDriveAssistant(model: string): boolean {
  if (NON_CHAT.test(model)) return false
  return !model
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((segment) => SMALL_VARIANT_SEGMENTS.has(segment))
}

/**
 * Choose the model that drives the assistant when the administrator has not
 * picked one: the highest-versioned name in the most dependable family
 * available. It is only a starting point; the panel lets them change it.
 */
export function pickDefaultAssistantModel(models: string[]): string {
  const candidates = models.filter(canDriveAssistant)
  for (const family of PREFERRED_FAMILIES) {
    const matches = candidates.filter((model) => family.test(model))
    if (matches.length > 0) {
      return [...matches].sort((a, b) =>
        b.localeCompare(a, undefined, { numeric: true })
      )[0]
    }
  }
  return candidates[0] ?? ''
}
