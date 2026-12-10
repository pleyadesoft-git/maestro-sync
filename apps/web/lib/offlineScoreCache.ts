/**
 * Capa Offline de Escenario para atriles digitales MaestroSync.
 * Almacena partituras, páginas, sistemas y MusicXML en IndexedDB
 * (`maestrosync-stand-cache`, v1) con política LRU (máximo 15 obras)
 * y fallback no-op seguro en SSR o navegadores sin IndexedDB.
 */

const DB_NAME = 'maestrosync-stand-cache'
const DB_VERSION = 1
const STORE_NAME = 'session_scores'
const MAX_CACHED_SCORES = 15

export interface CachedSessionInfo {
  id: string
  workVersionId: string
  directorUserId: string
  title: string
  composer: string
  subtitle: string
  keySignature?: string | null
  timeSignature?: string | null
}

export interface CachedScorePage {
  id: string
  pageNumber: number
  imageUrl?: string | null
  widthPx?: number | null
  heightPx?: number | null
}

export interface CachedScoreSystem {
  id: string
  scorePageId?: string
  pageNumber?: number
  measureStart: number
  measureCount: number
  bboxX: number
  bboxY: number
  bboxW: number
  bboxH: number
  instrument: string
}

export interface CachedSessionScore {
  sessionInfo: CachedSessionInfo
  scorePages: CachedScorePage[]
  scoreSystems: CachedScoreSystem[]
  musicXmlUrl?: string | null
  musicXml?: string | null
  totalMeasures: number | null
  timeSignature: string
  tempoBpm: number
  cachedAt: number
}

interface StoredScoreRecord extends CachedSessionScore {
  key: string
  lastAccessedAt: number
}

function isIndexedDbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined'
}

let dbPromise: Promise<IDBDatabase | null> | null = null

function openCacheDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null)
  if (dbPromise) return dbPromise

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION)

      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' })
          store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false })
          store.createIndex('cachedAt', 'cachedAt', { unique: false })
        }
      }

      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }
        resolve(db)
      }

      request.onerror = () => {
        dbPromise = null
        resolve(null)
      }

      request.onblocked = () => {
        resolve(null)
      }
    } catch {
      dbPromise = null
      resolve(null)
    }
  })

  return dbPromise
}

function pruneLruEntries(store: IDBObjectStore): Promise<void> {
  return new Promise((resolve) => {
    try {
      const getAllReq = store.getAll()
      getAllReq.onsuccess = () => {
        const records = (getAllReq.result as StoredScoreRecord[]) ?? []
        if (records.length <= MAX_CACHED_SCORES) {
          resolve()
          return
        }

        // Ordenar del más antiguo al más reciente por último acceso (fallback a cachedAt)
        records.sort(
          (a, b) =>
            (a.lastAccessedAt ?? a.cachedAt ?? 0) - (b.lastAccessedAt ?? b.cachedAt ?? 0)
        )

        const toRemoveCount = records.length - MAX_CACHED_SCORES
        const victims = records.slice(0, toRemoveCount)
        for (const victim of victims) {
          try {
            store.delete(victim.key)
          } catch {
            /* best effort */
          }
        }
        resolve()
      }
      getAllReq.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

/**
 * Guarda una obra/sesión en la caché local de escenario (IndexedDB) y aplica
 * limpieza LRU manteniendo como máximo las 15 obras más recientes.
 */
export async function saveCachedSessionScore(
  key: string,
  payload: CachedSessionScore
): Promise<void> {
  if (!key || !isIndexedDbAvailable()) return

  try {
    const db = await openCacheDb()
    if (!db) return

    const now = Date.now()
    const record: StoredScoreRecord = {
      ...payload,
      key,
      cachedAt: payload.cachedAt || now,
      lastAccessedAt: now,
    }

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        const store = tx.objectStore(STORE_NAME)
        const putReq = store.put(record)

        putReq.onsuccess = () => {
          void pruneLruEntries(store)
        }

        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })
  } catch {
    // Fallback silencioso para no interrumpir la lectura en escenario
  }
}

/**
 * Recupera una obra/sesión almacenada en IndexedDB por clave y actualiza su timestamp LRU.
 */
export async function loadCachedSessionScore(
  key: string
): Promise<CachedSessionScore | null> {
  if (!key || !isIndexedDbAvailable()) return null

  try {
    const db = await openCacheDb()
    if (!db) return null

    const record = await new Promise<StoredScoreRecord | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        const store = tx.objectStore(STORE_NAME)
        const getReq = store.get(key)

        getReq.onsuccess = () => {
          const found = (getReq.result as StoredScoreRecord | undefined) ?? null
          if (found) {
            try {
              store.put({ ...found, lastAccessedAt: Date.now() })
            } catch {
              /* ignore touch error */
            }
          }
          resolve(found)
        }

        getReq.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })

    if (!record) return null

    const { key: _key, lastAccessedAt: _lastAccessedAt, ...score } = record
    return score
  } catch {
    return null
  }
}

/**
 * Devuelve cuántas obras están actualmente cacheadas en el dispositivo para uso offline.
 */
export async function listCachedScoresCount(): Promise<number> {
  if (!isIndexedDbAvailable()) return 0

  try {
    const db = await openCacheDb()
    if (!db) return 0

    return await new Promise<number>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const store = tx.objectStore(STORE_NAME)
        const countReq = store.count()

        countReq.onsuccess = () => resolve(Number(countReq.result) || 0)
        countReq.onerror = () => resolve(0)
      } catch {
        resolve(0)
      }
    })
  } catch {
    return 0
  }
}

/**
 * Elimina una entrada específica de la caché local (utilidad opcional).
 */
export async function deleteCachedSessionScore(key: string): Promise<void> {
  if (!key || !isIndexedDbAvailable()) return

  try {
    const db = await openCacheDb()
    if (!db) return

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        tx.objectStore(STORE_NAME).delete(key)
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })
  } catch {
    /* ignore */
  }
}
