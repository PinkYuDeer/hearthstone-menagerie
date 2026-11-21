// Optional adapter for the independently installed HSTracker 3.7.4 framework.
// Objective-C signatures verified against the exact binary pinned below.
#import <AppKit/AppKit.h>
#import <CommonCrypto/CommonDigest.h>
#import <dlfcn.h>

@protocol ZooHearthMirror
- (instancetype)initWithPID:(int)pid withBlocking:(BOOL)blocking;
- (id)getAccountId;
- (id)getBattleTag;
- (id)getMatchInfo;
@end

static NSString *const frameworkHash = @"d359443127090188db050fa461111c193f7776ec24200cfd2313a475d4fa0898";

static BOOL verified(NSString *path) {
    NSData *data = [NSData dataWithContentsOfFile:path];
    if (data.length != 2043808) return NO;
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
    NSMutableString *hex = [NSMutableString string];
    for (NSUInteger i = 0; i < sizeof digest; i++) [hex appendFormat:@"%02x", digest[i]];
    return [hex isEqual:frameworkHash];
}

static NSDictionary *account(id value) {
    NSNumber *hi = [value valueForKey:@"hi"], *lo = [value valueForKey:@"lo"];
    if (![hi isKindOfClass:NSNumber.class] || ![lo isKindOfClass:NSNumber.class] || !lo.unsignedLongLongValue) return nil;
    return @{@"hi": @(hi.unsignedLongLongValue).stringValue, @"lo": @(lo.unsignedLongLongValue).stringValue};
}

// The shared Agent accepts a seat only when Power.log independently reports
// the same player ID and full account. A spectator's viewed seat is never self.
static NSNumber *ownSeat(id match, NSDictionary *own) {
    NSNumber *spectator = [match valueForKey:@"spectator"];
    id local = [match valueForKey:@"localPlayer"];
    NSNumber *player = [local valueForKey:@"playerId"];
    if (![spectator isKindOfClass:NSNumber.class] || spectator.boolValue ||
        ![player isKindOfClass:NSNumber.class] || player.integerValue <= 0 ||
        ![own isEqual:account([local valueForKey:@"accountId"])]) return nil;
    return player;
}

static int run(NSString *directory) {
    NSArray *games = [NSRunningApplication runningApplicationsWithBundleIdentifier:@"unity.Blizzard Entertainment.Hearthstone"];
    if (!games.count) return 2;
    if (games.count != 1) return 3;
    NSString *library = [directory stringByAppendingPathComponent:@"HearthMirror.framework/Versions/A/HearthMirror"];
    if (!verified(library)) return 4;
    if (!dlopen(library.fileSystemRepresentation, RTLD_NOW | RTLD_LOCAL)) return 5;
    Class type = NSClassFromString(@"HearthMirror");
    NSRunningApplication *game = games.firstObject;
    id<ZooHearthMirror> mirror = [(id<ZooHearthMirror>)[type alloc] initWithPID:game.processIdentifier withBlocking:NO];
    NSDictionary *first = account([mirror getAccountId]);
    if (!first) return 6;
    NSNumber *seat = ownSeat([mirror getMatchInfo], first);
    if (!seat) return 8;
    id tag = [mirror getBattleTag];
    NSString *name = [tag valueForKey:@"name"];
    id number = [tag valueForKey:@"number"];
    NSString *digits = [number isKindOfClass:NSNumber.class] ? [number stringValue] : number;
    BOOL full = [name isKindOfClass:NSString.class] && name.length > 0 && name.length <= 40 &&
        [digits isKindOfClass:NSString.class] && [digits rangeOfString:@"^[0-9]{4,10}$" options:NSRegularExpressionSearch].location != NSNotFound;
    if (game.terminated || ![first isEqual:account([mirror getAccountId])] ||
        ![seat isEqual:ownSeat([mirror getMatchInfo], first)]) return 6;
    NSMutableDictionary *participant = [@{@"playerId": seat, @"account": first} mutableCopy];
    if (full) participant[@"name"] = [NSString stringWithFormat:@"%@#%@", name, digits];
    NSMutableDictionary *result = [@{@"source": @"mac_hearthmirror_bridge", @"account": first, @"isSpectating": @NO, @"players": @[participant],
        @"observedAt": [[NSISO8601DateFormatter new] stringFromDate:NSDate.date]} mutableCopy];
    if (full) result[@"battleTag"] = participant[@"name"];
    else result[@"diagnostic"] = @"battle_tag_unavailable";
    NSData *json = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
    if (!json) return 7;
    fwrite(json.bytes, 1, json.length, stdout); fputc('\n', stdout);
    return 0;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 2) return 1;
        @try { return run([NSString stringWithUTF8String:argv[1]]); }
        @catch (NSException *exception) { return 7; }
    }
}
