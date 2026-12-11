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
import { CheckIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

import {
  CHANGE_FIELD_LABEL_KEYS,
  CHANGE_TITLE_KEYS,
  CHANGE_VALUE_LABEL_KEYS,
  PRICE_FIELDS,
  TASK_RESOLUTION_FIELD_PREFIX,
} from '../constants'
import type { ChangeItem, ChangeTimelineItem } from '../types'

type ChangeCardProps = {
  card: ChangeTimelineItem
  onConfirm: (card: ChangeTimelineItem) => void
  onCancel: (card: ChangeTimelineItem) => void
}

type ChangeValueProps = {
  field: string
  value: string
  className?: string
}

function ChangeValue(props: ChangeValueProps) {
  const { t } = useTranslation()
  if (!props.value) {
    return <span className='text-muted-foreground'>—</span>
  }
  const codedLabel = CHANGE_VALUE_LABEL_KEYS[props.field]?.[props.value]
  const isPrice =
    PRICE_FIELDS.has(props.field) ||
    props.field.startsWith(TASK_RESOLUTION_FIELD_PREFIX)
  let text = props.value
  if (codedLabel) {
    text = t(codedLabel)
  } else if (isPrice) {
    text = `$${props.value}`
  }
  return <span className={cn('break-all', props.className)}>{text}</span>
}

type ChangeRowProps = {
  item: ChangeItem
}

function ChangeRow(props: ChangeRowProps) {
  const { t } = useTranslation()
  const field = props.item.field
  const label = field.startsWith(TASK_RESOLUTION_FIELD_PREFIX)
    ? t('Task price ({{resolution}})', {
        resolution: field.slice(TASK_RESOLUTION_FIELD_PREFIX.length),
      })
    : t(CHANGE_FIELD_LABEL_KEYS[field] ?? field)

  return (
    <li className='flex flex-col gap-0.5 px-3 py-2'>
      <div className='flex items-baseline justify-between gap-2'>
        <span className='font-medium break-all'>{props.item.target}</span>
        <span className='text-muted-foreground shrink-0 text-xs'>{label}</span>
      </div>
      <div className='flex flex-wrap items-baseline gap-1.5 text-xs'>
        <ChangeValue
          field={field}
          value={props.item.before}
          className='text-muted-foreground line-through'
        />
        <span className='text-muted-foreground' aria-hidden='true'>
          →
        </span>
        <ChangeValue
          field={field}
          value={props.item.after}
          className='font-medium'
        />
      </div>
    </li>
  )
}

/**
 * A staged change with its exact before/after values. Nothing is written until
 * the administrator presses Confirm.
 */
export function ChangeCard(props: ChangeCardProps) {
  const { t } = useTranslation()
  const card = props.card
  const items = card.plan.items ?? []
  const warnings = card.plan.warnings ?? []
  const actionable = card.status === 'pending' || card.status === 'failed'

  return (
    <section
      className='bg-card overflow-hidden rounded-lg border text-sm'
      aria-label={t(CHANGE_TITLE_KEYS[card.plan.type])}
    >
      <header className='bg-muted/50 flex items-center justify-between gap-2 border-b px-3 py-2'>
        <h3 className='font-medium'>{t(CHANGE_TITLE_KEYS[card.plan.type])}</h3>
        <span className='text-muted-foreground text-xs'>
          {t('{{total}} changes', { total: items.length })}
        </span>
      </header>

      <ul className='max-h-64 divide-y overflow-y-auto'>
        {items.map((item) => (
          <ChangeRow
            key={`${item.target}|${item.field}|${item.before}|${item.after}`}
            item={item}
          />
        ))}
      </ul>

      {warnings.length > 0 && (
        <ul className='border-warning/40 bg-warning/10 space-y-1 border-t px-3 py-2 text-xs'>
          {warnings.map((warning) => (
            <li key={warning} className='flex gap-1.5'>
              <TriangleAlertIcon
                className='text-warning mt-0.5 size-3.5 shrink-0'
                aria-hidden='true'
              />
              <span>{warning}</span>
            </li>
          ))}
        </ul>
      )}

      {card.status === 'failed' && card.error && (
        <p className='text-destructive border-t px-3 py-2 text-xs'>
          {t('Not applied: {{reason}}', { reason: card.error })}
        </p>
      )}

      <footer className='flex items-center justify-end gap-2 border-t px-3 py-2'>
        {actionable && (
          <>
            <Button
              variant='ghost'
              size='sm'
              onClick={() => props.onCancel(card)}
            >
              {t('Cancel')}
            </Button>
            <Button size='sm' onClick={() => props.onConfirm(card)}>
              {card.status === 'failed'
                ? t('Try again')
                : t('Confirm and apply')}
            </Button>
          </>
        )}
        {card.status === 'applying' && (
          <span className='text-muted-foreground flex items-center gap-1.5 text-xs'>
            <Spinner className='size-3.5' />
            {t('Applying…')}
          </span>
        )}
        {card.status === 'applied' && (
          <span className='text-success flex items-center gap-1.5 text-xs font-medium'>
            <CheckIcon className='size-3.5' aria-hidden='true' />
            {t('Applied')}
          </span>
        )}
        {card.status === 'cancelled' && (
          <span className='text-muted-foreground flex items-center gap-1.5 text-xs'>
            <XIcon className='size-3.5' aria-hidden='true' />
            {t('Cancelled, nothing was changed')}
          </span>
        )}
      </footer>
    </section>
  )
}
