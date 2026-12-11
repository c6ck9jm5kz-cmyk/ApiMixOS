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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BotIcon } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  getOverview,
  listAssistantModelGroups,
  saveAssistantModel,
} from '../api'
import { OPS_ASSISTANT_QUERY_KEYS } from '../constants'
import { useOpsAssistant } from '../hooks/use-ops-assistant'
import { pickDefaultAssistantModel } from '../lib/default-model'
import { AssistantPanel } from './assistant-panel'

const OVERVIEW_REFRESH_MS = 10 * 60 * 1000
const USER_MODELS_STALE_MS = 5 * 60 * 1000

/**
 * Root-only floating assistant. The launcher sits at the bottom right of every
 * page and carries a badge when suppliers have model changes waiting; the
 * conversation survives closing the panel and moving between pages.
 */
export function OpsAssistant() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)

  const overviewQuery = useQuery({
    queryKey: OPS_ASSISTANT_QUERY_KEYS.overview,
    queryFn: getOverview,
    refetchInterval: OVERVIEW_REFRESH_MS,
    retry: false,
  })
  const userModelsQuery = useQuery({
    queryKey: OPS_ASSISTANT_QUERY_KEYS.userModels,
    queryFn: listAssistantModelGroups,
    staleTime: USER_MODELS_STALE_MS,
    enabled: open,
  })

  const availableModels = userModelsQuery.data?.models
  const groupsByModel = userModelsQuery.data?.groupsByModel
  const savedModel = overviewQuery.data?.model ?? ''
  const model = useMemo(
    () => savedModel || pickDefaultAssistantModel(availableModels ?? []),
    [savedModel, availableModels]
  )
  const modelGroups = useMemo(
    () => groupsByModel?.[model] ?? [],
    [groupsByModel, model]
  )

  const refreshOverview = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: OPS_ASSISTANT_QUERY_KEYS.overview,
    })
  }, [queryClient])

  const assistant = useOpsAssistant({
    model,
    groups: modelGroups,
    onOverviewStale: refreshOverview,
  })

  const saveModel = useMutation({
    mutationFn: saveAssistantModel,
    onSuccess: refreshOverview,
    onError: (error: Error) => toast.error(error.message),
  })

  const upstream = overviewQuery.data?.upstream
  const pendingCount =
    (upstream?.pending_add_count ?? 0) + (upstream?.pending_remove_count ?? 0)

  return (
    <div className='fixed right-4 bottom-4 z-40 flex flex-col items-end gap-3 print:hidden'>
      {open && (
        <AssistantPanel
          assistant={assistant}
          overview={overviewQuery.data}
          model={model}
          availableModels={availableModels ?? []}
          onModelChange={saveModel.mutate}
          onClose={() => setOpen(false)}
        />
      )}
      <button
        type='button'
        aria-expanded={open}
        aria-label={
          pendingCount > 0
            ? t(
                'Operations assistant, {{total}} upstream model changes waiting',
                { total: pendingCount }
              )
            : t('Operations assistant')
        }
        title={t('Operations assistant')}
        className='bg-primary text-primary-foreground focus-visible:ring-ring/50 relative flex size-12 items-center justify-center rounded-full shadow-lg transition-transform outline-none hover:scale-105 focus-visible:ring-3 active:scale-95'
        onClick={() => setOpen((current) => !current)}
      >
        <BotIcon className='size-6' aria-hidden='true' />
        {pendingCount > 0 && !open && (
          <span className='bg-destructive absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-medium text-white'>
            {pendingCount > 99 ? '99+' : pendingCount}
          </span>
        )}
      </button>
    </div>
  )
}
