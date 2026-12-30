import './desktop-notices.css'

// Sonner must remain in its original body portal for dialog layering, focus
// and dismissal. Reserve the measured height in the same column as the shell.
// The list is mounted only while notices exist. Other positions are untouched.
export function reserveDesktopNotices(slot: HTMLElement, layer: HTMLElement): () => void {
  const region = layer.querySelector('section')
  const anchored = globalThis.CSS?.supports?.('top', 'anchor(--bp-toast-space top)')
  let list: HTMLElement | null = null
  const measure = (): void => {
    const height = list ? Math.ceil(list.getBoundingClientRect().height) : 0
    const size = height ? `${height}px` : ''
    if (slot.style.height !== size) {
      slot.style.height = size
      slot.toggleAttribute('data-occupied', height > 0)
    }
    if (list && !anchored) {
      list.style.setProperty('--bp-toast-top', `${slot.getBoundingClientRect().top}px`)
    }
  }
  const resize = new ResizeObserver(measure)
  const detach = (): void => {
    if (list) {
      resize.unobserve(list)
      list.removeAttribute('data-build-point-toast-row')
      list.style.removeProperty('--bp-toast-top')
      list = null
    }
  }
  const attach = (): void => {
    const active = layer.querySelector<HTMLElement>(
      '[data-sonner-toaster][data-y-position="bottom"][data-x-position="right"]'
    )
    if (active === list) {
      return
    }
    detach()
    if (active) {
      list = active
      list.setAttribute('data-build-point-toast-row', '')
      resize.observe(list, { box: 'border-box' })
    }
    measure()
  }
  // Native Chromium tracks the slot while the status bar and other cards resize.
  // A renderer without CSS anchors needs an explicit position update too.
  if (!anchored) {
    const shell = slot.closest('.app-layout')?.querySelector('.app-shell-frame')
    if (shell) {
      resize.observe(shell)
    }
    window.addEventListener('resize', measure)
  }
  const changes = new MutationObserver(attach)
  changes.observe(region ?? layer, { childList: true, subtree: !region })
  attach()
  return () => {
    changes.disconnect()
    detach()
    resize.disconnect()
    window.removeEventListener('resize', measure)
    measure()
  }
}
