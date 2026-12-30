import { readFileSync } from "node:fs";

const root = "src/renderer/src/";
const chrome = root + "app-shell/root-surfaces/AppNotificationCards.tsx";

export function prepareSystemNotices({ read, edit, write }) {
  for (const file of ["desktop-notices.ts", "desktop-notices.css"]) {
    write(root + "components/notifications/" + file, readFileSync(new URL(file, import.meta.url), "utf8"));
  }
  // Keep one original Sonner instance and its modal event guards. Only a
  // mounted desktop workspace contributes a slot; paired clients stay stock.
  edit(root + "App.tsx", [
    ["import { useCallback, useEffect, useLayoutEffect } from 'react'",
      "import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'"],
    ["  const layout = useAppChromeLayout()", `  const noticeSpace = useRef<HTMLDivElement>(null)
  const layout = useAppChromeLayout()`],
    ["                <AppRootSurfaces", `                {desktop && <div ref={noticeSpace} data-build-point-toast-space="" />}
                <AppRootSurfaces`],
    [`          <Toaster closeButton toastOptions={{ className: 'font-sans text-sm' }} />,`,
      `          <Toaster
            closeButton
            noticeSpace={desktop && !managedAuthBlocked ? noticeSpace : undefined}
            toastOptions={{ className: 'font-sans text-sm' }}
          />,`],
  ]);
  edit(root + "components/ui/sonner.tsx", [
    ["import { useRef, type SyntheticEvent } from 'react'",
      `import { useLayoutEffect, useRef, type RefObject, type SyntheticEvent } from 'react'
import { reserveDesktopNotices } from '@/components/notifications/desktop-notices'`],
    ["const Toaster = ({ toastOptions, ...props }: ToasterProps) => {",
      `type Props = ToasterProps & { noticeSpace?: RefObject<HTMLDivElement | null> }
const Toaster = ({ toastOptions, noticeSpace, ...props }: Props) => {`],
    ["  useNotificationCardLayoutVarReader(wrapperRef)", `  useNotificationCardLayoutVarReader(wrapperRef)
  useLayoutEffect(() => {
    const slot = noticeSpace?.current
    const host = wrapperRef.current
    if (!slot || !host) {
      return
    }
    return reserveDesktopNotices(slot, host)
  }, [noticeSpace])`],
    ['        position="bottom-right"', `        position="bottom-right"
        expand={noticeSpace ? true : undefined}
        visibleToasts={noticeSpace ? Number.MAX_SAFE_INTEGER : undefined}`],
  ]);

  // Leave the sibling intro hosts, offer predicates and existing lifecycle
  // logic alone. All persistent cards share a bounded, scrollable row.
  const source = read(chrome);
  const start = source.indexOf("      {autoUpdate.due && autoUpdate.ready ? (");
  const close = "      </NotificationCardStack>";
  const end = source.indexOf(close, start);
  if (start < 0 || end <= start) throw new Error("Review the desktop notification stack.");
  const stack = source.slice(start, end + close.length);
  const nested = stack.replace(/^/gm, "  ").replace(
    '<OverlayBoundary boundaryId="overlay.codex-shared-settings-notice" resetKey={activeView}>',
    `<OverlayBoundary
              boundaryId="overlay.codex-shared-settings-notice"
              resetKey={activeView}
            >`,
  );
  edit(chrome, [
    ["import { isPairedWebClientWindow }", `import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isPairedWebClientWindow }`],
    ["import { Suspense, useEffect, useState, type JSX }", "import { Fragment, Suspense, useEffect, useState, type JSX }"],
    ["/** The bottom-right notification stack and every card that shares it. */", `function DesktopNotices({ children }: { children: React.ReactNode }): JSX.Element {
  return <div data-build-point-notices="">{children}</div>
}`],
    ["  const mainWindow = isMainWindow()", `  const Notices = isWebClientLocation() ? Fragment : DesktopNotices
  const mainWindow = isMainWindow()`],
    [stack, "      <Notices>\n" + nested + "\n      </Notices>"],
  ]);
}
