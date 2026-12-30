// The workspace tab strips share the native titlebar. Reserve a row before
// the status bar instead, keeping the composer and window controls usable.
const renderer = "src/renderer/src/";
const root = renderer + "app-shell/AppRootSurfaces.tsx";
const cards = renderer + "app-shell/root-surfaces/AppNotificationCards.tsx";
const notice = renderer + "components/agent-cli-update/AgentCliAutoUpdateCard.tsx";


export function prepareAgentUpdateNotice({ edit, read }) {
  function block(file, first, after) {
    const source = read(file);
    const start = source.indexOf(first);
    const end = source.indexOf(after, start);
    if (start < 0 || end <= start) throw new Error("Review agent update notice in " + file);
    return source.slice(start, end);
  }

  const notifications = block(root, "      <AppNotificationCards\n",
    '      <OverlayBoundary boundaryId="overlay.native-chat-resume-on-restart"');
  const status = "      {statusBarVisible && supportsStatusBar ? (";
  edit(root, [[notifications, ""], [status, notifications + status]]);

  // Preserve the main-window, policy, onboarding and delay gates as well as
  // the precedence of other offers. Only the announcement leaves the stack.
  const announcement = block(cards, "        {autoUpdate.due && autoUpdate.ready ? (",
    "        {mountCliCard ? (");
  const stack = "      <NotificationCardStack>";
  edit(cards, [[announcement, ""], [stack, announcement.replace(/^  /gm, "") + stack]]);

  // Keep the original answer handler, translated labels, Escape semantics,
  // retry path and Settings link. No update preference changes on display.
  edit(notice, [
    ["import { AgentIcon } from '@/components/agent/icons/AgentIcon'\n", ""],
    ["import { Badge } from '@/components/ui/badge'\n", ""],
    ["import { Card } from '@/components/ui/card'\n", ""],
    ["import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'\n", ""],
    [block(notice, "function LatestModelVisual()", "/** Announces"), ""],
    ["  const prefersReducedMotion = usePrefersReducedMotion()\n", ""],
    [block(notice, '    <div className={prefersReducedMotion', '  )\n}'), `    <div
      data-agent-cli-update-notice=""
      role="complementary"
      aria-label={title}
      aria-busy={saving}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border bg-background px-3 py-1.5 text-xs text-foreground [overflow-wrap:anywhere]"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          void answer('auto')
        }
      }}
    >
      <div className="min-w-0">
        <p role="status" className="text-muted-foreground">
          <span className="me-1 font-medium text-foreground">{title}</span>{' '}
          {t(
            'agentCliUpdate.defaultOnBody',
            'Build Point installs agent updates where it can, or reminds you.'
          )}
        </p>
        {saveState === 'failed' ? (
          <p role="alert" className="mt-1 text-destructive">
            {t('settings.automaticUpdates.saveFailed', 'Could not save automatic updates.')}
          </p>
        ) : null}
      </div>
      <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
        <Button
          size="toolbar"
          className="h-auto min-h-7 max-w-full whitespace-normal"
          disabled={saving}
          onClick={() => void answer('auto')}
        >
          {t('agentCliUpdate.gotIt', 'Got it')}
        </Button>
        <Button
          size="toolbar"
          variant="secondary"
          className="h-auto min-h-7 max-w-full whitespace-normal"
          disabled={saving}
          onClick={() => void answer('remind')}
        >
          {t('agentCliUpdate.turnOff', 'Turn off auto-update')}
        </Button>
        <NoticeCloseButton
          className="static z-auto shrink-0 border-transparent bg-transparent"
          label={t('agentCliUpdate.toastClose', 'Close')}
          onClick={() => void answer('auto')}
          disabled={saving}
        />
      </div>
    </div>
`],
  ]);
}
