import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'

type Peer = 'Mac' | 'Linux'
type Outcome = 'sent' | 'cancelled' | 'unavailable'
type InvitationApi = {
  target: (url: string) => Promise<Peer | null>
  send: (url: string) => Promise<Outcome>
}

function invitationApi() {
  return (window as Window & { buildPointInvite?: InvitationApi }).buildPointInvite
}

type Offer = { url: string; target: Peer; state: 'idle' | 'sending' | Outcome }

export function SendInvitation({ url, disabled }: { url: string; disabled: boolean }) {
  const [offer, setOffer] = useState<Offer>()
  const inFlight = useRef(false)
  const current = useRef('')
  useEffect(() => {
    const api = invitationApi()
    if (!api) {
      return
    }
    current.current = url
    inFlight.current = false
    let active = true
    void api
      .target(url)
      .then((target) => {
        if (active && target) {
          setOffer({ url, target, state: 'idle' })
        }
      })
      .catch(() => {})
    return () => {
      active = false
      current.current = ''
    }
  }, [url])

  if (!offer || offer.url !== url) {
    return null
  }
  const { target, state } = offer
  if (state === 'sent') {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        Invitation sent. Choose Join on {target} to open this thread.
      </p>
    )
  }
  if (state === 'unavailable') {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        Delivery unconfirmed. Keep both desktops open. Check {target} for the invitation or copy the
        link.
      </p>
    )
  }
  const send = async () => {
    const api = invitationApi()
    if (disabled || inFlight.current || current.current !== url || !api) {
      return
    }
    inFlight.current = true
    setOffer({ ...offer, state: 'sending' })
    let outcome: Outcome = 'unavailable'
    try {
      outcome = await api.send(url)
    } catch {
      // A missing acknowledgement cannot tell us whether delivery occurred.
    }
    if (current.current !== url) {
      return
    }
    inFlight.current = outcome !== 'cancelled'
    setOffer({ ...offer, state: outcome })
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="mt-1 justify-self-start"
      disabled={disabled || state === 'sending'}
      onClick={() => void send()}
    >
      {state === 'sending' ? 'Sending…' : `Send to ${target}…`}
    </Button>
  )
}
