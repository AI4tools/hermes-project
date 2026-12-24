import { atom } from 'nanostores'

import { $gateway } from './gateway'
import { ambientRequestFor } from './session-gone-latch'
import { requestForOwnedSession } from './session-states'

/** Code acts; Plan researches and proposes, with the mutating tools removed agent-side. */
export type SessionMode = 'code' | 'plan'

const STORAGE_KEY = 'hermes.sessionModes'

function loadStoredModes(): Record<string, SessionMode> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    const modes: Record<string, SessionMode> = {}

    for (const [sessionId, value] of Object.entries(parsed || {})) {
      if (value === 'plan' || value === 'code') {
        modes[sessionId] = value
      }
    }

    return modes
  } catch {
    return {}
  }
}

/** Last known posture per session id; 'code' when absent. */
export const $sessionModeBySession = atom<Record<string, SessionMode>>(loadStoredModes())

export function sessionModeFor(sessionId: string | null | undefined): SessionMode {
  return (sessionId && $sessionModeBySession.get()[sessionId]) || 'code'
}

/**
 * Flip a session's posture. The UI updates immediately; the backend persists it and rebuilds the
 * session's agent, so the restriction applies from the NEXT turn — a streaming turn is not cut off.
 */
export async function setSessionMode(sessionId: string, mode: SessionMode): Promise<void> {
  const previous = $sessionModeBySession.get()
  const next = { ...previous, [sessionId]: mode }
  $sessionModeBySession.set(next)

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // A quota/private-mode failure must not block the switch itself.
  }

  const gateway = $gateway.get()

  if (!gateway) {
    return
  }

  try {
    await requestForOwnedSession(sessionId, ambientRequestFor(gateway), 'session.mode.set', {
      session_id: sessionId,
      mode
    })
  } catch (error) {
    $sessionModeBySession.set(previous)

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(previous))
    } catch {
      // best effort
    }

    throw error
  }
}
