import { readFileSync } from "node:fs";

const base = "src/renderer/src/components/native-chat/composer/";

export function prepareDraftNavigation({ edit, write }) {
  for (const name of ["PromptLineStatus.tsx", "build-point-draft-lines.ts"]) {
    write(base + "controls/" + name, readFileSync(new URL(name, import.meta.url), "utf8"));
  }
  // This is the same managed-browser action and entitlement as New Browser Tab.
  // Keep the strip's "+" and scroll controls available in small split panes.
  edit("src/renderer/src/components/tab-bar/strip/tab-bar-surface.tsx", [
    ["import { ChevronLeft, ChevronRight, Plus }", "import { ChevronLeft, ChevronRight, Globe, Plus }"],
    ["      </DropdownMenu>\n    </div>", `      </DropdownMenu>
      {!props.terminalOnly && !bot && !botGroup && !sharedBot &&
      props.isFocused !== false && runtime.managedBrowserCreationEnabled ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t('build-point.workspace.browser', 'Open embedded browser')}
              className="titlebar-no-drag my-auto ml-auto h-pill w-pill shrink-0 text-muted-foreground @max-[470px]/tab-strip:hidden"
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
  edit(base + "NativeChatComposerPane.tsx", [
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
  edit(base + "controls/NativeChatComposerWorkspace.tsx", [
    ["import { NativeChatAntigravityAuthChip }", `import { PromptLineStatus } from './PromptLineStatus'
import { NativeChatAntigravityAuthChip }`],
    [`        <NativeChatAntigravityAuthChip textClassName={FOOTER_TEXT} />
      </span>`, `        <NativeChatAntigravityAuthChip textClassName={FOOTER_TEXT} />
      </span>
      <PromptLineStatus />`],
  ]);
}
