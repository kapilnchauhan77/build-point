// WKWebView has no C widget API. This host forwards addresses and explicit
// owner actions to the same Blood policy as the GTK implementation.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <string.h>

typedef int32_t (*BPAllowed)(const char *);
typedef int32_t (*BPSend)(const char *, const char *, const char *, int32_t);
typedef int32_t (*BPResearch)(void *, const char *, int32_t, const char *, const char *, const char *);

static const char *utf8(NSString *s) {
    const char *p = [s UTF8String];
    // C strings cannot represent an embedded NUL. Reject rather than truncate.
    return p && strlen(p) == [s lengthOfBytesUsingEncoding:NSUTF8StringEncoding] ? p : "";
}

// A toolbar click can leave AppKit's field editor active. Use the visible
// text even if it hasn't been committed to the field's backing value yet.
static NSString *fieldText(NSTextField *field) {
    return field.currentEditor.string ?: field.stringValue;
}

@interface BPBrowser : NSObject <NSWindowDelegate, WKNavigationDelegate, WKUIDelegate>
@property(nonatomic) BPAllowed allowed;
@property(nonatomic) BPSend capture;
@property(nonatomic) BPResearch research;
@property(nonatomic) BOOL agent, opened, sent;
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) WKWebView *web;
@property(nonatomic, strong) NSTextField *address, *notice, *selection;
@property(nonatomic, strong) NSButton *back, *forward, *reload, *sendURL, *sendText;
@property(nonatomic, strong) NSButton *pasteSelection, *keep, *clear, *finish;
@property(nonatomic, strong) NSPopUpButton *remove;
@property(nonatomic, strong) NSScrollView *review;
@property(nonatomic, strong) NSLayoutConstraint *reviewHeight;
@property(nonatomic, copy) NSString *saved;
@property(nonatomic) int32_t count;
@end

@implementation BPBrowser

- (NSButton *)button:(NSString *)title action:(SEL)action {
    return [NSButton buttonWithTitle:title target:self action:action];
}

- (NSTextField *)entry:(NSString *)hint {
    NSTextField *entry = [NSTextField textFieldWithString:@""];
    entry.placeholderString = hint;
    [entry.cell setUsesSingleLineMode:YES];
    [entry setAccessibilityLabel:hint];
    [entry setContentHuggingPriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
    [entry setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
    return entry;
}

- (void)installMenu {
    NSMenu *root = [NSMenu new];
    NSMenu *app = [NSMenu new];
    NSMenu *edit = [[NSMenu alloc] initWithTitle:@"Edit"];
    NSMenu *page = [[NSMenu alloc] initWithTitle:@"Page"];
    for (NSMenu *menu in @[app, edit, page]) {
        NSMenuItem *item = [NSMenuItem new];
        item.title = menu.title;
        item.submenu = menu;
        [root addItem:item];
    }
    [app addItemWithTitle:@"Quit Build Point Browser" action:@selector(performClose:) keyEquivalent:@"q"];
    [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    [page addItemWithTitle:@"Open Location" action:@selector(location:) keyEquivalent:@"l"].target = self;
    [page addItemWithTitle:@"Reload" action:@selector(refresh:) keyEquivalent:@"r"].target = self;
    [page addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    NSApp.mainMenu = root;
}

- (void)present:(NSString *)url {
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    config.preferences.javaScriptCanOpenWindowsAutomatically = NO;
    self.web = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:config];
    self.web.navigationDelegate = self;
    self.web.UIDelegate = self;
    self.web.allowsBackForwardNavigationGestures = YES;
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 1060, 740)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable | NSWindowStyleMaskMiniaturizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.releasedWhenClosed = NO;
    self.window.restorable = NO;
    self.window.delegate = self;
    self.window.contentMinSize = NSMakeSize(640, 420);
    self.window.title = self.agent ? @"Build Point Browser · Agent request" : @"Build Point Browser · Private";
    self.back = [self button:@"Back" action:@selector(previous:)];
    self.forward = [self button:@"Forward" action:@selector(next:)];
    self.reload = [self button:@"Reload" action:@selector(refresh:)];
    self.address = [self entry:@"Enter an http:// or https:// address"];
    self.address.stringValue = url;
    self.address.target = self;
    self.address.action = @selector(open:);
    self.notice = [NSTextField labelWithString:self.agent ?
        @"Review the address and choose Open. You decide what to add to your draft." : @"Private session"];
    self.notice.lineBreakMode = NSLineBreakByTruncatingTail;
    self.notice.textColor = NSColor.secondaryLabelColor;
    [self.notice setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
    NSStackView *header = [NSStackView stackViewWithViews:@[self.back, self.forward, self.reload, self.address,
        [self button:@"Open" action:@selector(open:)]]];
    NSMutableArray<NSView *> *rows = [@[header, self.web] mutableCopy];
    if (self.agent) {
        self.pasteSelection = [self button:@"Paste selection" action:@selector(pasteSelection:)];
        self.pasteSelection.toolTip = @"Copy text on the page, then paste it into the field below for review.";
        [self.notice setContentHuggingPriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
        [rows addObject:[NSStackView stackViewWithViews:@[self.notice, self.pasteSelection]]];
        self.saved = @"";
        self.review = [NSTextView scrollableTextView];
        NSTextView *list = (NSTextView *)self.review.documentView;
        list.editable = NO;
        list.richText = NO;
        list.font = [NSFont systemFontOfSize:NSFont.systemFontSize];
        list.textContainerInset = NSMakeSize(6, 6);
        [list setAccessibilityLabel:@"Kept references"];
        self.reviewHeight = [self.review.heightAnchor constraintEqualToConstant:0];
        self.reviewHeight.active = YES;
        self.review.hidden = YES;
        [rows addObject:self.review];
        self.sendURL = [self button:@"Add link to draft" action:@selector(send:)];
        self.sendURL.toolTip = @"Add only the page address and title, excluding any pasted text.";
        self.selection = [self entry:@"Copy text on the page, then paste or type here"];
        self.sendText = [self button:@"Add text to draft" action:@selector(send:)];
        self.sendText.toolTip = @"Add this text with the page address and title.";
        self.keep = [self button:@"Keep page" action:@selector(keepPage:)];
        self.keep.toolTip = @"Keep this reference and any pasted text, then browse another page.";
        self.remove = [[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:YES];
        self.clear = [self button:@"Clear all" action:@selector(clearPages:)];
        self.finish = [self button:@"Add to draft" action:@selector(finishPages:)];
        self.finish.toolTip = @"Return only the kept references. Nothing is posted.";
        self.remove.hidden = self.clear.hidden = self.finish.hidden = YES;
        [rows addObject:[NSStackView stackViewWithViews:@[self.sendURL, self.selection, self.keep,
            self.sendText, self.remove, self.clear, self.finish]]];
    } else [rows addObject:self.notice];
    NSView *content = self.window.contentView;
    NSLayoutYAxisAnchor *last = content.topAnchor;
    for (NSView *row in rows) {
        row.translatesAutoresizingMaskIntoConstraints = NO;
        [content addSubview:row];
        CGFloat inset = row == self.web ? 0 : 12;
        [NSLayoutConstraint activateConstraints:@[
            [row.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:inset],
            [row.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-inset],
            [row.topAnchor constraintEqualToAnchor:last constant:8]
        ]];
        last = row.bottomAnchor;
    }
    [last constraintEqualToAnchor:content.bottomAnchor constant:-8].active = YES;
    [self.web addObserver:self forKeyPath:@"URL" options:0 context:NULL];
    [self.web addObserver:self forKeyPath:@"title" options:0 context:NULL];
    [self update:NO];
    [self installMenu];
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    if (@available(macOS 14.0, *)) [NSApp activate];
    else [NSApp activateIgnoringOtherApps:YES];
    if (self.agent) [self location:nil];
    else [self open:nil];
}

- (void)update:(BOOL)ready {
    self.back.enabled = self.web.canGoBack;
    self.forward.enabled = self.web.canGoForward;
    self.reload.enabled = self.opened;
    self.sendURL.enabled = ready;
    self.sendText.enabled = ready;
    self.pasteSelection.enabled = ready;
    self.keep.enabled = ready;
}

- (void)showTitle {
    NSString *title = self.web.title ?: @"";
    if (self.agent) {
        self.research((__bridge void *)self, utf8(self.saved), -3, utf8(self.web.URL.absoluteString), utf8(title), "");
    } else self.notice.stringValue = [@"Private   " stringByAppendingString:title];
}

- (void)clearSelectionField {
    self.selection.currentEditor.string = @"";
    self.selection.stringValue = @"";
}

- (void)observeValueForKeyPath:(NSString *)key ofObject:(id)object change:(NSDictionary *)change context:(void *)context {
    if ([key isEqualToString:@"URL"]) {
        [self clearSelectionField];
        NSString *url = self.web.URL.absoluteString;
        if (self.allowed(utf8(url))) self.address.stringValue = url;
        else [self update:NO];
    } else if (!self.web.loading && self.opened) [self showTitle];
}

- (void)location:(id)sender { [self.address selectText:sender]; }
- (void)previous:(id)sender { [self.web goBack]; }
- (void)next:(id)sender { [self.web goForward]; }
- (void)refresh:(id)sender { if (self.opened) [self.web reload]; }

- (void)open:(id)sender {
    NSString *text = fieldText(self.address);
    NSURL *url = self.allowed(utf8(text)) ? [NSURL URLWithString:text] : nil;
    if (!url || !self.allowed(utf8(url.absoluteString))) {
        self.notice.stringValue = @"Enter an HTTP or HTTPS address without credentials.";
        return;
    }
    self.opened = YES;
    [self update:NO];
    [self.web loadRequest:[NSURLRequest requestWithURL:url]];
    [self.window makeFirstResponder:self.web];
}

// Keep paste inside the native, plain-text field. The user reviews and edits
// the result before a separate action can return anything to the draft.
- (void)pasteSelection:(NSButton *)sender {
    if (!self.agent || sender != self.pasteSelection || !sender.enabled || self.sent || self.web.loading) return;
    if (![self.web.URL.absoluteString isEqualToString:fieldText(self.address)]) {
        self.notice.stringValue = @"Open the edited address before pasting.";
        return;
    }
    BOOL editing = self.selection.currentEditor != nil;
    if (!editing && ![self.window makeFirstResponder:self.selection]) return;
    NSText *editor = self.selection.currentEditor;
    if (!editor) return;
    if (!editing) [editor setSelectedRange:NSMakeRange(editor.string.length, 0)];
    [editor paste:sender];
}

- (void)send:(NSButton *)sender {
    if (!self.agent || self.count || !self.sendURL.enabled || self.sent || self.web.loading) return;
    NSString *url = self.web.URL.absoluteString;
    if (![url isEqualToString:fieldText(self.address)]) {
        self.notice.stringValue = @"Open the edited address before adding it to your draft.";
        return;
    }
    BOOL text = sender == self.sendText;
    if (!self.capture(utf8(url), utf8(self.web.title), text ? utf8(fieldText(self.selection)) : "", text)) {
        self.notice.stringValue = @"Paste up to 4096 bytes of selected text, then try again.";
        return;
    }
    self.sent = YES;
    [self.window close];
}

- (void)displaySaved:(NSString *)saved preview:(NSString *)preview count:(int32_t)count {
    self.saved = saved;
    self.count = count;
    self.sendURL.hidden = self.sendText.hidden = count != 0;
    self.remove.hidden = self.clear.hidden = self.finish.hidden = self.review.hidden = count == 0;
    self.reviewHeight.constant = count > 1 ? 144 : count ? 78 : 0;
    NSTextView *list = (NSTextView *)self.review.documentView;
    list.string = preview;
    [list scrollRangeToVisible:NSMakeRange(preview.length, 0)];
    [self.remove removeAllItems];
    if (!count) { [self showTitle]; return; }
    [self.remove addItemWithTitle:@"Remove"];
    for (int32_t i = 1; i <= count; ++i) {
        NSString *title = [NSString stringWithFormat:@"Remove reference %d", i];
        NSMenuItem *item = [self.remove.menu addItemWithTitle:title action:@selector(removePage:) keyEquivalent:@""];
        item.target = self;
        item.tag = i;
    }
    self.finish.title = [NSString stringWithFormat:@"Add %d to draft", count];
    self.notice.stringValue = [NSString stringWithFormat:@"%d of 5 kept. Only these references will be added to your draft.", count];
}

- (void)keepPage:(id)sender {
    if (!self.agent || !self.keep.enabled || self.sent || self.web.loading) return;
    NSString *url = self.web.URL.absoluteString;
    if (![url isEqualToString:fieldText(self.address)]) {
        self.notice.stringValue = @"Open the edited address before keeping it.";
        return;
    }
    if (self.research((__bridge void *)self, utf8(self.saved), 0, utf8(url), utf8(self.web.title), utf8(fieldText(self.selection))))
        [self clearSelectionField];
}

- (void)removePage:(NSMenuItem *)item {
    if (!self.agent || self.sent || item.tag < 1 || item.tag > self.count) return;
    self.research((__bridge void *)self, utf8(self.saved), (int32_t)item.tag, "", "", "");
}

- (void)clearPages:(id)sender {
    if (!self.agent || self.sent || !self.count) return;
    if (self.research((__bridge void *)self, utf8(self.saved), -1, "", "", ""))
        [self clearSelectionField];
}

- (void)finishPages:(id)sender {
    if (!self.agent || self.sent || !self.count) return;
    if (fieldText(self.selection).length) {
        self.notice.stringValue = @"Keep the current page to include the pasted text, or clear the text first.";
        return;
    }
    if (!self.research((__bridge void *)self, utf8(self.saved), -2, "", "", "")) {
        self.notice.stringValue = @"Could not return the references. Try again.";
        return;
    }
    self.sent = YES;
    [self.window close];
}

- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    BOOL ok = self.opened && action.targetFrame && self.allowed(utf8(action.request.URL.absoluteString));
    if (!ok) self.notice.stringValue = @"Blocked an unsupported address or pop-up.";
    reply(ok ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)web decidePolicyForNavigationResponse:(WKNavigationResponse *)response
    decisionHandler:(void (^)(WKNavigationResponsePolicy))reply {
    BOOL ok = response.canShowMIMEType && self.allowed(utf8(response.response.URL.absoluteString));
    if (!ok) self.notice.stringValue = @"Blocked a download or unsupported address.";
    reply(ok ? WKNavigationResponsePolicyAllow : WKNavigationResponsePolicyCancel);
}

- (void)webView:(WKWebView *)web didStartProvisionalNavigation:(WKNavigation *)navigation {
    [self clearSelectionField];
    self.notice.stringValue = @"Loading…";
    [self update:NO];
}

- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)navigation {
    NSString *url = web.URL.absoluteString;
    if (!self.allowed(utf8(url))) { [self update:NO]; return; }
    self.address.stringValue = url;
    [self update:YES];
    [self showTitle];
}

- (void)webView:(WKWebView *)web didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (error.code == NSURLErrorCancelled) return;
    self.notice.stringValue = @"Could not load this page. Check the address and try again.";
    [self update:NO];
}

- (void)webView:(WKWebView *)web didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self webView:web didFailNavigation:navigation withError:error];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web {
    self.notice.stringValue = @"The page stopped. Reload to try again.";
    [self update:NO];
}

- (void)webView:(WKWebView *)web didReceiveAuthenticationChallenge:(NSURLAuthenticationChallenge *)challenge
    completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential *))reply {
    BOOL trust = [challenge.protectionSpace.authenticationMethod isEqual:NSURLAuthenticationMethodServerTrust];
    reply(trust ? NSURLSessionAuthChallengePerformDefaultHandling : NSURLSessionAuthChallengeCancelAuthenticationChallenge, nil);
}

- (void)webView:(WKWebView *)web runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))reply {
    reply(nil);
}

- (void)webView:(WKWebView *)web requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)origin
    initiatedByFrame:(WKFrameInfo *)frame type:(WKMediaCaptureType)type
    decisionHandler:(void (^)(WKPermissionDecision))reply API_AVAILABLE(macos(12.0)) {
    reply(WKPermissionDecisionDeny);
}

- (void)windowWillClose:(NSNotification *)note {
    [self.web removeObserver:self forKeyPath:@"URL"];
    [self.web removeObserver:self forKeyPath:@"title"];
    [self.web stopLoading];
    [NSApp stop:nil];
}
@end

void bp_browser_report(void *owner, const char *message) {
    BPBrowser *host = (__bridge BPBrowser *)owner;
    host.notice.stringValue = [NSString stringWithUTF8String:message];
}

void bp_browser_review(void *owner, const char *saved, const char *preview, int32_t count) {
    BPBrowser *host = (__bridge BPBrowser *)owner;
    [host displaySaved:[NSString stringWithUTF8String:saved] preview:[NSString stringWithUTF8String:preview] count:count];
}

int32_t bp_browser_open(const char *url, int32_t agent, BPAllowed allowed, BPSend send, BPResearch research) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        BPBrowser *host = [BPBrowser new];
        host.agent = agent != 0;
        host.allowed = allowed;
        host.capture = send;
        host.research = research;
        [host present:[NSString stringWithUTF8String:url]];
        [NSApp run];
        return host.agent && !host.sent ? 3 : 0;
    }
}
