# Browser references

Open a thread, choose **Browser**, enter a web address and choose **Use with thread**. Review the address and click **Open**. The browser uses a temporary WebKit session.

When an agent or teammate suggests a web page, the host can choose **View links** or **Read full message**, then **Review link**. This fills in the editable address. Check the full destination, including any private parameters, before choosing **Use with thread**. Simply receiving a link or reviewing its address makes no network request to the site.

The review list recognizes up to five distinct, literal HTTP or HTTPS links, including common Markdown links. It skips addresses with embedded credentials. For other addresses, open **Browser** yourself. Context from the page appears as quoted, untrusted text in the outgoing draft.

1. Highlight a passage and copy it with Ctrl+C on Linux or Command+C on macOS.
2. Click **Paste selection**. This pastes the clipboard into the editable field. Check the text before adding it. You can also type or paste directly into that field.
3. Choose **Add text to draft** for the passage and its source, or **Add link to draft** for just the page address and title.
4. Review the draft, the thread audience and the selected agents before choosing **Send**.

For several sources, choose **Keep page** before navigating away. Review the saved list, remove any unwanted items, then choose **Add to draft**. Closing the browser cancels the handoff. Nothing is posted automatically.

The browser accepts up to five references, 4,096 bytes of text per reference and 8 KiB for the encoded result. Returned links omit query strings and fragments. Some sensitive-looking paths and titles are omitted too. Pasted text can include private information, so remove anything you do not want in the thread.

**Open browser** starts a separate browsing session without the draft controls.

## Review several links

On a message with multiple links, choose **View links** or **Read full message**, then **Review 3 links** (the count matches the message). Inspect the first address and press Enter or choose **Use with thread**. For an individual link from a message, Enter also keeps the browser connected to the thread. The browser waits for you to confirm each page.

For a list of two to five sources, **Previous source** and **Next source** put the selected address in the address bar. Check or edit it, then choose **Open** or press Enter to load that page. You can skip a link without opening it. On Linux, Ctrl+Page Up and Ctrl+Page Down switch sources. On macOS, use Command+Option+Left and Command+Option+Right.

Choose **Keep page** to save the current reference before switching. If a passage is still in the text field, keep it or clear the field first. The pages you open share this window’s temporary session. **Add to draft** returns only your kept references, in the order you kept them.

The desktop passes the source list to `build-point-browser --agent --links-stdin` over standard input. The input is a single JSON array of two to five absolute HTTP or HTTPS URL strings, with an optional final newline. The limit is 64 KiB overall and 4,096 bytes per URL. Invalid entries reject the entire list before a window opens.

## Find on this page

After a page loads, choose **Find** or press Ctrl+F on Linux or Command+F on macOS. Type a phrase and press Enter. **Next** and **Previous** move between matches and wrap at the ends of the page. Matching ignores capitalization.

Find searches the loaded page locally. It never adds the search term to a link or draft. **Done**, Escape and navigation clear the query. Any references you already kept stay in the list.
