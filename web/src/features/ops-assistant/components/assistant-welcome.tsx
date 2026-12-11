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

import { Button } from '@/components/ui/button'

import {
  ENABLE_DETECTION_PROMPT_KEY,
  REVIEW_UPSTREAM_PROMPT_KEY,
  SUGGESTION_KEYS,
} from '../constants'
import type { OpsAssistantOverview } from '../types'

type AssistantWelcomeProps = {
  overview?: OpsAssistantOverview
  onPick: (prompt: string) => void
}

type NoticeProps = {
  message: string
  action: string
  onAction: () => void
}

function Notice(props: NoticeProps) {
  return (
    <div className='border-warning/40 bg-warning/10 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs'>
      <span>{props.message}</span>
      <Button
        variant='outline'
        size='xs'
        className='shrink-0'
        onClick={props.onAction}
      >
        {props.action}
      </Button>
    </div>
  )
}

/** First screen of a conversation: what needs attention and starter prompts. */
export function AssistantWelcome(props: AssistantWelcomeProps) {
  const { t } = useTranslation()
  const upstream = props.overview?.upstream
  const pendingCount =
    (upstream?.pending_add_count ?? 0) + (upstream?.pending_remove_count ?? 0)
  const uncheckedCount = upstream?.unchecked_channels?.length ?? 0

  return (
    <div className='flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3'>
      <div className='space-y-1 pt-2'>
        <h3 className='text-base font-medium'>{t('What do you need done?')}</h3>
        <p className='text-muted-foreground text-sm'>
          {t(
            'I can list or unlist models, change prices, pull new models from suppliers, and track down failures. Every change waits for your confirmation.'
          )}
        </p>
      </div>

      {pendingCount > 0 && (
        <Notice
          message={t(
            '{{total}} upstream model changes are waiting for your review',
            { total: pendingCount }
          )}
          action={t('Review')}
          onAction={() => props.onPick(t(REVIEW_UPSTREAM_PROMPT_KEY))}
        />
      )}
      {uncheckedCount > 0 && (
        <Notice
          message={t(
            '{{total}} channels are not checked for new upstream models automatically',
            { total: uncheckedCount }
          )}
          action={t('Turn on')}
          onAction={() => props.onPick(t(ENABLE_DETECTION_PROMPT_KEY))}
        />
      )}

      <div className='mt-auto flex flex-col items-start gap-2'>
        {SUGGESTION_KEYS.map((key) => (
          <Button
            key={key}
            variant='outline'
            size='sm'
            className='h-auto max-w-full py-1.5 text-left whitespace-normal'
            onClick={() => props.onPick(t(key))}
          >
            {t(key)}
          </Button>
        ))}
      </div>
    </div>
  )
}
