# Local thread search contract

Use one line of JSON per request over the existing owner core's stdin or
--serve channel. Both operations require the existing local owner profile.
The guest command, a request carrying a token and the generic library
dispatch used by other services all reject them. Neither operation creates
a profile or migrates, indexes or stores a query. Send only an explicit
owner-entered literal. Keep each query and its replies local and in memory.

## Search posted messages

Send {"op":"search_threads","query":"Straße","project":0,"case_sensitive":false}.
Project zero selects all local projects. A positive project ID limits results
to that project. Archived threads, drafts, titles, grants, task records and
login choices are never searched. Only posted message bodies are searched,
including posted assistant replies and guest messages.

The query accepts a nonblank single line of up to 256 UTF-8 bytes. Leading
and trailing spaces are literal. SQL wildcards and regular expressions have
no special meaning. Case-insensitive search uses the pinned library's simple
Unicode folds plus the Unicode 16 full fold expansions. There is no locale
or Unicode normalization step. STRASSE can match Straße, and s cannot match
a fraction of ß. Composed and decomposed accents may differ. Boundaries are
Unicode scalars, so a match can cover part of a grapheme cluster.

Read matches in descending line ID order. Each posted message appears once
with its first match. A hit carries project, project_title, thread,
thread_title, line, author, kind, at and bounded same-line text. line is
the immutable Line.id. start and end give a zero-based, half-open UTF-8
byte range in the original body. The snippet starts at offset. Highlight
text[start - offset .. end - offset]. Empty matches can be omitted in JSON.

A response returns up to 80 hits. Follow a nonzero before cursor with the
same query, project and case flag. Treat it as an exclusive scan cursor,
which may differ from the last result. A page can be empty with partial
true and before nonzero. Offer to continue or show that earlier history
remains. Only before zero means the scan ended. Start a new scan to see
new posts. Newer IDs cannot shift the older pages.

There is no Bloom filter, persistent search index or full workspace sort.
The descending line-ID scan examines up to 20,000 rows and 16 MiB of
in-scope bodies per request and checks 250 ms of elapsed time between
rows. A sparse project can need several pages. These are cooperative
limits. Opening, database contention, storage latency and serialization
add overhead. Every request uses a fresh read transaction.

## Open a result or an adjacent page

Send {"op":"thread_context","project":1,"thread":2,"line":9} with IDs from
the selected hit. Use exactly one of line for a centered window, before
for an earlier page or after for a later page. Both directional cursors
are exclusive Line.ids in this same open thread. A missing or archived
target must be refreshed. Verify the selected range in the returned
message before highlighting. Never apply it to another thread or draft.

Each chronological page contains up to 128 messages and 320 KiB of bodies.
The centered window splits the budget equally before and after the anchor,
including the anchor on the earlier side. before and after describe the
outer edges of this page, zero when that edge is complete. Preserve the
other edge of an existing cache when prepending or appending. revision is
the live high-water mark for task and activity polling. While after is
nonzero, do not splice a disjoint live tail into the historical window.
Refresh from the newest ordinary read when jumping to live.

Apply existing thread-switch, unsent-input and draft checks before opening
a result. Context supplies the normal owner task and grant snapshot, with
no saved draft or login choices. Keep the ordinary initial owner read for
those. Discard stale replies after the owner changes search or selection.

## Isolated verification

Run blood test from the full native workspace with its usual UI build
wrapper. For the process-level fixture run python3 -IB tests/thread_search.py
/path/to/build-point-core from native/engine. The fixture uses a temporary
synthetic profile, tests read-only behavior and guest refusal, traverses
both history directions and reports per-page timing on 52,224 messages.
