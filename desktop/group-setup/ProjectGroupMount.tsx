import { Suspense, useEffect, useState } from 'react'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { toast } from 'sonner'

const Setup = lazyWithPreload(() => import('./ProjectGroupSetup'), {
  reloadKey: 'build-point-project-group'
})

/** A menu request opens an owner dialog. It carries no parameters and can
 *  never create a bot, select a project or issue an invitation by itself. */
export function ProjectGroupMount(): React.JSX.Element | null {
  const profile = useAppStoreKey('activeOrcaProfileId')
  const [active, setActive] = useState<{ profile: typeof profile } | null>(null)
  useEffect(() => {
    if (!window.buildPointRooms) {
      return
    }
    const show = () => {
      if (active) {
        return
      }
      if (document.querySelector('[role="dialog"][data-state="open"],[role="alertdialog"]')) {
        toast.info('Finish the open dialog before setting up a group.')
        return
      }
      setActive({ profile })
    }
    window.addEventListener('build-point-group-setup', show)
    return () => window.removeEventListener('build-point-group-setup', show)
  }, [active, profile])
  if (active && active.profile !== profile) {
    setActive(null)
    return null
  }
  return active && window.buildPointRooms ? (
    <Suspense fallback={null}>
      <Setup onClose={() => setActive(null)} />
    </Suspense>
  ) : null
}
