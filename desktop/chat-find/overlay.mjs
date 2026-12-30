import { readFileSync } from 'node:fs'

const chat = 'src/renderer/src/components/native-chat/'
const find = chat + 'viewport/find/'
const row = [
  "import { NativeChatSurface, NativeChatSurfaceFindBar } from './NativeChatSurface'",
  `import { NativeChatSurface, NativeChatSurfaceFindBar } from './NativeChatSurface'
import { NativeChatFindRow } from './viewport/find/NativeChatFindRow'`
]

// Keep the native search, its host context and its own match geometry. Only the
// location of the single bar changes, outside the shrinking scroll viewport.
export function prepareChatFind({ edit, write, read }) {
  if (
    !read(find + 'use-native-chat-find.ts').includes(
      'open: isWebClientLocation() ? undefined : open'
    ) ||
    !read(find + 'NativeChatFindBar.tsx').includes('data-native-chat-find-bar="true"')
  ) {
    throw new Error('Review native chat Find scope before changing its layout')
  }
  for (const file of ['NativeChatFindRow.tsx', 'native-chat-find-row.css']) {
    write(find + file, readFileSync(new URL(file, import.meta.url), 'utf8'))
  }

  edit(chat + 'NativeChatStructuredSession.tsx', [
    row,
    [
      '  const usageProviderProps = {',
      `  const inlineFind =
    surface.find.open !== undefined && props.target.kind === 'local' && !chatBot && !turnBot
  const title = nativeChatPaneHeader(activeProps, ownerWorktreeId, surface.appearance.colorScheme)
  const findBar = (
    <NativeChatHostFindContext value={hostFind}>
      <NativeChatSurfaceFindBar surface={surface} isVisible={props.isVisible} />
    </NativeChatHostFindContext>
  )
  const usageProviderProps = {`
    ],
    [
      '            {nativeChatPaneHeader(activeProps, ownerWorktreeId, surface.appearance.colorScheme)}',
      `            {inlineFind ? (
              <NativeChatFindRow open={surface.find.isOpen} title={title}>
                {findBar}
              </NativeChatFindRow>
            ) : (
              title
            )}`
    ],
    [
      `                  overlay={
                    <NativeChatHostFindContext value={hostFind}>
                      <NativeChatSurfaceFindBar surface={surface} isVisible={props.isVisible} />
                    </NativeChatHostFindContext>
                  }`,
      '                  overlay={inlineFind ? null : findBar}'
    ]
  ])

  edit(chat + 'NativeChatResolvedView.tsx', [
    row,
    [
      '  return (\n    // Relative: a subagent sheet slides up over this pane.',
      `  const inlineFind =
    surface.find.open !== undefined &&
    runtimeEnvironmentId === null &&
    imageRuntimeContext?.target.kind === 'local' &&
    imageRuntimeContext.expectedExecutionHostId === 'local'
  const findBar = <NativeChatSurfaceFindBar surface={surface} isVisible={isVisible} />
  return (
    // Relative: a subagent sheet slides up over this pane.`
    ],
    [
      `        <NativeChatDockTranscript>
          <NativeChatSurfaceFindBar surface={surface} isVisible={isVisible} />`,
      `        {inlineFind ? (
          <NativeChatFindRow open={surface.find.isOpen}>{findBar}</NativeChatFindRow>
        ) : null}
        <NativeChatDockTranscript>
          {inlineFind ? null : findBar}`
    ]
  ])
}
