import { readFileSync } from "node:fs";

const base = "src/renderer/src/components/native-chat/composer/";

export function prepareDraftNavigation({ edit, write }) {
  for (const name of ["PromptLineStatus.tsx", "PromptStatus.tsx", "build-point-draft-lines.ts"]) {
    write(`${base}controls/${name}`, readFileSync(new URL(name, import.meta.url), "utf8"));
  }
  const strip = "src/renderer/src/components/tab-bar/strip/";
  write(`${strip}TerminalJump.tsx`, readFileSync(new URL("TerminalJump.tsx", import.meta.url), "utf8"));
  edit(`${strip}tab-bar-surface.tsx`, [
    ["import { ChevronLeft, ChevronRight, Plus }", "import { ChevronLeft, ChevronRight, Globe, Plus }"],
    ["import { TabStripScrollIndicator }", `import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import { TerminalJump } from './TerminalJump'
import { TabStripScrollIndicator }`],
    ["  const { resolvedGroupId } = runtime", `  const { resolvedGroupId } = runtime
  // TabGroupHeaderStrip marks focus only in a split, and only splits have a close-pane action.
  const workspaceActions =
    (!props.onCloseSplitPane || props.isFocused === true) &&
    !props.terminalOnly &&
    !bot &&
    !botGroup &&
    !sharedBot`],
    ['    <div ref={surfaceRef} className="flex items-stretch h-full overflow-hidden flex-1 min-w-0">', `    <div
      ref={surfaceRef}
      className="@container/workspace-tabs flex items-stretch h-full overflow-hidden flex-1 min-w-0"
    >`],
    ["      </DropdownMenu>\n    </div>", `      </DropdownMenu>
      {workspaceActions &&
      worktreeId !== FLOATING_TERMINAL_WORKTREE_ID &&
      tabStripOverflowState.hasOverflow &&
      props.tabs.length > 0 ? (
        <TerminalJump
          key={resolvedGroupId}
          items={orderedItems}
          activeId={activeClientHostedBrowserRowId === null ? activeVisibleTabId : null}
          titles={itemProjection.disambiguatedTerminalTitles}
          generated={runtime.generatedTabTitlesEnabled}
          activate={itemActions.activateTerminal}
          t={t}
        />
      ) : null}
      {workspaceActions && runtime.managedBrowserCreationEnabled ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost-inset"
              size="icon-xs"
              data-build-point-browser-shortcut=""
              aria-label={t('build-point.workspace.browser', 'Open embedded browser')}
              className="titlebar-no-drag my-auto ml-auto h-pill w-pill shrink-0 text-muted-foreground @max-[228px]/workspace-tabs:hidden"
              onClick={() => props.onNewBrowserTab()}
            >
              <Globe className="size-3.5" aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {t('auto.components.tab.bar.TabBar.4833fb2cbe', 'New Browser Tab')}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>`],
  ]);
  edit(`${base}NativeChatComposerPane.tsx`, [
    ["import { NativeChatComposerDetails, useWorkspaceProps }", `import { DraftGuideProvider } from './controls/PromptLineStatus'
import { NativeChatComposerDetails, useWorkspaceProps }`],
    ["editSession || launchPrompt ? undefined : <NativeChatComposerDetails {...workspace} />",
      `editSession || launchPrompt ? undefined : (
        <DraftGuideProvider
          input={textareaRef}
          composing={imeEnterGesture.isComposing}
          value={disabled ? '' : draft}
          caret={caret}
        >
          <NativeChatComposerDetails {...workspace} />
        </DraftGuideProvider>
      )`],
  ]);
  edit(`${base}controls/NativeChatComposerWorkspace.tsx`, [
    ["import { NativeChatAntigravityAuthChip }", `import { PromptStatus } from './PromptStatus'
import { PromptLineStatus } from './PromptLineStatus'
import { NativeChatAntigravityAuthChip }`],
    [`        <NativeChatAntigravityAuthChip textClassName={FOOTER_TEXT} />
      </span>`, `        <NativeChatAntigravityAuthChip textClassName={FOOTER_TEXT} />
      </span>
      {hostId === 'local' && rowWorktreeId && structuredTransport && !creationId ? (
        <PromptStatus tabId={terminalTabId} worktreeId={rowWorktreeId} />
      ) : null}
      <PromptLineStatus />`],
  ]);
}
