# Work together in Build Point

Use [Build Point 0.7](install.md) on both machines. This edition starts with [Orca 1.4.327](https://github.com/stablyai/orca/tree/v1.4.327) and the [shared desktop fork](https://github.com/kapilnchauhan77/orca/tree/aebefc7b95df37c9c22fa4e3618775224de6b0dc). It includes the original desktop’s editor, browser, terminal, worktrees and agent tools. Blood decodes the group history. The host owns the conversation, the running agents and their tool permissions.

## Try a project chat

1. On the host, open a project you can edit. Start a local agent chat. Send a short message so the thread has a saved reply. Claude and Codex need their respective provider sign-ins.
2. Click **Share** beside the thread title or on its sidebar row. Choose **Viewer** to read, or **Contributor** to let a trusted person prompt the host’s agent. Enter a guest name, choose an expiry and click **Create link**. Make a distinct link for each person.
3. Open a project on the other desktop. Use **Send to Mac…** or **Send to Linux…** in the host’s Share dialog and confirm the paired computer. Accept with **Join** on the other machine. To transfer the link manually, copy it before closing Share, transfer it privately and choose **Rooms → Join Shared Thread from Clipboard** there. Use **Ctrl+Alt+Shift+J** on Linux or **⌘⌥⇧J** on Mac. Drag the divider to resize the conversation. **Rooms → Join in Separate Window from Clipboard** also works when you only need the conversation.
4. With contributor access, ask the agent to explain one small function. In the guest panel, **Enter** adds a line and **Ctrl+Enter** or **⌘+Enter** sends. Check that both participants see the guest’s name. A viewer has no composer.
5. Look for the reply to grow while the agent writes. Local Claude and Codex chats support partial replies when the provider sends visible text in chunks. A short answer or a provider that sends a single result may appear all at once. The guest sees recent conversation text. Tool events, private reasoning, file attachments and other threads stay out of this feed.
6. Open **Share** on the host and revoke this guest’s invitation. Check that their conversation closes and the link no longer opens. A separate invitation should keep working.

The send button requires a paired Linux and Mac installation of 0.7.5 or later, the default local address and a running app at both ends. The two desktops use their configured SSH aliases. The invitation travels over standard input. Sending confirms that the other desktop received the offer. The recipient still chooses whether to join. If delivery is unconfirmed, check the other computer before using the clipboard. There is no automatic retry. Choose **Cancel** for unexpected requests.

Only send invitations privately. Anyone holding a contributor link can direct the host’s agent within its configured permissions. The agent can read or change files and may include sensitive content in a reply. Review the history first. Revocation cannot remove a copy someone already saved.

## Edit and preview changes

Choose **Find open chat** in the tab strip, or press **Ctrl+Alt+Shift+K** on Linux or **⌘⌥⇧K** on Mac. Search by title or provider, verify the destination and press Enter to switch. Press Escape to keep working in the current tab. In a narrow desktop window the sidebars open as temporary drawers so the editor and prompt can use the full width.

With workspace details visible, check the label below your draft when you have several local chats open. It uses the same order, title and provider as **Find open chat**. Select a short passage of plain text to see a word count when space permits. In local desktop conversations, Find opens above the transcript so it leaves the matching line visible.

To reuse part of a prompt, open two idle local chats in the same workspace. Select plain text in the first draft. Use **Copy selection to another draft** next to Attach. Check the title and provider, then choose the other chat. Repeated titles show their numbers from **Find open chat**. Build Point opens that chat and appends the text after its existing draft. Review it before sending, or press **Ctrl+Z** or **⌘Z** once to undo the addition. The first draft and clipboard stay intact. If either draft changes while you choose, check both chats and select the text again. Commands, mentions, attachments and some large selections are ineligible.

To include code from a file, select it in the editor and choose **Add to Chat → Quote in open draft** from the context menu. Check the filename, line range and chat title before choosing a destination. The quote uses the text you see, including unsaved edits. It goes at the end of the draft, and you can undo it with **Ctrl+Z** or **⌘Z**. The file stays as you left it. Review the draft before sending. This option needs a named, idle local chat in the same workspace. Some files and large selections are ineligible.

On a completed native reply, open the code block menu and choose **Add code to draft**. Long prompts have start and end controls. When the workspace tab strip has enough room, its globe opens the embedded browser. The new-tab menu also offers the browser. To mark up a page, right-click **Annotate, grab or draw** on the browser toolbar and choose **Draw on screenshot**.

Open **Files** in the shared panel. Choose a source file, edit it in the workspace and save with **Ctrl+S** or **⌘S**. Run your project’s development server in the workspace terminal. Click **Browser** and enter the URL the server printed. After another save, refresh the embedded page if the server lacks live reload. The shared panel can stay open while you work.

Use **Wrap** for long lines in a guest reply. **Copy code** copies just the displayed block. If a separate guest window blocks clipboard writes, use the regular Copy shortcut on the selected text. Selecting text pauses visible updates so you can keep reading. Clear the selection or use **Jump to latest** to see new replies.

Starting with 0.7.2, a guest following a small active project thread can receive partial replies up to eight times per second. Larger pages, additional readers and slower history reads reduce that frequency. The provider and network also affect how quickly you see the next words.

Files and browser tabs follow the workspace you selected. Starting with 0.7.1 the shared panel labels local and remote projects separately. Select an already connected workspace to use its files and browser. The browser needs support from that workspace’s host. An invitation shares the conversation. It does not synchronize two checkouts or give the guest a shell. To work on one tree, connect both workspaces to the same trusted development host with separately authorized SSH access. Agree on which files each person owns. For independent edits use separate worktrees and exchange Git commits. Check paths and the Git branch before saving.

## Share several agents

Choose **Rooms → Set Up Multi-Agent Group…** and pick a local project. Use existing bots, or review the account, provider and permissions before creating each one. Each bot runs in its own folder on the host. The project gives it repository context. For a joint edit, name the exact checkout and agree on which files each agent will change.

Click **Choose members**. If the project has one eligible local Claude and one eligible local Codex, use **Select Claude + Codex**. Check the names and permissions. Choose **Undo pair** to start over or select members individually.

If the pair has one unambiguous local group, **Open existing group** shows its name and default responders. Check them before opening the original room. The match uses the bots’ current project assignments. Reopening a room leaves its history and permissions in place. To return to another discussion or choose among multiple matches, open **Bots**.

To start a new group, give it a name and click **Create**. Claude is the default responder when you use the pair shortcut. Address `@everyone` to ask both agents.

Open the group or a discussion within it and use **Share**. From the guest panel, select one or more agents before sending a request. Check the names next to the prompt. If a selected agent disappears or changes names, clear the selection and choose again before sending. Deselect all agents to post a note. Each agent has its own turn. Guests see explicitly public text as it becomes available and each published answer. Private work between tools stays with the host. A project chat always targets its own agent.

## Resume work after a restart

Keep Build Point running on the host while guests collaborate. **Settings → Chat → Behavior → Resume running agents on restart** controls whether the host asks agents to continue interrupted work automatically. An agent still running in the background can reconnect to its original turn even with this setting off.

If an agent stopped, review its last reply, file changes and other tool effects before sending anything again. Build Point checks each group member separately. An automatic continuation accepted by one member cannot release another member’s paused queue. If recovery is off, refused or unconfirmed, check the affected member’s controls on the host.

- **Resume [name]’s queue** releases waiting prompts for that member. Use it when those prompts can safely run.
- **Continue with [name]** requests another turn for an eligible interrupted answer. It appears when that member has no queued prompts.

An agent accepting a continuation does not guarantee the previous operation finished. Check external actions such as pushes or deployments before repeating them.

## Check the workspace

- Share terminal conversations as a viewer when a supported, verified transcript is available. Start a local chat for two-way prompting.
- For a phone-sized web preview, open the browser’s **⋯ → Viewport Size** menu and choose **Mobile S**, **Mobile M** or **Mobile L**. To run a native app, open the emulator pane with an Android emulator or a supported simulator configured on that host. For remote control from a phone, use the mobile pairing settings. A thread invitation grants neither device access nor phone pairing.
- In a paired compact web workspace, tap **Chats** (the two chat bubbles on smaller screens) to search open conversations by title or agent. Check the project and worktree in the heading, then tap a result. The button appears when at least two eligible chats are open in the verified workspace. The shared thread dock still shows only the invited conversation.
- If joining fails, check the expiry, make sure the host is open and confirm that the guest’s configured SSH alias still reaches the host. Follow the [pairing and recovery steps](install.md). Leave the room listener on loopback.
- [Build Point Native](https://github.com/kapilnchauhan77/build-point/tree/native-blood) has its own profile and `buildpoint://` invitations. The desktop can offer to open those in the installed native edition. To use the desktop workspace on both ends, create a fresh invitation from the full desktop.
