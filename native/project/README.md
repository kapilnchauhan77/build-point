# Local project review

If a local save briefly locks the workspace registry, Build Point retries
the initial folder lookup once. If it stays busy, try the action again
when the save finishes. Your file positions are still available in the
same thread. Each open checks the project and reads the file again.
Build Point never repeats a write automatically. If the registered folder
was replaced or moved, reopen the original project.

## Reading tables

Open a local CSV or TSV file in the desktop reader and choose **Grid**. Lettered
column headings stay visible. The first record is data. Click a cell to select
the original field, including its quotation marks. Shift extends the selection.
Arrow keys move by field and record. Click a line number to select a physical
source line. Quoted fields may span several lines.

**Source** returns to the raw file. Find searches the original text in both
views. Grid is available only for a single, read-only buffer. Editing switches
to Source. A malformed file, inconsistent column counts or an oversized table
stays in Source with an explanation. Grid accepts rectangular input up to
512 KiB, 2–64 columns, 8,193 indexed lines including a final empty line,
32,768 field fragments, 8 KiB per field and 2 KiB per physical fragment.

## Project helper

Build the sibling executable with `blood build viewer.main -o /path/to/build-point-project` in
this directory. The pinned Blood packages provide pure Git format decoders,
ignore matching and line comparison. There is no Git executable dependency.

The owner desktop starts one process, writes one JSON request followed by LF
and closes stdin. Read one JSON response on stdout. The executable takes no
arguments. The full contract is in `../wire/src/project.blood`. No operation is
added to the core, guest, agent or remote dispatch tables.

| Operation | Required inputs | Result |
| --- | --- | --- |
| status | project | Current branch, changes and net line totals against HEAD |
| review | project | Read-only excerpts grouped by changed file in the selected mode |
| tree | project | Sorted visible project-relative file paths |
| search | project, query | Matching working files with context and exact byte ranges |
| read | project, path | Selected text with 1-based source lines |
| diff | project, path | Unified hunks and numbered lines for one change |
| open | project, path | Complete bounded text and an optional version for editing |
| save | project, path, version, text | Conditional replacement of an existing file and a fresh version |

Use `review` for a grouped, read-only overview. The optional `query`
filters paths. Choose `combined`, `staged` or `unstaged` in `mode`.
Here `start` and `next` count changed files from one. The default is 12
files per page with at most 64. Follow `next` even on a short page.
Each request reads a fresh snapshot. Refresh from the beginning if the
working tree changes while paging.

Every group starts with a `file` row whose text is the exact path from the
corresponding file record. An excerpt contains at most 120 diff rows.
A note explains shortened or omitted changes. Totals for added and removed
lines cover the files on this page. Use `diff` on one path for the full
comparison. Grouped results never carry save or undo authorization.

The project ID is resolved against the existing private owner registry in
read-only mode. An arbitrary root, executable or token is never accepted.
Use the destination path for renames. Diff mode defaults to combined (HEAD
against the working copy). Staged compares HEAD against the index. Unstaged
compares the index against the working copy. Modes use lowercase on the wire.
Only unambiguous identical blobs are paired as renames. A later edit of a
staged rename still compares against its old path. Other moves may appear as
separate additions and deletions. Raw file bytes are compared without filters,
text conversion or line-ending normalization. Binary changes have no line
counts. An edit reversed in the working copy may have zero combined changes
and separate nonempty staged and unstaged patches.

Use a literal case-insensitive query on tree or status. Start and next are
1-based positions in the filtered result. Start zero selects the first item,
next zero ends the result. The default page is 200 items and the maximum is
500. A patch page counts hunk headers and notes. A zero source number means
that side has no line. The UI supplies the leading plus or minus from kind.
If git is false, show the note and keep file browsing available. A partial
result or skipped count means some data was unavailable within the limits.
Excluded private paths never contribute to the displayed totals.

## Undo one change

Open a modified file from **Changes**, place the caret in the group of lines
you want to revert and choose **Preview undo**. If the file has staged edits,
choose **Unstaged** first. You can undo or redo the suggestion in the editor.
**Save** is the only step that writes the working file. The index stays intact.

The owner can preview one complete, unclipped hunk from a writable project.
Send its 1-based header from `hunks` with the `comparison` value, original
mode, page, project and path in a second diff request. The viewer checks
both sides again and returns the current text, its edit version and a
replacement for the half-open UTF-8 byte range `[start, end)`. Apply that
single replacement to the provided text. Discard a stale comparison or
selection. A later save uses the ordinary version and permission checks.
The comparison value alone cannot authorize an edit.

## Find in files

Send an explicit user-entered literal in `query`. It must contain nonblank
text on one line and fit in 256 UTF-8 bytes. `case_sensitive` defaults to
false. An optional `path_filter` is a case-insensitive literal substring of
the relative path, also limited to 256 bytes. There is no pattern syntax.
Case-insensitive matching uses Unicode case folding without normalization.
A complete character may match multiple letters, as in Straße and STRASSE.
A single s does not match half of ß. Matches do not overlap.

Entries in `matches` follow path order and then source order. Line and
UTF-8 byte column start at one. The half-open range `[start, end)` uses
absolute zero-based bytes of the original file, including CRLF. Each
`text` snippet starts at absolute byte `offset`. Highlight
`text[start - offset .. end - offset]` in the snippet. Pass the hit's
`path` and `snapshot` to `open` and jump only on success. A changed file
requires a new search. Never apply those offsets to a modified buffer.
A snapshot cannot be used as a save version.

Search visits the visible working tree and reapplies the same path and
whole-file checks as open. It skips binary and excluded files. Budgets
include 512 KiB per file, 32 MiB of scanned file content, 50,000 matches
and a 2.5 second elapsed-time check between files. If `partial` is true,
show the note. The available prefix can still be paged with `next`.
A narrower path filter can reduce the bytes to scan. Each page performs
a fresh scan. File changes or time limits may alter the results.

## Owner editing

Only offer Save after a successful open with writable true and a nonempty
version. Opening returns the full UTF-8 text without converting LF, CRLF,
mixed line endings or a missing final newline. Edit that buffer and preserve
its line endings. Never reconstruct it from a clipped or paginated preview.
Open and save reject page offsets, limits, queries and comparison modes.
The save request needs explicit text, including an intentional empty string.
Allow up to 3,211,264 bytes for JSON input with escapes. Keep the user's
unsaved text on any error. Reopen after a conflict and compare before retrying.

A save requires an existing regular file in an owner-registered writable
project. The version covers the project, path, parent and file identities,
mode, group, timestamps and exact contents. Each save repeats authorization
and path checks. It refuses non-owner files, unexpected links, unsupported
metadata, ACLs, extended attributes, special permission bits and unsafe
parent permissions. Inspection is available even when editing is disabled.
The binary does not stage changes in Git or run any tooling.

An explicit save locks the original and the replacement, writes the complete
new bytes in a private same-filesystem directory, preserves permissions and
syncs before atomic exchange. Both actual entries are checked after exchange
before deleting the displaced file. A mismatch restores the displaced entry
only while the checked names are intact. A further concurrent change prevents
rollback. If a recovery warning appears, preserve the private
.build-point-save-*/content entry next to the file and inspect both versions
before any retry. A crash can also leave a private staging directory. The
application never sweeps unrelated staging directories.

Locks are advisory. A separate process ignoring locks can still race the
filesystem between checks. The exchange operation itself has no conditional
inode argument. The implementation detects stale versions and revalidates
both sides, and cannot serialize arbitrary hostile writes from the same
operating-system user. The editor is for a local owner, never a guest or agent.

## Boundaries and limits

- Reopen the canonical registered root one component at a time, match its
  device and inode, and use descriptor-relative no-follow access below it.
  Reject links, special files, other devices and nested repositories. On
  Linux require statx mount-root detection below the root, including for
  same-device bind mounts. Recheck opened file identity and rooted ancestry.
- Hide dot paths, credential stores and common key/database names. Evaluate
  only bounded local .gitignore bytes. Screen all selected bytes for control
  characters and common credential patterns before returning any line.
  In recognized source files, simple token and cookie declarations or
  symbolic references can pass. Literal values and stronger credential
  markers are still excluded. This screen can exclude ordinary text. It cannot recognize
  every possible confidential value. Keep results local to the owner.
- Read only the fixed Git metadata needed to decode HEAD, refs, index, trees
  and blobs. Never evaluate repository settings, hooks, attributes, helpers,
  text converters, filters, alternates or remote configuration. A linked
  worktree may use a standard worktrees/<id> path inside a hidden metadata
  directory within the same registered root. External locations, conflicts,
  unsupported layouts and malformed snapshots fall back to file browsing.
- Previews accept up to 512 KiB of UTF-8 text. Each rendered line is capped
  at 2 KiB, each diff side at 32,768 lines. A walk visits up to 40,000
  entries and 16,384 visible files, to depth 32. Bounds on elapsed time,
  packed data (32 MiB), individual objects (1 MiB), worktree hashing
  (32 MiB) and counted changes (512) keep a request finite. Snapshots are
  point-in-time observations. Refresh to reflect later changes.
- Saving requires atomic exchange on a supported local filesystem. Current
  gates allow Linux ext-family, XFS, Btrfs and tmpfs and Apple silicon APFS.
  Save also requires support for locks, metadata verification and directory
  synchronization. Unsupported cases remain read-only or refuse the save.

Run `blood test -k viewer.` here. For end-to-end coverage, pass the two local binaries to
`python3 -IB test/integration.py /path/to/build-point-core /path/to/build-point-project`.
The fixture uses a fresh temporary home and constructs synthetic Git-format
buffers directly. It needs no network, Git command, existing profile or checkout.
