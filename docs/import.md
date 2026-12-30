# Bring your Orca work into Build Point

Build Point can take a one-time copy of Orca data saved on this computer. You can keep using both apps. There is no sync service and the importer makes no changes to Orca.

## Import once

1. Quit Orca. In Build Point, open **Settings → General → Profile → Import from Orca**. The same command is in **File** on Linux and the **Build Point** menu on macOS.
2. Choose **Preview import**. Build Point looks beside its own data directory for `orca`. For a different installation, use **Choose folder** and select the trusted data directory containing `orca-profile-index.json` or a legacy `orca-data.json`. Do not select a project directory.
3. Review the profile names, counts, provider choices, account reminders and any warnings. Expand **Review project folders**. Only import data you trust. Uncheck any profile you want to leave behind. Cancel while scanning or reviewing to discard the preview. Closing the folder picker keeps the previous preview.
4. Click **Import profile**. Each selected Orca profile becomes a new local Build Point profile. The current Build Point profile stays active. Save open work before choosing **Switch & restart**.
5. Open **Settings → AI Provider Accounts** to reconnect any providers that need a sign-in. Use **Build Point Profiles…** in the same desktop menu to return to the original profile.

**Project files are shared on disk.** The import registers existing checkout paths. It does not clone, move or reset the repositories. Changes you save to those files are visible in either app. To keep independent edits, use separate Git worktrees.

## Pick up a conversation

Select a workspace in a local project. Open **Imported chats** in the sidebar, then search for a title, a provider, a project or text from a message. Search includes locally saved chats that were closed or hidden in Orca. Group discussions appear alongside individual threads. If an individual chat has only a provider name for a title, the archive can show a short first-prompt preview in its place. These previews can include private text. They stay in the archive and leave the saved titles unchanged. Press Enter to open the first result. A message match opens at the matching passage, with earlier and later messages available in either direction. Use Ctrl+F or ⌘F to return to search. You can copy text and code, or save attachments under a new filename.

Choose **Continue in new chat**, edit the suggested excerpt, and click **Open draft**. Review the target agent, account, project and content before sending. Build Point uses a fresh local chat. It can use another enabled native provider if the original one is unavailable. The draft uses up to 16 recent prompts and public replies, with at most 14,000 characters of quoted text. Searching an older answer does not change this excerpt. Unsaved excerpt edits stay available in this window while you browse other imported chats. Add any earlier messages or attachments you need. The draft tab has an **Imported** label with a shortened title when available. Use **Find open chat** to locate it by title or provider. Share the new thread separately if you want collaborators to join it.

## What transfers

| Data | Result |
| --- | --- |
| Local projects and folders | Rebuilt with fresh identifiers and existing local paths. A unique local repository match can preserve project members, short codes and workspace links. Supported workspace labels, pins and project groups carry over. Ambiguous memberships and unsupported host setups are skipped. Missing and remote locations appear in the preview where identified. Build Point checks whether folders inherit a remote host from their group or repository before matching local paths. Reconnect remote hosts separately. |
| Native chats | Local saved prompts, public replies, code and available tool output are preserved as a searchable read-only archive. Messages delivered by agents carry an Agent label. An interrupted turn or unfinished tool preview can trigger a partial-history warning. Imported text can contain confidential data. |
| Terminal chat previews | For an unambiguous local workspace, Orca’s saved terminal session can supply the last prompt and reply. These appear as partial previews. Full provider transcripts stay with the provider. |
| Multi-agent groups | Local group discussions, their additional threads and saved replies are archived when membership can be attributed to the profile. Bots remain inactive. |
| Provider settings | Supported agent choices, disabled agents, models, reasoning effort for individual models, display labels and account reminders. The preview lists imported preferences separately from account reminders. Managed accounts, credentials, API keys, active logins and their filesystem roots stay behind. An independently signed-in system CLI may already be available. |
| App preferences | Supported appearance, editor, chat and sidebar settings and safe shortcuts. **Resume running agents on restart** stays off if Orca had it disabled or the profile had no saved choice. It only applies to work started in Build Point. |
| Cloud-linked profiles | Only data stored locally. Build Point does not download cloud history, transfer an organization membership or reuse a sign-in. |
| Other data | Sidebar-only titles and snoozes, unsent drafts, active processes, pending work, tool permissions, shell commands, browser sessions, plugins, hook configuration, trust grants and room invitations are outside the import. |

When a project spans several computers, Build Point can keep its local members and short code if it can verify one local checkout and identify the other registrations as remote. No remote registration is created. If a saved active model is unavailable, supported effort settings for other models can still carry over. Choose the model to use its saved setting.

Build Point respects saved opt-outs for sharing Codex history across accounts, Claude usage checks, shell environment inheritance, idle compaction, agent browser access, status hooks, remote JSON schemas, Android clipboard sync and Antigravity server updates. It also keeps plugins and automatic continuation after a usage limit off when Orca recorded those choices after its default changed. These controls come from the saved local profile. Importing cannot grant new permissions or install a hook or plugin. If you imported before 0.7.7, review these settings before starting agents in an existing copy.

Build Point keeps recognized retired workspace names for matched local Git repositories. This helps prevent a new workspace from reusing a directory name that an earlier agent session still remembers.

Only claimed, available uploads are copied. A missing upload marks the conversation **Partial history**. The summary counts each missing file separately. A conversation that cannot be attributed to one profile may be omitted. Teammates’ private bot chats are excluded. The importer never follows paths to outside provider transcripts. Keep the original installation for anything it stored separately.

Each import reflects what the importer could read at the time. Updating Build Point leaves existing copies unchanged. In a copy created before 0.7.7, a message from another agent may be labeled **You** and an interrupted turn may lack a warning. Review the source in Orca before using older text as instructions.

## Upgrading from 0.7.3

Earlier imports could include another person’s private bot conversation when Orca saved sharing permissions separately. Build Point 0.7.4 locks older archives, including their attachments. It keeps the original files on disk and leaves the rest of that Build Point profile usable. Do not share the old archive folder. Choose **Imported chats → Import from Orca** and preview the original Orca profile again. The new copy has its own name and uses the updated privacy checks. Later previews recognize that copy and skip duplicates.

From 0.7.5, opening a locked archive also checks for an existing filtered copy on this computer. If a single matching profile exists, save your work and use **Switch & restart** to reach its chats. If you see several copies or none, use the profile menu or preview the original source. The old archive stays locked.

## If the preview changes

If Orca kept both an older JSON file and a SQLite profile, Build Point checks Orca’s migration record. If the two files disagree, open Orca to resolve the conflict, quit it, and preview again. Keep both originals until you have verified the profile.

If you used an older Orca version after an upgrade, Orca may still need to reconcile two chat histories. Build Point pauses the import if it detects inconsistent revisions or unfinished recovery. Open your current Orca version, let it finish recovering chats, verify the latest replies, then quit Orca and preview again. Keep both database files.

The preview uses private snapshots. Build Point checks that the source has stayed unchanged before it publishes the selected profiles. If the preview expires or the source changes, quit Orca and preview again. The same source folder and profile are recognized on later attempts to prevent duplicate imports. A duplicate shows the registered name and **Already imported**. Open that profile to view its original import report. A preview may take longer for large histories.

For developers, `node desktop/orca-import/verify.mjs /path/to/staged/source` runs against a production stage with the pinned desktop dependencies installed. It only creates synthetic data. The checks cover SQLite write-ahead logs, profile separation, provider and account filtering, role attribution, partial terminal previews, deep history searches, Unicode matching, private attachment saves, drafts, duplicate detection and failed publication.
