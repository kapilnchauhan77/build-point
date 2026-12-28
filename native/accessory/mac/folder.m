// NSOpenPanel is a synchronous native chooser. Only a local directory path
// is returned, with no bookmark, file contents or unrelated recent items.
#import <AppKit/AppKit.h>
#import <string.h>

int32_t bp_folder_open(uint8_t *out, uint64_t capacity) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
        NSOpenPanel *panel = [NSOpenPanel openPanel];
        panel.title = @"Choose a folder for Build Point";
        panel.prompt = @"Choose";
        panel.canChooseDirectories = YES;
        panel.canChooseFiles = NO;
        panel.canCreateDirectories = NO;
        panel.allowsMultipleSelection = NO;
        NSTimer *timer = [NSTimer timerWithTimeInterval:120 target:panel selector:@selector(cancel:)
                                              userInfo:nil repeats:NO];
        [[NSRunLoop mainRunLoop] addTimer:timer forMode:NSModalPanelRunLoopMode];
        if (@available(macOS 14.0, *)) [NSApp activate];
        else [NSApp activateIgnoringOtherApps:YES];
        NSModalResponse result = [panel runModal];
        BOOL elapsed = !timer.valid;
        [timer invalidate];
        if (elapsed) return -1;
        if (result != NSModalResponseOK || !panel.URL.isFileURL) return 0;
        const char *path = panel.URL.fileSystemRepresentation;
        if (!path) return 0;
        size_t n = strlen(path);
        if (n == 0 || n >= capacity) return 0;
        memcpy(out, path, n);
        return (int32_t)n;
    }
}
