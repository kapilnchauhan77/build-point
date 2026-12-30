// WKWebView has no C widget API. This host forwards addresses and explicit
// owner actions to the same Blood policy as the GTK implementation.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <string.h>
#import <math.h>

typedef int32_t (*BPAllowed)(const char *);
typedef int32_t (*BPSend)(const char *, const char *, const char *, int32_t, const char *);
typedef int32_t (*BPResearch)(void *, const char *, int32_t, const char *, const char *, const char *, const char *);

// A suggested search belongs to one explicitly requested main-frame load.
// Later manual browsing can still use ordinary Find.
typedef NS_ENUM(NSUInteger, BPCheckState) {
    BPCheckOff, BPCheckOpening, BPCheckAccepted, BPCheckLoaded, BPCheckReady
};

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

// A larger preview scrolls inside the browser without resizing the window.
// Keep a single WKWebView alive so page state, history and Find stay intact.
@interface BPPageDocument : NSView
@end
@implementation BPPageDocument
- (BOOL)isFlipped { return YES; }
@end

@interface BPPageViewport : NSScrollView
@property(nonatomic, weak) WKWebView *page;
@property(nonatomic) NSSize pageSize;
- (void)resetOrigin;
@end

@implementation BPPageViewport
- (void)resetOrigin {
    [self.contentView scrollToPoint:NSZeroPoint];
    [self reflectScrolledClipView:self.contentView];
}

- (void)layout {
    [super layout];
    NSView *document = self.documentView;
    if (!self.page || !document) return;
    NSSize clip = self.contentView.bounds.size;
    NSSize page = self.pageSize.width > 0 ? self.pageSize : clip;
    NSRect canvas = NSMakeRect(0, 0, MAX(clip.width, page.width), MAX(clip.height, page.height));
    NSRect frame = NSMakeRect(floor((canvas.size.width - page.width) / 2), 0, page.width, page.height);
    if (!NSEqualRects(document.frame, canvas)) document.frame = canvas;
    if (!NSEqualRects(self.page.frame, frame)) self.page.frame = frame;
}
@end

@interface BPBrowser : NSObject <NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, NSTextFieldDelegate>
@property(nonatomic) BPAllowed allowed;
@property(nonatomic) BPSend capture;
@property(nonatomic) BPResearch research;
@property(nonatomic) BOOL agent, opened, sent;
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) WKWebView *web;
@property(nonatomic, strong) BPPageViewport *viewport;
@property(nonatomic, strong) NSSegmentedControl *pageChoice;
@property(nonatomic, strong) NSButton *rotate;
@property(nonatomic, strong) NSProgressIndicator *busy;
@property(nonatomic, strong) NSTextField *dimensions, *pageMessage;
@property(nonatomic, copy) NSString *retryAddress;
@property(nonatomic) NSInteger preset;
@property(nonatomic) BOOL landscape, opening;
@property(nonatomic, strong) NSTextField *address, *notice, *selection;
@property(nonatomic, strong) NSButton *includePath;
@property(nonatomic, strong) NSTextField *pathPreview;
@property(nonatomic, strong) NSView *pathRow;
@property(nonatomic, strong) NSLayoutConstraint *pathHeight;
@property(nonatomic, copy) NSString *pathAddress;
@property(nonatomic, strong) NSTextField *findInput, *findStatus;
@property(nonatomic, strong) NSButton *findButton, *findPrevious, *findDone;
@property(nonatomic, strong) NSView *findRow;
@property(nonatomic, strong) NSLayoutConstraint *findHeight;
@property(nonatomic) NSUInteger findRevision;
@property(nonatomic) BOOL searched;
@property(nonatomic, copy) NSString *suggestedTerm, *approvedAddress;
@property(nonatomic, strong) WKNavigation *checkNavigation;
@property(nonatomic) BPCheckState checkState;
@property(nonatomic) BOOL checkSkipped, editedDuringLoad;
@property(nonatomic, strong) NSButton *keepResult;
@property(nonatomic) int32_t resultAction;
@property(nonatomic, strong) NSButton *back, *forward, *reload, *sendURL, *sendText;
@property(nonatomic, strong) NSButton *pasteSelection, *keep, *clear, *finish;
@property(nonatomic, copy) NSArray<NSString *> *sources;
@property(nonatomic) NSUInteger sourceIndex;
@property(nonatomic, strong) NSButton *previousSource, *nextSource;
@property(nonatomic, strong) NSTextField *sourcePosition;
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
    // Finishing an edit by moving focus must not open a staged address,
    // issue a duplicate navigation or restart a completed Find.
    [entry.cell setSendsActionOnEndEditing:NO];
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
    [page addItemWithTitle:@"Find on Page" action:@selector(showFind:) keyEquivalent:@"f"].target = self;
    if (self.sources.count > 1) {
        NSMenuItem *previous = [page addItemWithTitle:@"Previous Source" action:@selector(reviewPrevious:)
            keyEquivalent:[NSString stringWithFormat:@"%C", (unichar)NSLeftArrowFunctionKey]];
        NSMenuItem *next = [page addItemWithTitle:@"Next Source" action:@selector(reviewNext:)
            keyEquivalent:[NSString stringWithFormat:@"%C", (unichar)NSRightArrowFunctionKey]];
        previous.target = next.target = self;
        previous.keyEquivalentModifierMask = next.keyEquivalentModifierMask =
            NSEventModifierFlagCommand | NSEventModifierFlagOption;
    }
    [page addItemWithTitle:@"Reload" action:@selector(refresh:) keyEquivalent:@"r"].target = self;
    NSArray<NSString *> *sizes = @[@"Desktop Width", @"Tablet Size", @"Phone Size", @"Rotate Preview"];
    for (NSInteger i = 1; i <= 4; ++i) {
        NSMenuItem *item = [page addItemWithTitle:sizes[i - 1] action:@selector(changePreview:)
            keyEquivalent:[NSString stringWithFormat:@"%ld", (long)i]];
        item.tag = i;
        item.target = self;
    }
    [page addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    NSApp.mainMenu = root;
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    if (item.action != @selector(changePreview:)) return YES;
    return self.opened && !self.sent && (item.tag != 4 || self.preset != 0);
}

- (NSStackView *)makePreviewRow {
    self.viewport = [BPPageViewport new];
    self.viewport.borderType = NSNoBorder;
    self.viewport.autohidesScrollers = YES;
    self.viewport.documentView = [BPPageDocument new];
    self.viewport.page = self.web;
    [self.viewport.documentView addSubview:self.web];
    [self.viewport setContentHuggingPriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationVertical];
    [self.viewport setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationVertical];

    self.pageChoice = [NSSegmentedControl segmentedControlWithLabels:@[@"Desktop", @"Tablet", @"Phone"]
        trackingMode:NSSegmentSwitchTrackingSelectOne target:self action:@selector(changePreview:)];
    self.pageChoice.selectedSegment = 0;
    [self.pageChoice setAccessibilityLabel:@"Preview page size"];
    self.pageChoice.toolTip = @"Fit the window (⌘1), Tablet (⌘2) or Phone (⌘3)";
    self.rotate = [self button:@"Rotate" action:@selector(changePreview:)];
    self.rotate.tag = 4;
    self.rotate.toolTip = @"Swap page width and height (⌘4)";
    self.busy = [NSProgressIndicator new];
    self.busy.style = NSProgressIndicatorStyleSpinning;
    self.busy.controlSize = NSControlSizeSmall;
    self.busy.displayedWhenStopped = NO;
    [self.busy setAccessibilityLabel:@"Loading page"];
    self.dimensions = [NSTextField labelWithString:@"Window width"];
    self.dimensions.alignment = NSTextAlignmentRight;
    self.dimensions.lineBreakMode = NSLineBreakByTruncatingTail;
    self.dimensions.textColor = NSColor.secondaryLabelColor;
    [self.dimensions setContentHuggingPriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
    [self.dimensions setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
    return [NSStackView stackViewWithViews:@[[NSTextField labelWithString:@"Preview"],
        self.pageChoice, self.rotate, self.busy, self.dimensions]];
}

- (void)changePreview:(id)sender {
    if (!self.opened || self.sent) return;
    NSInteger action = sender == self.pageChoice ? self.pageChoice.selectedSegment + 1 : [sender tag];
    if (action == 4) {
        if (!self.preset) return;
        self.landscape = !self.landscape;
    } else {
        if (action < 1 || action > 3 || action == self.preset + 1) return;
        self.preset = action - 1;
        self.landscape = NO;
    }
    self.pageChoice.selectedSegment = self.preset;
    self.rotate.enabled = self.preset != 0;
    NSSize size = self.preset == 2 ? NSMakeSize(390, 844) : NSMakeSize(768, 1024);
    if (self.landscape) size = NSMakeSize(size.height, size.width);
    self.viewport.pageSize = self.preset ? size : NSZeroSize;
    self.viewport.hasVerticalScroller = self.viewport.hasHorizontalScroller = self.preset != 0;
    self.viewport.needsLayout = YES;
    [self.viewport resetOrigin];
    self.dimensions.stringValue = self.preset ? [NSString stringWithFormat:@"%.0f × %.0f · %@",
        size.width, size.height, self.landscape ? @"Landscape" : @"Portrait"] : @"Window width";
}

- (void)showPageMessage:(NSString *)message {
    if (message) self.opening = NO;
    self.retryAddress = nil;
    [self.busy stopAnimation:nil];
    self.pageMessage.stringValue = message ?: @"";
    self.pageMessage.hidden = !message;
    self.viewport.hidden = self.web.hidden = message != nil;
}

- (void)showPageFailure:(NSString *)url {
    BOOL retry = [url isEqualToString:fieldText(self.address)] && self.allowed(utf8(url));
    [self showPageMessage:retry ? @"Page unavailable. Try Reload or check the address above."
                               : @"Page unavailable. Check the address and choose Open."];
    if (retry) self.retryAddress = url;
}

- (void)updateSourcePosition {
    self.sourcePosition.stringValue = [NSString stringWithFormat:@"%lu of %lu",
        (unsigned long)(self.sourceIndex + 1), (unsigned long)self.sources.count];
    self.previousSource.enabled = self.sourceIndex > 0;
    self.nextSource.enabled = self.sourceIndex + 1 < self.sources.count;
}

- (void)reviewSource:(NSUInteger)index {
    if (!self.agent || self.sent || index >= self.sources.count || index == self.sourceIndex) return;
    if (fieldText(self.selection).length) {
        self.notice.stringValue = @"Keep or clear text";
        self.selection.enabled = YES;
        [self.window makeFirstResponder:self.selection];
        return;
    }
    // Never give the next URL to WebKit until the owner invokes Open.
    [self invalidateCheck];
    self.opened = NO;
    self.editedDuringLoad = NO;
    [self update:NO];
    [self.web stopLoading];
    [self showPageMessage:@"Review the address above. Choose Open to load this source."];
    self.sourceIndex = index;
    [self updateSourcePosition];
    self.address.currentEditor.string = self.sources[index];
    self.address.stringValue = self.sources[index];
    self.notice.stringValue = @"Check address";
    [self.address selectText:self];
}

- (void)reviewPrevious:(id)sender {
    if (self.previousSource.enabled) [self reviewSource:self.sourceIndex - 1];
}

- (void)reviewNext:(id)sender {
    if (self.nextSource.enabled) [self reviewSource:self.sourceIndex + 1];
}

// The entire candidate is available in a selectable native field before
// the owner decides whether to include it. It never enters the web view.
- (NSView *)makePathRow {
    self.includePath = [NSButton checkboxWithTitle:@"Include path" target:self action:@selector(choosePath:)];
    self.includePath.toolTip = @"Include only this page path in the next reference. The host and port stay hidden.";
    self.pathPreview = [self entry:@"No shareable path for this page"];
    self.pathPreview.editable = NO;
    self.pathPreview.selectable = YES;
    [self.pathPreview setAccessibilityLabel:@"Proposed page path"];
    NSTextField *privacy = [NSTextField labelWithString:@"Host hidden"];
    privacy.textColor = NSColor.secondaryLabelColor;
    NSStackView *bar = [NSStackView stackViewWithViews:@[self.includePath, self.pathPreview, privacy]];
    self.pathRow = [NSView new];
    bar.translatesAutoresizingMaskIntoConstraints = NO;
    [self.pathRow addSubview:bar];
    self.pathHeight = [self.pathRow.heightAnchor constraintEqualToConstant:0];
    [NSLayoutConstraint activateConstraints:@[self.pathHeight,
        [bar.leadingAnchor constraintEqualToAnchor:self.pathRow.leadingAnchor],
        [bar.trailingAnchor constraintEqualToAnchor:self.pathRow.trailingAnchor],
        [bar.centerYAnchor constraintEqualToAnchor:self.pathRow.centerYAnchor constant:3]]];
    self.pathRow.hidden = YES;
    return self.pathRow;
}

- (void)stagePath:(NSString *)url path:(NSString *)path {
    if (!self.agent) return;
    BOOL visible = url.length && self.opened && self.sendURL.enabled && !self.web.loading &&
        [url isEqualToString:self.web.URL.absoluteString] && [url isEqualToString:fieldText(self.address)];
    BOOL offered = visible && path.length;
    if (!offered || ![self.pathAddress isEqualToString:url]) self.includePath.state = NSControlStateValueOff;
    self.pathAddress = offered ? url : nil;
    self.pathRow.hidden = !visible;
    self.pathHeight.constant = visible ? 32 : 0;
    self.sendURL.title = visible ? @"Add page to draft" : @"Add link to draft";
    self.includePath.enabled = self.pathPreview.enabled = offered;
    NSString *value = offered ? path : @"";
    if (![self.pathPreview.stringValue isEqualToString:value]) {
        self.pathPreview.currentEditor.string = value;
        self.pathPreview.stringValue = value;
        self.pathPreview.toolTip = value;
    }
}

- (NSString *)reviewedPath {
    if (self.includePath.state != NSControlStateValueOn || !self.includePath.enabled) return @"";
    return self.pathAddress ?: @"";
}

- (void)choosePath:(NSButton *)sender {
    if (!self.agent || sender != self.includePath || !sender.enabled || self.sent || self.web.loading ||
        ![self.pathAddress isEqualToString:self.web.URL.absoluteString] ||
        ![self.pathAddress isEqualToString:fieldText(self.address)]) {
        [self stagePath:nil path:nil];
        return;
    }
    [self showTitle];
}

- (NSView *)makeFindRow {
    self.findInput = [self entry:@"Find on this page"];
    self.findInput.delegate = self;
    self.findInput.target = self;
    self.findInput.action = @selector(findOnPage:);
    self.findStatus = [NSTextField labelWithString:@""];
    self.findStatus.textColor = NSColor.secondaryLabelColor;
    self.findPrevious = [self button:@"Previous" action:@selector(findOnPage:)];
    self.findDone = [self button:@"Done" action:@selector(dismissFind:)];
    self.findDone.keyEquivalent = @"\033";
    self.findDone.keyEquivalentModifierMask = 0;
    self.findDone.enabled = NO;
    NSMutableArray<NSView *> *items = [@[self.findInput, self.findStatus] mutableCopy];
    if (self.suggestedTerm.length) {
        self.keepResult = [self button:@"Keep result" action:@selector(keepResult:)];
        self.keepResult.toolTip = @"Keep this check and its source for review before adding it to your draft.";
        self.keepResult.hidden = YES;
        [items addObject:self.keepResult];
    }
    [items addObjectsFromArray:@[self.findPrevious, [self button:@"Next" action:@selector(findOnPage:)], self.findDone]];
    NSStackView *bar = [NSStackView stackViewWithViews:items];
    self.findRow = [NSView new];
    self.findRow.hidden = YES;
    bar.translatesAutoresizingMaskIntoConstraints = NO;
    [self.findRow addSubview:bar];
    self.findHeight = [self.findRow.heightAnchor constraintEqualToConstant:0];
    [NSLayoutConstraint activateConstraints:@[self.findHeight,
        [bar.leadingAnchor constraintEqualToAnchor:self.findRow.leadingAnchor],
        [bar.trailingAnchor constraintEqualToAnchor:self.findRow.trailingAnchor],
        [bar.centerYAnchor constraintEqualToAnchor:self.findRow.centerYAnchor constant:3]]];
    return self.findRow;
}

- (void)showFind:(id)sender {
    if (!self.findButton.enabled || self.web.loading) return;
    self.findHeight.constant = 34;
    self.findRow.hidden = NO;
    self.findDone.enabled = YES;
    [self.findInput selectText:sender];
}

- (void)clearResult {
    ++self.findRevision;
    self.resultAction = 0;
    self.keepResult.hidden = YES;
    self.findStatus.stringValue = @"";
}

- (void)resetMatch {
    [self clearResult];
    if (!self.searched) return;
    self.searched = NO;
    if (@available(macOS 11.0, *))
        [self.web findString:@"" withConfiguration:nil completionHandler:^(WKFindResult *result) {
            (void)result;
        }];
}

- (void)invalidateCheck {
    if (self.checkState == BPCheckOff) return;
    if (self.checkState != BPCheckReady) self.checkSkipped = YES;
    self.checkState = BPCheckOff;
    self.approvedAddress = nil;
    self.checkNavigation = nil;
    [self resetMatch];
}

- (BOOL)approvedPage {
    return self.checkState == BPCheckReady && self.agent && self.opened && !self.sent &&
        self.findButton.enabled && !self.web.hidden && !self.web.loading &&
        [self.approvedAddress isEqualToString:self.web.URL.absoluteString] &&
        [self.approvedAddress isEqualToString:fieldText(self.address)];
}

// didFinishNavigation and the loading KVO notification can arrive in either
// order. Only the first point where both conditions hold starts a search.
- (void)checkWhenReady {
    if (self.checkState != BPCheckLoaded || self.web.loading) return;
    self.checkState = BPCheckReady;
    if (![self approvedPage]) { [self invalidateCheck]; return; }
    self.findInput.stringValue = self.suggestedTerm;
    [self showFind:self];
    [self findOnPage:self];
}

- (void)dismissFind:(id)sender {
    if (self.findRow.hidden) return;
    [self resetMatch];
    self.findInput.currentEditor.string = @"";
    self.findInput.stringValue = @"";
    self.findRow.hidden = YES;
    self.findHeight.constant = 0;
    self.findDone.enabled = NO;
    if (sender) [self.window makeFirstResponder:self.web];
}

- (void)controlTextDidChange:(NSNotification *)note {
    if (note.object == self.findInput) [self resetMatch];
    if (note.object == self.address) {
        if (self.opened && self.agent) {
            [self stagePath:nil path:nil];
            self.notice.stringValue = @"Check the address and choose Open.";
        }
        if (self.opened && self.web.loading) self.editedDuringLoad = YES;
        [self invalidateCheck];
    }
}

- (BOOL)control:(NSControl *)control textView:(NSTextView *)editor doCommandBySelector:(SEL)command {
    if (control != self.findInput) return NO;
    if (command == @selector(insertNewline:)) { [self findOnPage:control]; return YES; }
    if (command == @selector(cancelOperation:)) { [self dismissFind:control]; return YES; }
    return NO;
}

- (void)findOnPage:(id)sender {
    if (self.findRow.hidden || !self.findButton.enabled || self.web.loading) return;
    [self clearResult];
    NSString *query = [fieldText(self.findInput) copy];
    if (![query stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length) {
        self.findStatus.stringValue = @"Enter text";
        return;
    }
    if ([query lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 512) {
        self.findStatus.stringValue = @"512 bytes max";
        return;
    }
    if (@available(macOS 11.0, *)) {
        WKFindConfiguration *options = [WKFindConfiguration new];
        options.caseSensitive = NO;
        options.wraps = YES;
        options.backwards = sender == self.findPrevious;
        self.searched = YES;
        NSUInteger revision = self.findRevision;
        BOOL suggested = [self approvedPage] && [query isEqualToString:self.suggestedTerm];
        if (suggested) self.findStatus.stringValue = @"Searching…";
        __weak BPBrowser *owner = self;
        [self.web findString:query withConfiguration:options completionHandler:^(WKFindResult *result) {
            BPBrowser *window = owner;
            if (!window || window.findRevision != revision || window.findRow.hidden ||
                !window.opened || window.sent || window.web.loading || !window.findButton.enabled ||
                ![query isEqualToString:fieldText(window.findInput)]) return;
            if (suggested && ![window approvedPage]) return;
            if (!result) { window.findStatus.stringValue = @"Search unavailable"; return; }
            window.findStatus.stringValue = result.matchFound ? @"Found" : @"No match";
            if (suggested) {
                window.resultAction = result.matchFound ? -4 : -5;
                window.keepResult.hidden = NO;
            }
        }];
    }
}

- (void)keepResult:(NSButton *)sender {
    if (sender != self.keepResult || sender.hidden || self.findRow.hidden || !self.resultAction) return;
    NSString *query = [fieldText(self.findInput) copy];
    if (![self approvedPage] || ![query isEqualToString:self.suggestedTerm]) {
        [self resetMatch];
        return;
    }
    if (fieldText(self.selection).length) {
        self.notice.stringValue = @"Keep or clear the pasted text before keeping this result.";
        [self.window makeFirstResponder:self.selection];
        return;
    }
    if (self.research((__bridge void *)self, utf8(self.saved), self.resultAction,
                      utf8(self.approvedAddress), utf8(self.web.title), utf8(query), utf8(self.reviewedPath))) {
        self.resultAction = 0;
        self.keepResult.hidden = YES;
    }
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
    self.window.title = self.agent ? @"Build Point Browser · Thread browser" : @"Build Point Browser · Private";
    self.back = [self button:@"Back" action:@selector(previous:)];
    self.forward = [self button:@"Forward" action:@selector(next:)];
    self.reload = [self button:@"Reload" action:@selector(refresh:)];
    self.findButton = [self button:@"Find" action:@selector(showFind:)];
    self.findButton.toolTip = @"Find on this page (⌘F)";
    self.address = [self entry:@"Enter an http:// or https:// address"];
    self.address.delegate = self;
    self.address.stringValue = url;
    self.address.target = self;
    self.address.action = @selector(open:);
    self.notice = [NSTextField labelWithString:self.agent ?
        @"Review the address and choose Open. You decide what to add to your draft." : @""];
    self.notice.lineBreakMode = NSLineBreakByTruncatingTail;
    self.notice.textColor = NSColor.secondaryLabelColor;
    [self.notice setContentHuggingPriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
    [self.notice setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
    NSStackView *header = [NSStackView stackViewWithViews:@[self.back, self.forward, self.reload, self.address, self.findButton,
        [self button:@"Open" action:@selector(open:)]]];
    NSStackView *preview = [self makePreviewRow];
    NSMutableArray<NSView *> *rows = [@[header, [self makeFindRow], preview, self.viewport] mutableCopy];
    if (self.agent) {
        self.pasteSelection = [self button:@"Paste selection" action:@selector(pasteSelection:)];
        self.pasteSelection.toolTip = @"Copy text on the page, then paste it into the field below for review.";
        if (self.sources.count > 1) {
            self.previousSource = [self button:@"Previous source" action:@selector(reviewPrevious:)];
            self.nextSource = [self button:@"Next source" action:@selector(reviewNext:)];
            self.previousSource.toolTip = @"Review the previous address (⌘⌥←)";
            self.nextSource.toolTip = @"Review the next address (⌘⌥→)";
            self.sourcePosition = [NSTextField labelWithString:@""];
            [self updateSourcePosition];
            [rows addObject:[NSStackView stackViewWithViews:@[self.previousSource, self.sourcePosition,
                self.nextSource, self.notice, self.pasteSelection]]];
        } else [rows addObject:[NSStackView stackViewWithViews:@[self.notice, self.pasteSelection]]];
        [rows addObject:[self makePathRow]];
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
        self.sendURL.toolTip = @"Add only the displayed reference, excluding pasted text.";
        self.selection = [self entry:@"Copy text on the page, then paste or type here"];
        self.sendText = [self button:@"Add text to draft" action:@selector(send:)];
        self.sendText.toolTip = @"Add this text with the displayed reference.";
        self.keep = [self button:@"Keep page" action:@selector(keepPage:)];
        self.keep.toolTip = @"Keep this reference and any pasted text, then browse another page.";
        self.remove = [[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:YES];
        self.clear = [self button:@"Clear all" action:@selector(clearPages:)];
        self.finish = [self button:@"Add to draft" action:@selector(finishPages:)];
        self.finish.toolTip = @"Return only the kept references. Nothing is posted.";
        self.remove.hidden = self.clear.hidden = self.finish.hidden = YES;
        [rows addObject:[NSStackView stackViewWithViews:@[self.sendURL, self.selection, self.keep,
            self.sendText, self.remove, self.clear, self.finish]]];
    } else {
        NSTextField *scope = [NSTextField labelWithString:@"Private · No thread"];
        scope.toolTip = @"Choose “Use with thread” in Build Point to add links and text to a draft.";
        NSButton *dismiss = [NSButton buttonWithTitle:@"Close browser" target:self.window action:@selector(performClose:)];
        dismiss.toolTip = @"End private session (⌘W)";
        [rows addObject:[NSStackView stackViewWithViews:@[scope, self.notice, dismiss]]];
    }
    NSView *content = self.window.contentView;
    NSLayoutYAxisAnchor *last = content.topAnchor;
    for (NSView *row in rows) {
        row.translatesAutoresizingMaskIntoConstraints = NO;
        [content addSubview:row];
        CGFloat inset = row == self.viewport ? 0 : 12;
        [NSLayoutConstraint activateConstraints:@[
            [row.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:inset],
            [row.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-inset],
            [row.topAnchor constraintEqualToAnchor:last constant:(row == self.findRow || row == self.pathRow ? 0 : 8)]
        ]];
        last = row.bottomAnchor;
    }
    [last constraintEqualToAnchor:content.bottomAnchor constant:-8].active = YES;
    self.pageMessage = [NSTextField labelWithString:@""];
    self.pageMessage.translatesAutoresizingMaskIntoConstraints = NO;
    [content addSubview:self.pageMessage];
    [NSLayoutConstraint activateConstraints:@[
        [self.pageMessage.centerXAnchor constraintEqualToAnchor:self.viewport.centerXAnchor],
        [self.pageMessage.centerYAnchor constraintEqualToAnchor:self.viewport.centerYAnchor]
    ]];
    [self showPageMessage:self.agent ? @"Review the address above. Choose Open to load this source." : nil];
    [self.web addObserver:self forKeyPath:@"URL" options:0 context:NULL];
    [self.web addObserver:self forKeyPath:@"title" options:0 context:NULL];
    if (self.agent) [self.web addObserver:self forKeyPath:@"loading" options:0 context:NULL];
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
    if (!ready) { [self dismissFind:nil]; [self stagePath:nil path:nil]; }
    if (@available(macOS 11.0, *)) self.findButton.enabled = ready;
    else self.findButton.enabled = NO;
    self.back.enabled = self.opened && self.web.canGoBack;
    self.forward.enabled = self.opened && self.web.canGoForward;
    self.reload.enabled = self.opened;
    self.pageChoice.enabled = self.opened;
    self.rotate.enabled = self.opened && self.preset != 0;
    self.sendURL.enabled = ready;
    self.sendText.enabled = ready;
    self.pasteSelection.enabled = ready;
    self.keep.enabled = ready;
    if (self.sources.count > 1 || self.suggestedTerm.length) self.selection.enabled = ready;
}

- (void)showTitle {
    if (!self.opened) { self.notice.stringValue = @"Check address"; return; }
    NSString *title = self.web.title ?: @"";
    if (self.agent) {
        NSString *url = self.web.URL.absoluteString;
        if (!self.sendURL.enabled || self.web.loading || ![url isEqualToString:fieldText(self.address)]) return;
        self.research((__bridge void *)self, utf8(self.saved), -3, utf8(url), utf8(title), "", utf8(self.reviewedPath));
        if (self.checkSkipped) {
            self.notice.stringValue = [@"Check skipped · Verify the page   " stringByAppendingString:self.notice.stringValue];
        }
    } else self.notice.stringValue = title;
}

- (void)clearSelectionField {
    self.selection.currentEditor.string = @"";
    self.selection.stringValue = @"";
}

// A late WebKit notification can otherwise overwrite a new destination
// being typed into the address bar, or collapse a selection mid-edit.
- (void)syncAddress:(NSString *)url {
    // WebKit can republish the old URL before reporting a failed open.
    if (self.opening || !self.pageMessage.hidden) return;
    if (!self.editedDuringLoad && ![url isEqualToString:fieldText(self.address)]) {
        self.address.stringValue = url;
    }
}

- (void)observeValueForKeyPath:(NSString *)key ofObject:(id)object change:(NSDictionary *)change context:(void *)context {
    if (!self.opened) return;
    if ([key isEqualToString:@"loading"]) {
        if (self.web.loading) {
            [self stagePath:nil path:nil];
            if (self.checkState == BPCheckReady) [self invalidateCheck];
        } else {
            [self showTitle];
            [self checkWhenReady];
        }
    } else if ([key isEqualToString:@"URL"]) {
        NSString *url = self.web.URL.absoluteString;
        if (self.checkState == BPCheckReady && [self.approvedAddress isEqualToString:url]) return;
        if (![self.approvedAddress isEqualToString:url]) [self invalidateCheck];
        [self stagePath:nil path:nil];
        [self dismissFind:nil];
        [self clearSelectionField];
        if (self.allowed(utf8(url))) {
            [self syncAddress:url];
            if (self.agent) [self showTitle];
        }
        else [self update:NO];
    } else if (!self.web.loading && self.opened) [self showTitle];
}

- (void)location:(id)sender { [self.address selectText:sender]; }
- (void)previous:(id)sender { if (self.opened) { [self invalidateCheck]; [self.web goBack]; } }
- (void)next:(id)sender { if (self.opened) { [self invalidateCheck]; [self.web goForward]; } }
- (void)refresh:(id)sender {
    if (!self.opened || self.sent) return;
    [self invalidateCheck];
    if (self.pageMessage.hidden) { [self stagePath:nil path:nil]; [self.web reload]; return; }
    // A failed first load has no committed history item to reload.
    if (![self.retryAddress isEqualToString:fieldText(self.address)]) {
        self.notice.stringValue = @"Check the address and choose Open.";
        return;
    }
    [self open:nil];
}

- (void)open:(id)sender {
    [self invalidateCheck];
    NSString *text = [fieldText(self.address) copy];
    NSURL *url = self.allowed(utf8(text)) ? [NSURL URLWithString:text] : nil;
    if (!url || !self.allowed(utf8(url.absoluteString))) {
        self.notice.stringValue = @"Enter an HTTP or HTTPS address without credentials.";
        return;
    }
    BOOL suggested = !self.opened && self.suggestedTerm.length && [text isEqualToString:url.absoluteString];
    self.editedDuringLoad = NO;
    self.opened = YES;
    [self showPageMessage:nil];
    [self update:NO];
    self.opening = YES;
    WKNavigation *navigation = [self.web loadRequest:[NSURLRequest requestWithURL:url]];
    if (!navigation) { [self showPageFailure:text]; return; }
    if (suggested) {
        self.approvedAddress = text;
        self.checkNavigation = navigation;
        self.checkState = BPCheckOpening;
    }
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
    if (!self.capture(utf8(url), utf8(self.web.title), text ? utf8(fieldText(self.selection)) : "", text,
                      utf8(self.reviewedPath))) {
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
    if (self.research((__bridge void *)self, utf8(self.saved), 0, utf8(url), utf8(self.web.title),
                      utf8(fieldText(self.selection)), utf8(self.reviewedPath)))
        [self clearSelectionField];
}

- (void)removePage:(NSMenuItem *)item {
    if (!self.agent || self.sent || item.tag < 1 || item.tag > self.count) return;
    self.research((__bridge void *)self, utf8(self.saved), (int32_t)item.tag, "", "", "", "");
}

- (void)clearPages:(id)sender {
    if (!self.agent || self.sent || !self.count) return;
    if (self.research((__bridge void *)self, utf8(self.saved), -1, "", "", "", ""))
        [self clearSelectionField];
}

- (void)finishPages:(id)sender {
    if (!self.agent || self.sent || !self.count) return;
    if (fieldText(self.selection).length) {
        self.notice.stringValue = @"Keep the current page to include the pasted text, or clear the text first.";
        return;
    }
    if (!self.research((__bridge void *)self, utf8(self.saved), -2, "", "", "", "")) {
        self.notice.stringValue = @"Could not return the references. Try again.";
        return;
    }
    self.sent = YES;
    [self.window close];
}

- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    BOOL ok = self.opened && action.targetFrame && self.allowed(utf8(action.request.URL.absoluteString));
    if (self.checkNavigation && action.targetFrame.isMainFrame) {
        BOOL initial = ok && self.checkState == BPCheckOpening &&
            action.navigationType == WKNavigationTypeOther &&
            [self.approvedAddress isEqualToString:action.request.URL.absoluteString];
        if (@available(macOS 11.3, *)) {
            if (action.shouldPerformDownload) initial = NO;
        }
        if (!initial) [self invalidateCheck];
    }
    if (!ok && self.opened) self.notice.stringValue = @"Blocked an unsupported address or pop-up.";
    reply(ok ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)web decidePolicyForNavigationResponse:(WKNavigationResponse *)response
    decisionHandler:(void (^)(WKNavigationResponsePolicy))reply {
    BOOL ok = self.opened && response.canShowMIMEType && self.allowed(utf8(response.response.URL.absoluteString));
    if (self.checkNavigation && response.isForMainFrame) {
        NSHTTPURLResponse *http = [response.response isKindOfClass:NSHTTPURLResponse.class]
            ? (NSHTTPURLResponse *)response.response : nil;
        NSString *disposition = [http.allHeaderFields[@"Content-Disposition"]
            stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        // A network response may omit the fragment. The final document and
        // visible location still have to match the entire approved address.
        NSString *resource = [self.approvedAddress componentsSeparatedByString:@"#"].firstObject;
        BOOL expected = [http.URL.absoluteString isEqualToString:self.approvedAddress] ||
                        [http.URL.absoluteString isEqualToString:resource];
        NSInteger code = http.statusCode;
        if (ok && expected && self.checkState == BPCheckOpening && code >= 200 && code < 300 &&
            code != 204 && code != 205 && ![disposition.lowercaseString hasPrefix:@"attachment"]) {
            self.checkState = BPCheckAccepted;
        } else [self invalidateCheck];
    }
    if (!ok && self.opened) self.notice.stringValue = @"Blocked a download or unsupported address.";
    reply(ok ? WKNavigationResponsePolicyAllow : WKNavigationResponsePolicyCancel);
}

- (void)webView:(WKWebView *)web didStartProvisionalNavigation:(WKNavigation *)navigation {
    if (!self.opened) return;
    self.checkSkipped = NO;
    if (navigation != self.checkNavigation) [self invalidateCheck];
    [self clearSelectionField];
    [self showPageMessage:nil];
    [self.viewport resetOrigin];
    [self.busy startAnimation:nil];
    self.notice.stringValue = @"Loading…";
    [self update:NO];
}

- (void)webView:(WKWebView *)web didReceiveServerRedirectForProvisionalNavigation:(WKNavigation *)navigation {
    self.opening = NO;
    if (navigation == self.checkNavigation) [self invalidateCheck];
}

- (void)webView:(WKWebView *)web didCommitNavigation:(WKNavigation *)navigation {
    if (!self.opened || (self.checkNavigation && navigation != self.checkNavigation)) return;
    self.opening = NO;
    if (self.allowed(utf8(web.URL.absoluteString))) [self syncAddress:web.URL.absoluteString];
}

- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)navigation {
    if (!self.opened) return;
    if (self.checkNavigation && navigation != self.checkNavigation) return;
    self.opening = NO;
    [self.busy stopAnimation:nil];
    NSString *url = web.URL.absoluteString;
    if (!self.allowed(utf8(url))) { [self invalidateCheck]; [self update:NO]; return; }
    if (self.checkState == BPCheckAccepted && [self.approvedAddress isEqualToString:url] &&
        [self.approvedAddress isEqualToString:fieldText(self.address)]) {
        self.checkState = BPCheckLoaded;
    } else [self invalidateCheck];
    [self syncAddress:url];
    self.editedDuringLoad = NO;
    [self update:YES];
    [self showTitle];
    [self checkWhenReady];
}

- (void)webView:(WKWebView *)web didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (!self.opened || (self.checkNavigation && navigation != self.checkNavigation)) return;
    [self invalidateCheck];
    if (error.code == NSURLErrorCancelled) {
        if (!web.loading) {
            self.opening = NO;
            [self.busy stopAnimation:nil];
        }
        return;
    }
    NSURL *url = error.userInfo[NSURLErrorFailingURLErrorKey];
    NSString *failed = [url isKindOfClass:NSURL.class] ? url.absoluteString : nil;
    [self showPageFailure:failed];
    self.editedDuringLoad = NO;
    self.notice.stringValue = @"Could not load this page. Check the address and try again.";
    [self update:NO];
}

- (void)webView:(WKWebView *)web didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self webView:web didFailNavigation:navigation withError:error];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web {
    if (!self.opened) return;
    self.editedDuringLoad = NO;
    [self invalidateCheck];
    [self showPageFailure:web.URL.absoluteString];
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
    self.opened = NO;
    [self invalidateCheck];
    [self.web removeObserver:self forKeyPath:@"URL"];
    [self.web removeObserver:self forKeyPath:@"title"];
    if (self.agent) [self.web removeObserver:self forKeyPath:@"loading"];
    [self.web stopLoading];
    [NSApp stop:nil];
}
@end

void bp_browser_path(void *owner, const char *address, const char *path) {
    BPBrowser *host = (__bridge BPBrowser *)owner;
    [host stagePath:[NSString stringWithUTF8String:address] path:[NSString stringWithUTF8String:path]];
}

void bp_browser_report(void *owner, const char *message) {
    BPBrowser *host = (__bridge BPBrowser *)owner;
    host.notice.stringValue = [NSString stringWithUTF8String:message];
}

void bp_browser_review(void *owner, const char *saved, const char *preview, int32_t count) {
    BPBrowser *host = (__bridge BPBrowser *)owner;
    [host displaySaved:[NSString stringWithUTF8String:saved] preview:[NSString stringWithUTF8String:preview] count:count];
}

int32_t bp_browser_open(const char *sources, int32_t agent, BPAllowed allowed, BPSend send, BPResearch research,
                        const char *term) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        BPBrowser *host = [BPBrowser new];
        host.agent = agent != 0;
        if (!term || strlen(term) > 256) return 1;
        host.suggestedTerm = [NSString stringWithUTF8String:term];
        if (!host.suggestedTerm || (host.suggestedTerm.length && !host.agent)) return 1;
        host.allowed = allowed;
        host.capture = send;
        host.research = research;
        // Blood has already validated and normalized this in-memory list.
        host.sources = [[NSString stringWithUTF8String:sources] componentsSeparatedByString:@"\n"];
        if (!host.sources.count || host.sources.count > 5 || (!host.agent && host.sources.count > 1)) return 1;
        for (NSString *url in host.sources) if (!allowed(utf8(url))) return 1;
        [host present:host.sources.firstObject];
        [NSApp run];
        return host.agent && !host.sent ? 3 : 0;
    }
}
