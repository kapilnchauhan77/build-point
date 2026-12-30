# Browser references

Open a thread, choose **Browser**, enter a web address and choose **Use with thread**. Review the address and click **Open**. The browser uses a temporary WebKit session.

When an agent or teammate suggests a web page, the host can choose **View links** or **Read full message**, then **Review link**. This fills in the editable address. Check the full destination, including any private parameters, before choosing **Use with thread**. Simply receiving a link or reviewing its address makes no network request to the site.

The review list recognizes up to five distinct, literal HTTP or HTTPS links, including common Markdown links. It skips addresses with embedded credentials. For other addresses, open **Browser** yourself. Context from the page appears as quoted, untrusted text in the outgoing draft.

1. Highlight a passage and copy it with Ctrl+C on Linux or Command+C on macOS.
2. Click **Paste selection**. This pastes the clipboard into the editable field. Check the text before adding it. You can also type or paste directly into that field.
3. Choose **Add text to draft** for the passage and its source. For just the reference, choose **Add link to draft** or **Add page to draft**.
4. Review the draft, the thread audience and the selected agents before choosing **Send**.

For several sources, choose **Keep page** before navigating away. Review the saved list, remove any unwanted items, then choose **Add to draft**. Closing the browser cancels the handoff. Nothing is posted automatically.

The browser accepts up to five references, 4,096 bytes of text per reference and 8 KiB for the encoded result. Returned links omit query strings and fragments. Some sensitive-looking paths and titles are omitted too. Pasted text can include private information, so remove anything you do not want in the thread.

**Open browser** starts a separate private WebKit window without the draft controls.
When launched from an active local thread, the desktop returns to that thread and keeps
the unsent prompt. You can tile the windows side by side. When you finish browsing,
choose **Close browser** or press Ctrl+W on Linux or Command+W on macOS. This ends
the private session and leaves your draft unchanged.
Choose **Use with thread** separately to review references before adding them to the draft.

## Cite a local page

When the browser recognizes a local or intranet name or a numeric IP address, the reference says **Local page (address hidden)**. It omits the host and port. A private service using a public-looking domain can still appear as a public link, so check the displayed reference.

To identify a specific page, inspect the read-only path beside **Include path**. Select or scroll through it to check the entire value. Check the box to include just that path, such as **Local page · /access.html**. The reference preview changes immediately. The path is plain text. It does not open a page on someone else’s device.

**Include path** stays disabled when there is no eligible path or it looks sensitive. Editing the address, opening another page, reloading or switching sources clears the choice. **Keep page** and **Keep result** preserve the choice for that reference. Review any pasted text and the path itself for private details before adding them.

## Review several links

On a message with multiple links, choose **View links** or **Read full message**, then **Review 3 links** (the count matches the message). Inspect the first address and press Enter or choose **Use with thread**. For an individual link from a message, Enter also keeps the browser connected to the thread. The browser waits for you to confirm each page.

For a list of two to five sources, **Previous source** and **Next source** put the selected address in the address bar. Check or edit it, then choose **Open** or press Enter to load that page. You can skip a link without opening it. On Linux, Ctrl+Page Up and Ctrl+Page Down switch sources. On macOS, use Command+Option+Left and Command+Option+Right.

Choose **Keep page** to save the current reference before switching. If a passage is still in the text field, keep it or clear the field first. The pages you open share this window’s temporary session. **Add to draft** returns only your kept references, in the order you kept them.

The desktop passes the source list to `build-point-browser --agent --links-stdin` over standard input. The input is a single JSON array of two to five absolute HTTP or HTTPS URL strings, with an optional final newline. The limit is 64 KiB overall and 4,096 bytes per URL. Invalid entries reject the entire list before a window opens.

## Check a page with an agent

Ask the agent to include the site and the text it expects to see on separate lines. Anyone in the thread can suggest a check. For example, a contributor testing a local change could send the following message.

```text
Please check my new status page.
http://127.0.0.1:3000/status
Find on page: Build succeeded
```

1. On the host, use **View links** or **Read full message**, then **Review link**. For several pages, choose **Review 3 links** or the count shown. A local address points to the host computer.
2. Check the destination and **Find on page** phrase. Edit either or clear the phrase to skip the check. You can also enter a phrase directly from **Browser**.
3. Choose **Use with thread**. Select **Open** for each address you approve. WebKit searches that page and displays the result. Choose **Keep result** to keep a finding with its page reference.
4. Choose **Add to draft**. Check the findings, the audience and the selected agents. Send when ready. Closing the browser cancels the handoff.

The check uses the same case-insensitive text search as native Find. It reads no clipboard and runs no page script on behalf of the agent. The site can still run its own scripts. No match means WebKit did not find the phrase at that moment. A delayed component, unrendered text or a redirect can affect the result. Review the page before acting on it. The search phrase itself appears in kept findings, so keep secrets out of it.

The desktop recognizes a single `Find on page:` line. The private `build-point-browser --agent --check-stdin` input is one JSON object with `pages` (one to five HTTP or HTTPS links) and `term` (one trimmed line of at most 256 UTF-8 bytes). The phrase stays out of the process arguments. Page checks require the review window and an explicit Open.

## Find on this page

After a page loads, choose **Find** or press Ctrl+F on Linux or Command+F on macOS. Type a phrase and press Enter. **Next** and **Previous** move between matches and wrap at the ends of the page. Matching ignores capitalization.

Ordinary Find searches the loaded page locally. Only an explicitly kept page check includes its phrase in the draft. **Done**, Escape and navigation clear the query. Any references you already kept stay in the list.

## Quick preview with Blood Browser

Open **Browser** as the local owner. Enter a page such as `http://localhost:5173/report`. Under **Quick preview**, choose **Desktop**, **Tablet** or **Phone**. This requires the [optional engine](../INSTALL.md#blood-browser). Typing or pasting an address makes no request. Pressing Enter keeps the usual live browser behavior.

| Snapshot | Size in pixels | Linux | macOS |
| --- | --- | --- | --- |
| Desktop | 960 × 600 | Ctrl+1 | Command+1 |
| Tablet | 768 × 640 | Ctrl+2 | Command+2 |
| Phone | 390 × 700 | Ctrl+3 | Command+3 |
| Refresh the current size | Same size | Ctrl+R | Command+R |

If a snapshot fails, **Try again** repeats the request at the selected size. You can also use the refresh shortcut. The preview stays offline after fetching the page. **Open live** opens the interactive browser separately.

Each size selection or refresh requests one fresh page. **Page text** shows the first 4,096 bytes of rendered text, ending at a character boundary. **Find on page** checks only this excerpt. In a thread, **Add text to draft** quotes the reviewed text and opens the message preview. The address and image stay out of the reference. Inspect the text itself for private details, including any links the page displays. Escape returns to the address.

Quick preview accepts HTTP on `localhost` or `127.0.0.1` at ports 1024–65535. Both use IPv4 loopback. Use simple paths without credentials, hidden files, encoded characters, query strings or fragments. The server must return HTTP 200 and UTF-8 `text/html` up to 512 KiB. Redirects and compressed bodies are rejected.

The separate `build-point-snapshot` helper fetches the document without browser cookies or proxy settings. It verifies the installed [Blood Browser](https://github.com/context-dot-dev/blood-browser) binary on every request, then renders the document offline. Inline scripts and styles can run. Linked resources, API calls, cookies, active controls and scrolling need **Open live**. Use that option for pages that depend on a development bundle. The phone and tablet sizes preview a layout. They do not emulate an operating system.

Linux passes the page through a pipe into a read-only bubblewrap sandbox. macOS uses a private temporary folder and a sandbox profile that allows the selected page and system resources. A forced kill or power failure can leave a private temporary file on macOS. A missing sandbox, timeout or failed integrity check stops the snapshot. Build Point never retries the address through the live browser automatically.

## Preview a page size

Open a page and use **Preview** to check how it fits at different widths. **Desktop** fills the available window. **Tablet** starts at 768 × 1024 and **Phone** at 390 × 844. **Rotate** swaps the selected width and height. Choosing a different fixed size starts in portrait again.

| Action | Linux | macOS |
| --- | --- | --- |
| Desktop | Ctrl+1 | Command+1 |
| Tablet | Ctrl+2 | Command+2 |
| Phone | Ctrl+3 | Command+3 |
| Rotate | Ctrl+4 | Command+4 |
| Reload | Ctrl+R or F5 | Command+R |

The controls resize the same WebKit page. They preserve the current Find query and kept references. Use the outer scrollbars to see parts of the preview beyond the window, including any Find matches there. Scroll inside the page to read a longer document.

The sizes describe the web page area. WebKit keeps the computer’s browser identity, display scale and input devices. This preview does not simulate a phone or tablet operating system. Resizing itself sends no navigation request and inserts no script. A site can respond to resizing and request its own resources.

A loading indicator appears while the page opens. If a load fails, use **Reload** to retry the same address when offered. To visit an edited address, review it and choose **Open**. In a thread browser, each suggested source still requires approval. Reloading does not repeat an agent’s suggested search.
