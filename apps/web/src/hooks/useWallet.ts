'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

const STORAGE_KEY = 'solarproof-wallet'

/**
 * How often (ms) to poll Freighter's isAllowed() while a wallet is connected.
 * Keeps UI state in sync if the user locks their extension or switches account.
 * 30 s is intentionally infrequent — it only fires while the tab is active.
 */
const SESSION_POLL_MS = 30_000

interface WalletState {
  address: string | null
  connected: boolean
}

const initial: WalletState = { address: null, connected: false }

/** URL of the Freighter browser extension install page. */
export const FREIGHTER_INSTALL_URL = 'https://www.freighter.app/'

function isFreighterAvailable(): boolean {
  return typeof window !== 'undefined' && 'freighter' in window
}

/**
 * Maps Freighter / Stellar SDK errors to human-readable messages suitable for
 * display in the UI. Falls back to the original message when unrecognised.
 */
export function getHumanReadableWalletError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : error && typeof error === 'object' && 'message' in error
          ? String((error as { message: unknown }).message)
          : ''

  const message = raw.trim()
  const lower = message.toLowerCase()

  if (!message) {
    return 'Something went wrong while communicating with Freighter. Please try again.'
  }

  if (
    lower.includes('not found') ||
    lower.includes('not installed') ||
    lower.includes('freighter is not') ||
    lower.includes('undefined')
  ) {
    return `Freighter wallet extension not found. Please install it from ${FREIGHTER_INSTALL_URL}`
  }

  if (lower.includes('denied') || lower.includes('rejected') || lower.includes('declined') || lower.includes('cancel')) {
    return 'The transaction was rejected in Freighter. Please approve it to continue.'
  }

  if (lower.includes('not allowed') || lower.includes('unauthor') || lower.includes('permission')) {
    return 'Freighter has not granted access to this site. Please connect your wallet first.'
  }

  if (lower.includes('insufficient') || lower.includes('underfunded') || lower.includes('balance')) {
    return 'Insufficient balance to cover the transfer amount and network fee.'
  }

  if (lower.includes('timeout') || lower.includes('timed out')) {
    return 'The request to Freighter timed out. Please try again.'
  }

  if (lower.includes('network') || lower.includes('fetch') || lower.includes('horizon')) {
    return 'Unable to reach the Stellar network. Please check your connection and try again.'
  }

  if (lower.includes('invalid') || lower.includes('malformed') || lower.includes('xdr')) {
    return 'The transaction could not be built correctly. Please verify the recipient address and amount.'
  }

  return message
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getFreighter(): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (window as any).freighter
}

/**
 * Clears all stale wallet/session data from sessionStorage.
 * Call this whenever a session expires or the wallet is explicitly disconnected.
 */
function clearPersistedSession(): void {
  sessionStorage.removeItem(STORAGE_KEY)
}

export function useWallet() {
  const [state, setState] = useState<WalletState>(initial)
  // `loading` is true during the initial session restore and while a connect
  // request is in flight, so the navbar can render a pending indicator.
  const [loading, setLoading] = useState(true)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  /** Stop the background session-validity poll. */
  function stopPoll() {
    if (pollRef.current !== null) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
  }

  /**
   * Immediately wipe all in-memory and persisted state and stop polling.
   * Used internally when a session expires so no stale data lingers.
   */
  const expireSession = useCallback(() => {
    stopPoll()
    setState(initial)
    clearPersistedSession()
  }, [])

  /**
   * Start polling Freighter's isAllowed() every SESSION_POLL_MS while the tab
   * is visible. Immediately expires the session if the wallet is no longer
   * authorised (e.g. the user locked Freighter or removed the permission).
   */
  const startPoll = useCallback(() => {
    stopPoll()
    if (!isFreighterAvailable()) return

    pollRef.current = setInterval(async () => {
      // Only poll while the tab is visible to save battery / requests.
      if (document.visibilityState === 'hidden') return

      try {
        const freighter = getFreighter()
        const isAllowed: boolean = await freighter.isAllowed()
        if (!isAllowed) {
          expireSession()
        } else {
          // If the user switched accounts, pick up the new public key.
          const currentAddress: string = await freighter.getPublicKey()
          setState((prev) => {
            if (prev.address !== currentAddress) {
              const next: WalletState = { address: currentAddress, connected: true }
              sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
              return next
            }
            return prev
          })
        }
      } catch {
        // Network / extension error — treat as expired to be safe.
        expireSession()
      }
    }, SESSION_POLL_MS)
  }, [expireSession])

  // ── Restore persisted state on mount ───────────────────────────────────────
  useEffect(() => {
    async function restore() {
      try {
        const stored = sessionStorage.getItem(STORAGE_KEY)
        if (!stored) return

        const { address } = JSON.parse(stored) as WalletState
        if (!address || !isFreighterAvailable()) {
          clearPersistedSession()
          return
        }

        // Re-check authorisation without prompting the user.
        const freighter = getFreighter()
        const isAllowed: boolean = await freighter.isAllowed()
        if (isAllowed) {
          // Verify the persisted address still matches the active account.
          const currentAddress: string = await freighter.getPublicKey()
          setState({ address: currentAddress, connected: true })
          startPoll()
        } else {
          // Session was invalid — clear everything so stale data never shows.
          clearPersistedSession()
        }
      } catch {
        clearPersistedSession()
      } finally {
        setLoading(false)
      }
    }
    restore()

    return () => stopPoll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Visibility-change listener ─────────────────────────────────────────────
  // Re-check session immediately when the user returns to the tab so stale
  // state is never shown even if the poll timer hasn't fired yet.
  useEffect(() => {
    async function handleVisibilityChange() {
      if (document.visibilityState !== 'visible') return
      if (!state.connected || !isFreighterAvailable()) return

      try {
        const freighter = getFreighter()
        const isAllowed: boolean = await freighter.isAllowed()
        if (!isAllowed) {
          expireSession()
        }
      } catch {
        expireSession()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [state.connected, expireSession])

  // ── connect ────────────────────────────────────────────────────────────────
  const connect = useCallback(async () => {
    if (!isFreighterAvailable()) {
      throw new Error('Freighter wallet extension not found. Please install it.')
    }
    setLoading(true)
    try {
      const freighter = getFreighter()
      await freighter.requestAccess()
      const address: string = await freighter.getPublicKey()
      const next: WalletState = { address, connected: true }
      // Update in-memory state first so the navbar reacts immediately;
      // persistence is best-effort and must not delay the UI update.
      setState(next)
      try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Storage unavailable (e.g. private mode) — keep the live session.
      }
      startPoll()
      return address
    } finally {
      setLoading(false)
    }
  }, [startPoll])

  // ── disconnect ─────────────────────────────────────────────────────────────
  const disconnect = useCallback(() => {
    expireSession()
  }, [expireSession])

  // ── signTransaction ────────────────────────────────────────────────────────
  /**
   * Ask Freighter to sign a Stellar transaction XDR in-browser.
   * Returns the signed XDR string. Throws a human-readable Error on failure.
   */
  const signTransaction = useCallback(async (xdr: string, network?: string): Promise<string> => {
    if (!isFreighterAvailable()) {
      throw new Error(`Freighter wallet extension not found. Please install it from ${FREIGHTER_INSTALL_URL}`)
    }
    try {
      const freighter = getFreighter()
      const result = await freighter.signTransaction(xdr, network ? { network } : undefined)
      // Freighter returns either a string or an object with `signedTxXdr`.
      const signedXdr: string =
        typeof result === 'string' ? result : (result?.signedTxXdr ?? result?.signedXDR ?? '')
      if (!signedXdr) {
        throw new Error('Freighter did not return a signed transaction.')
      }
      return signedXdr
    } catch (error) {
      throw new Error(getHumanReadableWalletError(error))
    }
  }, [])

  const isFreighterInstalled = isFreighterAvailable()

  return { ...state, loading, isFreighterInstalled, connect, disconnect, signTransaction }
}
