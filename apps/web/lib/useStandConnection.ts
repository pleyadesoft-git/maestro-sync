'use client'

import { useCallback, useState, useSyncExternalStore } from 'react'

export type StandSyncState = 'synced' | 'reconnecting' | 'offline_local'

export interface UseStandConnectionOptions {
  channelStatus: string | null
}

export interface UseStandConnectionResult {
  isOnline: boolean
  syncState: StandSyncState
  lastSyncedAt: number | null
  markSynced: () => void
}

function subscribeOnlineStatus(callback: () => void) {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('online', callback)
  window.addEventListener('offline', callback)
  return () => {
    window.removeEventListener('online', callback)
    window.removeEventListener('offline', callback)
  }
}

function getOnlineSnapshot(): boolean {
  return typeof navigator !== 'undefined' ? navigator.onLine : true
}

function getServerOnlineSnapshot(): boolean {
  return true
}

/**
 * Monitorea conectividad de red del navegador (`online` / `offline`) mediante
 * `useSyncExternalStore` (sin mismatch SSR ni renders en cascada) y combina con el
 * estado del canal Realtime de Supabase para exponer el estado de atril en escenario:
 * - `'synced'`: conectado a red y suscrito al canal Realtime
 * - `'reconnecting'`: hay red pero el canal Realtime está reconectando / suscribiendo
 * - `'offline_local'`: sin red, operando en modo local con la caché del atril
 */
export function useStandConnection({
  channelStatus,
}: UseStandConnectionOptions): UseStandConnectionResult {
  const isOnline = useSyncExternalStore(
    subscribeOnlineStatus,
    getOnlineSnapshot,
    getServerOnlineSnapshot
  )
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null)

  const markSynced = useCallback(() => {
    setLastSyncedAt(Date.now())
  }, [])

  const syncState: StandSyncState = !isOnline
    ? 'offline_local'
    : channelStatus === 'SUBSCRIBED'
      ? 'synced'
      : 'reconnecting'

  return {
    isOnline,
    syncState,
    lastSyncedAt,
    markSynced,
  }
}
