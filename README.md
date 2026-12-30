# Build Point

**The focal point for creative building.** Work in a project thread with people and agents. Keep the repository, agent accounts and durable work queue on one host. Share the conversation with a teammate and let them join from a second computer or phone.

This is the native preview for Linux x86-64 on Wayland and Apple silicon macOS. Build Point runs as compiled Blood programs. It uses Vulkan through wgpu-native on Linux and Metal on macOS. The optional browser uses system WebKit. Two Objective-C adapters connect to macOS. The desktop and service processes need no Electron, Node.js, JavaScript or TypeScript. External provider tools have their own dependencies.

## Try it

Install the [platform prerequisites](native/INSTALL.md), then run these commands from a fresh checkout.

```sh
git clone --branch native-blood https://github.com/kapilnchauhan77/build-point.git
cd build-point
bash native/tools/build.sh --tests
dist/native/build-point-worker-smoke
dist/native/build-point-extensions-smoke
bash native/tools/install.sh
~/.local/bin/build-point-native
```

1. Open a local folder, create a thread and select **Review** and **Navigator**. On Mac with Claude or Codex installed, choose each under **+**. Both stay visible next to the draft once selected. Send a question to run two offline project scans. Deselect the agents to send a note.
2. Use **Share** beside any thread or in its header. Choose a viewer or contributor. Grant access to offline agents only when needed. Create the invite and copy the link privately.
3. In another window choose **Join shared thread** and paste the link. Try a note and check the same thread on the host. In **Share**, revoke the invitation to end access.
4. In **Accounts**, check whether the provider CLIs are installed. Register individual signed-in account folders for Claude Code and Codex CLI. The desktop remembers a separate login for each provider in each thread. Check the names before sending. These services may process your project data and charge your accounts.
5. To carry someone’s result into another agent’s session, choose **Quote**, add an instruction and select the target agents. **Preview** shows the outgoing message. Each provider keeps its own session. Quoting lets you choose which context to pass along. On Mac, open **…** to find **Quote**. **Copy** stays beside the message.

Use a disposable project to try this preview. Keep backups of important work. The preview uses its own profile under `~/.local/share/build-point-native`. It leaves earlier editions and their data in place. The [previous desktop edition](https://github.com/kapilnchauhan77/build-point/tree/main) remains on `main`.

## Write a prompt and read code

**Switch between Claude and Codex.** Agent tabs show your last thread for each provider. **Open** takes you to a different conversation. In a wide window with one provider selected, the composer shows the destination beside your login and permissions. Use **Ctrl+1** for Claude and **Ctrl+2** for Codex, or Command on macOS. The first use starts a private draft. Choose **+** to start another one. In short windows and while you search or expand the prompt, tabs move below the project list.

On Mac, tabs appear once the project has a saved agent shortcut. The new thread form and shared conversations leave them out to keep agent choices in one place. In a shared conversation use the controls under your draft to choose who responds. Use **⌘N** for a new thread or **⌘1** and **⌘2** for agent shortcuts.

**Start a named draft.** In a local project press **Ctrl+N**, optionally name the thread, and choose Claude or Codex. The buttons show the login and file permissions. Use **Ctrl+Shift+1** or **Ctrl+Shift+2** while this form is open. You can also start a named thread without an agent. Opening a thread never submits a prompt. Check the login and recipients before sending.

Sending to Claude or Codex alone updates that provider’s shortcut for the current project. A multi-agent send leaves both shortcuts in place. The local shortcut file holds up to 32 project, provider and thread references. It contains no messages or account names. Guests stay in the conversation that the host shared.

Each thread has its own draft, login and recipients. Wait for the thread title to change before typing. If you edit the original prompt or file while the new thread opens, Build Point keeps you in the original thread. Select the shortcut again when you’re ready. If you start typing before a saved draft loads, check the selected agents. **Note only** means sending will post a message without running an agent. People in a shared thread can read posted notes.

For a long answer, choose **Start of reply** in the header to see the opening lines. Choose **Latest** to return. Your draft stays open.

At the bottom of a long reply, **You wrote** previews the first line of your last message. Choose **Read** to see the full text and press Escape to return to the same draft. The preview appears in a local owner thread when your sent message immediately precedes the reply. In a conversation with several agents, that order alone cannot tell you which request started the job.

**Closing the desktop with unsaved work**

On a normal quit, Build Point waits for confirmation of local owner draft saves. If a save stalls or another window changed the draft, the app stays open. Choose **Keep editing** or press Escape to return. Copy your unsaved text before resolving a conflict. **Retry save** is available after a failed save. **Quit without saving** can discard your latest edits. If you already pressed Send and see **A message is queued**, keeping the window open resumes that send. Quitting drops the queued message. A crash or forced stop can still lose edits.

Long drafts grow as you type. Expand the prompt and use **Find**. The current match has a solid background. Underlines mark other visible matches. Move to the occurrence you want and choose **Replace**. Type the replacement or leave it empty to delete the match. In windows at least 470 points tall, a preview shows the selected occurrence and the proposed change. An ellipsis marks a shortened excerpt. Click the action or press Tab then Enter. Check the highlighted change and use **Undo** or **Redo**. The editor stays open and nothing is sent.

Open a thread and focus the prompt. Enter sends by default. Shift+Enter adds a line. To write longer requests, click **Enter to send** below the prompt. Enter now adds a line and Ctrl+Enter sends. Click the shortcut again to switch back. This preference persists for the local owner. In **Expand**, Enter always adds a line. Use Ctrl+Enter to send, or click the arrow. On wider layouts the arrow also says **Post note** or **Send** depending on who you selected. Use Command in place of Ctrl on macOS. Check the recipients in **Preview** before sending.

To undo a phrase, press Ctrl+Z. Ctrl+Shift+Z brings it back. Adjacent typing, including spaces, forms one step for up to 64 characters. A pause longer than 750 ms, moving the cursor, pasting or starting a new line starts a separate edit. If you replace a selection by typing or pasting, Undo reselects the original text in the same direction. You can immediately type a different replacement.

Long drafts use slightly smaller text and tighter spacing at 4,096 bytes or 24 line breaks. Lines can reflow when crossing this threshold. Choose **Expand** or press Ctrl+E to focus on the draft.

If a paste fails, the selection stays in place and sending pauses in this window. Copy as plain text and retry, edit the draft, or choose **Keep text** after checking what remains. **Keep text** re-enables sending without posting anything. On Wayland, `wl-copy --type 'text/plain;charset=utf-8'` tells the clipboard to treat its input as text.

If the saved draft arrives after you start typing or try to paste, choose **Review saved draft** to open it. Until then, the old recipients stay off the new prompt. An interrupted send also waits for review if you have started another message. Finish composing any text and let the saved logins load before you restore a draft. If a recipient’s login changed, check whether the message arrived and choose agents again. Retrying the same message with unchanged recipients keeps its delivery ID even if another provider's login changed.

Everyone in a shared thread can see what you send. **Note to everyone** posts a message without calling an agent. **Ask Codex · shared** requests a Codex reply in the same conversation. If you choose several agents, the footer shows their count and their names stay highlighted beside the draft.

As the owner, choose **Start private thread** or press Ctrl+Shift+N (⌘Shift+N on Mac) to start a separate thread in the same project. Enter a name and choose any agents again. If you have an unsent draft, the new thread gets a copy. The original stays unsent in the shared composer. No guests, message history or running jobs carry over.

**Working on two tasks with the same agent?** Select the agent, type the second prompt and choose **Parallel** or press Ctrl+Shift+R. Confirm the title, recipients and accounts, then choose **Create with draft**. Check the copy and press Ctrl+Enter to send it. The new thread has its own provider sessions and no guests. Agents in that thread always have read-only access, even in projects where Codex can edit. The original draft stays unsent. Use **Fleet & tasks** to monitor or cancel either job. Concurrent readers can run together. A project write waits for readers and blocks later readers. Messages to the same agent and login in one thread still run in order.

**Splitting a draft?** Cut text in the local prompt. For an unsent draft without a recipient, choose **New thread · No agent** or **New thread with cut text**. The draft stays in the same project. You can remove a blank line left by the cut. While the offer is visible, **Ctrl+Shift+D** and **Ctrl+N** followed by Enter with a blank title both start a draft without a recipient.

To keep one selected agent, choose the **New thread** button that names Codex or Claude. Check the login on that button. This option appears in a private local thread when the provider is available and the full login fits. The new draft opens for review. Sending still takes a separate action.

Build Point gives the thread a neutral name. An unsent excerpt stays in the local draft view. After the first confirmed desktop message, its opening line helps you recognize a new automatically named thread in the project sidebar, chat, agent tabs, Ctrl+K and local Fleet. It stays available after you reopen the same local workspace. To keep a neutral label, type your own title before creating the thread.

The label comes from the sent message. Invitations, remote Fleet and shared titles keep the original name. Changes to your login, host identity, project or sharing permissions can hide the label. Older threads keep their existing names.

For a custom name, press Ctrl+N after the cut, enter a title, then choose **New thread with cut text**. This uses the original cut even if the clipboard changes. Use × to dismiss the offer. Return with Ctrl+[ and undo once to restore the original selection, including any blank line you removed as part of the cut. The new thread stays intact.

**Replacing a phrase?** When you paste over a short, single-line selection in the regular composer, the old words stay hidden. Choose **Compare** to review the old and new words side by side. Only your current draft goes into the message. Undo restores the old words and selection. The comparison disappears on your next edit or when you switch threads.

**Interrupted while writing?** Click the back arrow in the chat header or press **Ctrl+[** to switch between the current and previous local thread. Build Point remembers the expanded editor, selection and scroll position in this window. You can undo edits in the most recent draft when you return. After restarting, check the agent chips as well as the account. Explicit choices persist even in an empty prompt. A changed login clears the saved recipients and prompts you to review them.

Type **@** at a word boundary in a local project to find a file. Select a match with the arrow keys and press Tab to insert its relative path. Press Escape to keep the text as written. The menu leaves file contents and agent selections alone. Open **Preview** to search, wrap or copy the full draft.

Select text in a reply or open a code block in the reader. **Add to draft** carries the selection back to your prompt with its source. For a local project, open **Files & changes** to read a file, inspect a staged or unstaged diff, or search across files. Open a search result to select the match in the source. Use Escape to go back.

**Editing an example?** Choose **Copy code** on a short, single-line block and paste it into the same thread. The compact prompt shows the original beside your edit when both fit. In a narrow window the comparison centers on the first change. An ellipsis marks omitted text. If even the excerpts do not fit, the strip shows the start of the original. The comparison works for up to 240 bytes without tabs. Hide it with **×**. Only the text in your draft goes into the message.

If you already have a line number, press Ctrl+J and type `src/main.py:96` in **Files**. Press Enter to open the matching file. A single line opens near the center of the editor so you can see the surrounding code. Add a column with `:96:5` or select a range with `:96-105`. Long ranges open at their start. If several files match, pick the one you mean. In an open file, choose **Go to line** in the footer or press Ctrl+G.

Select a line with Ctrl+L. The selected code keeps its syntax colors, and the footer shows the source lines included in the selection. A trailing line break belongs to the line you selected. Choose **Add to draft**, then press Ctrl+P to check the exact text, recipients and permissions before sending. The editor and preview keep the language label and fence markers. During text input, complex scripts and long lines can use a single text color to preserve shaping and caret placement.

**Writing with a file open?** Choose **Thread** in a project file to return to your draft. Click the filename near the thread title to go back to the selection. A narrow window shows a file icon. Ctrl+Shift+L switches both ways.

**Moving between a test and its implementation?** Open both files in turn. Click the other filename in the header or press Ctrl+Shift+O to switch between them. Save edits before switching. Each switch reads the file again. A changed file opens at the start for review.

**Returning after a restart?** Choose a file in the thread header or press Ctrl+Shift+L to reopen the last one. When space allows, the header shows up to two filenames and line numbers. The thread keeps focus until you choose a file. Build Point checks access and opens the current file read-only. For one local project at a time, the owner's profile remembers up to two relative file paths, content hashes and reading positions. These shortcuts can follow you to other threads in that project. **Files → Forget positions** clears the saved locations. Unsaved file edits are never part of this shortcut.

To check a fix in a trusted writable project, choose **Checks** above the file. Review and run your command. Click the filename by **Project checks** to reopen the same lines. Look below the source for the last result. It describes an earlier run and can be out of date. **Back to check** restores the output and its selection.

After editing, press **Ctrl+Shift+R** or choose **Save & review** beside **Save**. In narrow windows and while text is selected, look below the code. This saves the file and opens the last command for review. For a saved file use **Ctrl+R**. When space permits, the review shows up to three saved lines around the cursor alongside the folder and arguments. Read the command and choose **Run check** to approve it once.

When space allows, two earlier short runs appear side by side above the current result. Choose **Recent checks** or press Ctrl+Shift+H for the history in this thread. Quote a selection within a single result. The draft keeps the selected lines, normalizes line breaks to LF and leaves out the labels between runs. Check the output for secrets before sharing it.

**Changed threads during a fix?** In the same project, open Checks and press Ctrl+R to review the last command. Run it again to see up to three results together. **Project 5/6 → 6/6 passed** means five tests passed on the previous run and all six passed this time. The counts appear only when each result lists distinct cases and the summary agrees. Otherwise you’ll see status icons or words. The full output stays in the original thread.

Paste a phrase into **Find** to search across line breaks and tabs in a thread, expanded draft or file. The search field shows line breaks as `\n` and tabs as `\t`. Pasting the two literal characters `\n` instead searches for those characters. Search across all threads takes a single line.

Thread search starts in the newest matching message. **1** marks the oldest retained match. Build Point centers the amber match where space allows and highlights neighboring matches in teal. A match beyond a long message's preview opens a short excerpt. Choose **Read full** for the complete message.

Press Enter for the next result or Shift+Enter to go back. Within a message, whole identifiers come first, from the last occurrence up. For example, `P2` comes before the substring in `P20`, so the numbers can jump. The search retains up to 512 results. Choose **Search older** to look beyond the loaded messages. A failed search in the file reader clears the highlighted selection.

When local projects share a name, look for a folder hint or project number. Press Ctrl+K and type part of the folder name to narrow the list.

In a split view, adding a selection from the pinned file to your draft makes Ctrl+Shift+L return to that file. In Git changes, a stronger highlight marks changed words, numbers and operators inside paired lines. Long or ambiguous edits keep their line colors. Copy and quote actions use the original patch text.

For CSV and TSV files, choose **Grid** to line up columns. Select a cell or drag across a range. **Source** shows the same selection with its original delimiters. Copy preserves the source bytes. **Add to draft** includes the path and physical line numbers and uses the draft’s line endings. [Grid limits](native/project/README.md#reading-tables) explain when a file opens only as text.

In syntax-highlighted source, place the cursor on a name or select it to highlight matching identifiers in view. This can include names in another scope. Choose **Find uses** to search for the exact text across project files. This wider search can include comments and unrelated names. The first result from another file on the first page is highlighted when available. Press Enter to see it alongside your original selection. Press Escape once for the result list and again for the original file.

To compare a function with its tests, open the source in read-only mode and choose **Split**. Pick a second file. Search, scroll or select text independently in either pane. **Swap** exchanges the two read-only files. **Change** replaces the current file. The snapshot stays fixed until you close it or leave Files. Reload a file to see changes on disk. On narrow tiles, the panes stack and Ctrl+B opens the sidebar as a drawer.

Select text in both files and choose **Add both**. The expanded draft shows two code blocks with their paths and line numbers. One undo removes both excerpts. Fenced code uses a fixed-width font while you edit, and the original Markdown stays visible. Home and End in the source reader and file editor follow the full source line across soft wraps.

To ask another agent about specific lines, select them in the reader or a completed check. Choose **New thread**, name the thread and pick agents. **Create with draft** keeps your original prompt intact. Review the selected text and add your instructions before sending.

In **Files → Changes**, choose **Review together** to compare related changes in one read-only document. Each file header shows its additions and deletions when available. The review includes up to three lines of context on either side. For supported source files, a heading such as `L3  def quiet` identifies a nearby declaration above the change. The line number comes from the new version. The hint can point to an earlier function, so check the surrounding lines. A file filter limits the review to matching paths. Select lines across files and choose **Add to draft** to include the filenames and signed changes. Use **Full diff** on a file to inspect all of its changes or preview an undo. **Thread** returns directly to the original draft. The back arrow returns to the file list.

After running a local check, choose **Review rerun** to see the command and folder again. If space allows, the review shows up to two previous results from this thread. After switching threads, you can still see recent outcomes for the same project command. The output stays private to the original thread. Check the arguments, then click **Run check**. For a repeat run you can press Ctrl+R in the review to focus **Run check**, then press Space to approve. **Recent checks** shows up to six completed runs from this thread, even if you edited the command. Select a run number to find it in the log. Press Escape to return to your original output. See [local checks](native/check/README.md) for quoting and retention.

| Shortcut on Linux | Action |
| --- | --- |
| Ctrl+1, Ctrl+2 in a project | Open the Claude or Codex thread, starting a blank one if needed |
| Ctrl+Shift+1, Ctrl+Shift+2 in New thread | Start a separate draft for Claude or Codex using the displayed account |
| Ctrl+1, Ctrl+2, Ctrl+3 in Browser | Take a [local snapshot](native/browser/README.md#quick-preview-with-blood-browser) at desktop, tablet or phone size. Ctrl+R refreshes it |
| Ctrl+L, Ctrl+E, Ctrl+P | Focus the prompt, toggle the expanded editor, preview the message |
| Ctrl+[ in chat | Return to the previous local thread |
| Ctrl+Shift+R in chat | Prepare a parallel thread with read-only agents |
| Ctrl+F | Find in the current thread, expanded draft or code reader |
| Ctrl+H in an expanded draft | Replace the current match or selected phrase. Use Command+Option+F on macOS |
| Ctrl+/ | Open the context menu in a local prompt |
| Ctrl+Shift+K | Search messages across all local threads |
| Ctrl+J, Ctrl+Shift+F | Browse files or search the project |
| Shift+F12 in a saved file | Search the project for the selection and keep the file visible |
| Ctrl+G | Go to a line, column or range in the reader, or advance an open search |
| Ctrl+L, Ctrl+Enter in the reader | Select a line, then add the selection to the draft |
| Ctrl+Shift+N | Start a private thread from a shared prompt, selected source or selected check output |
| Ctrl+Shift+D after cutting prompt text | Put the cut text in a new private draft |
| Ctrl+Shift+P in a project file | Pick a second file or close the snapshot |
| Ctrl+Shift+I with two selections | Add both cited excerpts to the draft |
| Ctrl+Shift+L | Switch between a thread’s draft and its last project file, or return to that file from a completed check |
| Ctrl+Shift+D in Changes | Review the matching files together |
| Ctrl+Shift+J | Switch from project files to Checks, or from a completed check to Changes |
| Ctrl+Shift+H in Checks | Show or hide recent checks for this thread |
| Ctrl+Shift+O in a project file | Switch to the previous file in the current local thread |
| Ctrl+Shift+R in an edited file | Save and open the previous check for review. Running needs fresh approval |
| Ctrl+R in a saved file, completed check or empty check in the same project | Review the last command and give fresh approval before running |
| Ctrl+Shift+W | Toggle line wrapping in the reader or file editor |
| Ctrl+Shift+U | Preview undoing a single unstaged change in a diff |
| Ctrl+S | Save a file after choosing **Edit** |
| Ctrl+K, Ctrl+B | Find a thread, project or action, or toggle the sidebar |
| Ctrl+N, Ctrl+O | Create a thread or open a project |

In a reader, try `24`, `24:5` or `24-31` in **Go to line**. In a wide reader, typing a valid position shows a short preview of the destination beside the input. Wrapped rows keep their original line numbers. Press Enter to jump or Escape to return without moving. In a diff, use a new-file line number from the current page. To find a past conversation, choose **Search → Search messages in all threads**. The host can search posted messages in all open projects or narrow the search to the original project. Use **Earlier** and **Later** for context, **Results** to return, and **Latest** to catch up.

Owner drafts are stored locally by thread. They can include code and account names. After a normal restart, Build Point returns to the last explicitly selected local thread if it is still active. It matches project and thread IDs even if two titles are identical. Only sent messages enter the shared thread. Guest drafts stay in memory. Prompts accept up to 65,536 UTF-8 bytes.

File browsing and edits belong to the owner. Changes to another copy of a file can block a save. Copy any unsaved edits before reloading. The [file review guide](native/project/README.md) explains which paths, Git layouts and file types are supported. Check all excerpts for sensitive data before sending them.

An incomplete scan can omit changes even if the list is empty. Use **Scan again** to repeat the review with the same filter. A file can remain unavailable if it exceeds a limit. **Before edits** and **Before save** mark earlier check results. To test the saved version, review the command and choose **Run**. A command can pass without covering every line.

## Connect another computer

Install on both machines. Set up trusted SSH aliases, verify their host keys and test the existing connections first. Open `~/.local/share/build-point-native/peers` in a text editor on each machine. Keep this file private. Put the local alias on line one, followed by one trusted SSH alias per line. For example, on the host use

```text
studio
laptop
```

On the laptop use

```text
laptop
studio
```

Restart Build Point on both machines and create a fresh invitation. Without a peers file, invites are local. SSH uses the guest service in `~/.local/bin/build-point-core` on the host. A shared thread contains its message history and future replies. The project directory stays on the host. The app does not synchronize two Git working trees.

In **Join shared thread**, choose **Check access** to test SSH before joining. With multiple trusted computers, paste a link first to select its host. You can also run `~/.local/bin/build-point-native --check-peer ALIAS` with a trusted alias. Both checks start the guest service without sending the invitation and compare the two app versions. They read no thread content. A phone tunnel has a separate [forwarding requirement](native/mobile/README.md).

A trusted launcher can pipe one remote invitation to `~/.local/bin/build-point-native --join-stdin` and close the pipe. This opens a guest window without restoring the last local thread. It accepts only an alias already in the peers file, with no spaces or extra lines. Paste local invites in **Join shared thread**. Keep the link out of command arguments, shell history, and environment variables.

**Trust boundary.** Treat links as secrets. A thread grant controls what the guest interface can do. Anyone with an ordinary SSH shell on the owner's account already has wider operating system access. Use this setup with trusted computers. For narrower access, see the [phone setup](native/mobile/README.md) and use a restricted SSH forward. Keep the loopback server private.

## What is included

| Feature | How it works |
| --- | --- |
| [Agents and tasks](native/worker/README.md) | Detached workers, persistent queues, cancellation, retry and provider session resumption. Interrupted jobs require explicit review. |
| [Accounts](native/profiles/README.md) | Separate Claude and Codex sign-ins per agent. The app saves references to existing provider folders. |
| Threads | Viewers can read and see the number of active tasks. Contributors can also post and run permitted offline scans. The owner reviews a guest's exact message before dispatching it to an external provider. |
| Fleet | Inspect local tasks and check a configured SSH peer. Active counts include work beyond the 80 visible rows. Running and queued tasks take priority over finished work. |
| [Mobile](native/mobile/README.md) | Pair an owner phone with a one-use code to approve work, watch tasks and cancel jobs. Type below an answer, check the original reply beside your question and paired login, then send just the question read-only. Give guests separate invitations. |
| [Project checks](native/check/README.md) | In a trusted writable project, preview a command, inspect its arguments and run it as the local owner. Commands can modify files and use the network. Guests and agents have no access to this control. |
| [Event bots](native/autopilot/README.md) | Watch Git and task changes, post context, optionally queue offline scans. |
| [Skills and plugins](native/extensions/README.md) | Preview skill text and manually run trusted local executables. |
| [Quick preview](native/browser/README.md#quick-preview-with-blood-browser) | See a local HTML page inside the app with optional Blood Browser. Review the rendered text before adding it to a draft. |
| [Browser](native/browser/README.md) | Review up to five links in one private WebKit window. An agent or teammate can suggest a [phrase to check](native/browser/README.md#check-a-page-with-an-agent). Open pages individually, keep search results or excerpts and review the draft before sending. |
| [Page sizes](native/browser/README.md#preview-a-page-size) | Preview phone and tablet layouts and rotate the viewport. These controls resize web pages. Running native mobile apps requires a separate emulator or simulator. |
| Project shortcuts | Open the selected local project in a terminal or file manager from **Tools**. [Archive or restore threads](native/engine/README.md) without deleting work. |
| Computer and voice | Owner-initiated screen, typing and voice actions depend on platform tools and permissions. See the [installation guide](native/INSTALL.md). |

The offline agents are bounded scanners. For model-based work, install your provider's CLI separately. Claude access is read-only. Codex can write to an explicitly enabled workspace. Review provider output before sharing it. Message bodies may include source code, personal data or sensitive details. Only run plugins and provider tools you trust.

## Contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the native test suite and contribution guidelines. Build Point is available under the [MIT license](LICENSE). Third-party software retains its own licenses.
