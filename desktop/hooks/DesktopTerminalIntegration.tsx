import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { SettingsRow } from '../form-controls/SettingsFormControls'

type Mode = { active: boolean; next: boolean }

declare global {
  interface Window {
    buildPointTerminalMode?: {
      read(): Promise<Mode | null>
      request(enable: boolean): Promise<Mode | null>
    }
  }
}

// Keep the provider controls visible only when the local desktop may apply them.
export function DesktopTerminalIntegration({ children }: { children: ReactNode }) {
  const bridge = window.buildPointTerminalMode
  const [mode, setMode] = useState<Mode | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    if (!bridge) return
    let current = true
    const refresh = () => {
      void bridge.read().then(
        (next) => {
          if (current) setMode(next)
        },
        () => {
          if (current) setError(true)
        }
      )
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      current = false
      window.removeEventListener('focus', refresh)
    }
  }, [bridge])

  if (!bridge || (!mode && !error)) return null
  const change = async () => {
    if (busy || !mode) return
    setBusy(true)
    setError(false)
    try {
      const result = await bridge.request(!mode.next)
      if (result) setMode(result)
      else setError(true)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const pending = mode && mode.active !== mode.next
  return (
    <>
      <SettingsRow
        label="Terminal agent integration"
        description={
          pending
            ? mode.next
              ? 'Quit and reopen Build Point to enable hooks for terminal agents.'
              : 'Build Point will stop managing hooks after you quit and reopen it.'
            : mode?.active
              ? 'Build Point can manage hooks in your agent accounts. Use the controls below to select agents.'
              : 'Track agent activity in terminal tabs. Built-in chats work without installing hooks.'
        }
        note={error && <span role="alert">Couldn’t read or save the setting. Reopen Settings to retry.</span>}
        control={
          mode && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void change()}>
              {pending ? 'Undo…' : mode.active ? 'Stop managing…' : 'Set up…'}
            </Button>
          )
        }
      />
      {mode?.active && children}
    </>
  )
}
