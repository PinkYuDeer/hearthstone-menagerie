using System.IO.Compression;
using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Agent;

if (args is ["--check-coin-cap"])
{
    await CoinCapTransportChecks.PrivateDurableAndMinimal();
    await CoinCapTransportChecks.OwnershipCannotBecomePublic();
    await CoinCapTransportChecks.RealCollectorDefaultPlan();
    Console.WriteLine("3/3 coin cap private transport checks passed.");
    return 0;
}

if (args is ["--check-ingest-error-status"])
{
    await IngestV2ErrorStatusChecks.UploadErrorsSurviveHandshakeAndClearWithoutLosingCommitErrors();
    await IngestV2ErrorStatusChecks.HealthyIdleHeartbeatClearsOnlyCompletedDeliveryErrors();
    Console.WriteLine("PASS ingest-v2 upload errors survive native handshakes, clear on delivery or healthy idle recovery and preserve pending delivery/local commit errors.");
    return 0;
}

if (args is ["--check-ingest-response-deadline"])
{
    await IngestV2DeadlineChecks.StalledBodyPreservesQueueAndReleasesWorker();
    await IngestV2DeadlineChecks.HeadersAndBodyShareDeadlineAndCallerCancellation();
    Console.WriteLine("PASS ingest-v2 response body deadline, durable queue retention and re-handshake after timeout.");
    return 0;
}

if (args is ["--check-web-login"])
{
    await IngestV2WebLoginChecks.BrowserLoginUsesV2AndPreservesBoundaries();
    await IngestV2WebRecoveryChecks.RestoresPendingV2DeviceWithoutRebinding();
    await OracleLoginChecks.VerificationDoesNotCreateSession();
    await UploadAuthorizationRecoveryChecks.FreshLoginSeparatesAccountFromRevokedQueue();
    Console.WriteLine("PASS ingest-v2 browser login, privacy, pending/approved/expired/cancelled states, capability isolation and remembered restart.");
    return 0;
}

if (args is ["--check-pufferfish-upload"])
{
    await IngestV2UploadChecks.PufferfishStopsOnlyCurrentGame();
    Console.WriteLine("PASS pufferfish upload stop, repeated stop, same-scope skunk correction recovery and next-round capture recovery.");
    return 0;
}

if (args is ["--check-companion-context"])
{
    await IngestCompanionContextChecks.WebsiteAssignmentBeforeGameAndFailClosedTransitions();
    await ExitCaptureIntentChecks.ExitPreservesReconnectAndExplicitPause();
    Console.WriteLine("PASS ingest-v2 private website assignment before game start and fail-closed owner/room/seat/offline transitions.");
    return 0;
}

if (args is ["--check-card-data-package", var cardDataDirectory, var cardDataBuild])
{
    await CardDataChecks.ExternalPublisherPackage(cardDataDirectory, cardDataBuild);
    Console.WriteLine("PASS actual Node RSA envelope and complete catalog pair verified and installed by Agent.");
    return 0;
}

if (args is ["--check-card-data"])
{
    await CardDataChecks.DownloadCacheAndRollback();
    await CardDataChecks.RejectionAndScope();
    await CardDataChecks.AtomicCatalogsAndObservationPrecedence();
    await CardDataChecks.HeaderBoundaryAndOfflineContinuation();
    await CardDataChecks.DownloadDoesNotHoldControlGate();
    await CardDataAuthorizationChecks.ResetSkipsOldBytesAndYieldsAtNewHeader();
    await CardDataAuthorizationChecks.ReceiverRolloverAndRejectedHeaders();
    await CardDataAuthorizationChecks.RecoveryKeepsOldQueueUntilNewApproval();
    Console.WriteLine("PASS signed build-matched card-data download/cache, rollback protection, atomic catalogs, input boundary and responsive control.");
    return 0;
}

if (args is ["--check-public-combat-memory"])
{
    await PublicCombatMemoryChecks.CompactAndDurable();
    await PublicCombatMemoryChecks.TerminalAndBoundaries();
    Console.WriteLine("PASS optional memory combat cache compact transport, durable replay, terminal boundaries and no adjudication.");
    return 0;
}

if (args is ["--check-native-warband"])
{
    await NativeWarbandChecks.RealCollectorDurableAndV2();
    await NativeWarbandChecks.MinimalPayloadAndGuards();
    await NativeWarbandChecks.InactiveAndStaleCannotSupplement();
    Console.WriteLine("3/3 native warband supplementary durable/v2 transport checks passed.");
    return 0;
}

if (args is ["--check-recruit-pairing"])
{
    await RecruitPairingTransportChecks.RecruitOriginAndDedup();
    await RecruitPairingTransportChecks.FallbackCannotBecomeEarlyProof();
    Console.WriteLine("PASS recruit NEXT_OPPONENT scope, combat/fallback separation, durable transport and dedup.");
    return 0;
}

if (args is ["--check-update-shutdown"])
{
    await UpdateShutdownChecks.InFlightHandshakeCannotUndoExit();
    await UpdateRecoveryChecks.SameGameWithoutRawJournal();
    await UpdateRecoveryChecks.RejectsChangedInputAndAuthority();
    await UpdateRecoveryChecks.IpcOnlyCommand();
    await UpdateRecoveryChecks.RememberedHostContinuesAcknowledgements();
    Console.WriteLine("PASS update in-flight fences, IPC-only shutdown, same-game recovery and fail-closed input/authority boundaries.");
    return 0;
}

if (args is ["--check-native-connection-identity"])
{
    await NativeConnectionIdentityChecks.BoundedProofAndContinuity();
    await NativeConnectionIdentityChecks.UnsafeSourcesFailClosed();
    await NativeConnectionIdentityChecks.ActualStagingAndColdSavedReceiver();
    Console.WriteLine("PASS native connection proof continuity, bounded sources, privacy, paused recovery and cold saved receiver checks.");
    return 0;
}

if (args is ["--check-pending-native-recovery"])
{
    await LargeNativeDefinitionChecks.DenseDefinitionAndApproval();
    await LargeNativeDefinitionChecks.ColdCompletedBoundary();
    await LargeNativeDefinitionChecks.SavedPendingSourceValidation();
    await LargeNativeDefinitionChecks.OversizedSavedInputPausesWithoutReread();
    await LargeNativeDefinitionChecks.HostColdOversizedInputKeepsControlAlive();
    await CollectorFailureChecks.InvalidDataDoesNotExitHost();
    await PendingNativeRecoveryChecks.LateBridgePreservesQueueAndCursor();
    await PendingNativeRecoveryChecks.IdentityAndStartBoundaries();
    await PendingNativeRecoveryChecks.FixedTailRetryAndCleanup();
    await PendingNativeRecoveryChecks.FreshGameIsolation();
    Console.WriteLine("PASS pending native reconnect recovery, fixed-tail proof, queue/cursor isolation and paused-host continuation checks.");
    return 0;
}

if (args.Length == 2 && args[0] == "--child-spool")
{
    using var childSpool = new SpoolStore(new AgentOptions { DataDirectory = args[1] });
    var childSource = childSpool.OpenSource("fixture", "power-log", "child-file", "0:" + Convert.ToHexStringLower(SHA256.HashData(Array.Empty<byte>())), 0, "from_start");
    childSpool.AppendFrame(childSource, Encoding.UTF8.GetBytes("child-committed-byte-range"));
    Console.WriteLine("READY"); Console.Out.Flush(); await Task.Delay(Timeout.Infinite); return 0;
}

var tests = new (string Name, Func<Task> Run)[]
{
    ("ingest-v2 private website assignment displays before game and clears on ownership/room/offline transitions", IngestCompanionContextChecks.WebsiteAssignmentBeforeGameAndFailClosedTransitions),
    ("application exit preserves automatic reconnect and respects explicit capture pause", ExitCaptureIntentChecks.ExitPreservesReconnectAndExplicitPause),
    ("ingest-v2 browser login preserves privacy, account identity, cancellation and remember-me without retired endpoints", IngestV2WebLoginChecks.BrowserLoginUsesV2AndPreservesBoundaries),
    ("ingest-v2 browser reauthentication preserves the original pending device, capture and durable source progress", IngestV2WebRecoveryChecks.RestoresPendingV2DeviceWithoutRebinding),
    ("agent archive packages compress ranges and move older files to pending-delete", ArchiveRangeChecks.PackageWriterCompressesDeclaredRangeAndRetainsTwenty),
    ("agent archive ranges retain game byte boundaries and idempotent manifests", ArchiveRangeChecks.RecordsIdempotentRangesAndFiltersBySession),
    ("agent archive packages compress declared ranges and retain twenty before pending-delete", ArchiveRangeChecks.PackageWriterCompressesDeclaredRangeAndRetainsTwenty),
    ("agent archive coordinator requires authoritative context before packaging", ArchiveRangeChecks.CoordinatorRequiresAuthoritativeContextAndPackagesBoundary),
    ("ingest-v2 capture gate stops outside rooms and backfills on entry", IngestV2CaptureGateChecks.DecisionsFollowWebsiteAndGameState),
    ("ingest-v2 event mapper validates visibility and evidence", IngestV2MapperChecks.MapsDurableEventAndEvidence),
    ("ingest-v2 maps sessionless control events instead of pausing uploads", IngestV2MapperChecks.MapsSessionlessControlEvents),
    ("ingest-v2 maps unlabelled own-view detail rows as private to the observer", IngestV2MapperChecks.UnlabelledOwnViewDetailMapsPrivate),
    ("ingest-v2 default plan captures context, selections and boards ingest consumes", IngestV2MapperChecks.DefaultPlanCapturesWhatIngestConsumes),
    ("ingest-v2 response body deadline preserves queues and releases worker for recovery", IngestV2DeadlineChecks.StalledBodyPreservesQueueAndReleasesWorker),
    ("ingest-v2 headers and body share one deadline and preserve caller cancellation", IngestV2DeadlineChecks.HeadersAndBodyShareDeadlineAndCallerCancellation),
    ("ingest-v2 worker uploads legal frames and resumes after restart", IngestV2UploadChecks.UploadsLegalFrameAndResumesAfterRestart),
    ("ingest-v2 worker uploads queued archive after semantic drain", IngestV2UploadChecks.UploadsQueuedArchiveAfterSemanticDrain),
    ("ingest-v2 reset_required resyncs at once, then backs off if it persists", IngestV2UploadChecks.ResetRequiredResyncsAtOnce),
    ("a ranked or casual match played while waiting is never captured", SemanticChecks.OtherModesAreNotCaptured),
    ("an own-view event nobody can be shown never blocks the upload queue", IngestV2UploadChecks.UnattributedOwnViewNeverBlocksUploads),
    ("a chosen quest stays in the live choice report with its latest progress", SelectionReportChecks.ChosenQuestStaysWithLatestProgress),
    ("ingest-v2 capture gate blocks idle and backfills on room/game entry", IngestV2UploadChecks.CaptureGateStopsIdleAndBackfillsOnEntry),
    ("ingest-v2 server web state fails closed when stale or outside room", IngestV2UploadChecks.ServerWebStateFailsClosed),
    ("pufferfish stops the current physical game's upload and queue, retaining room context and resuming the next game", IngestV2UploadChecks.PufferfishStopsOnlyCurrentGame),
    ("AgentHost exposes default ingest-v2 state", IngestV2UploadChecks.HostExposesDefaultV2State),
    ("AgentHost upload errors survive handshakes, clear on delivery and preserve pending commit errors", IngestV2ErrorStatusChecks.UploadErrorsSurviveHandshakeAndClearWithoutLosingCommitErrors),
    ("healthy idle heartbeats clear completed delivery errors and preserve retry/archive failures", IngestV2ErrorStatusChecks.HealthyIdleHeartbeatClearsOnlyCompletedDeliveryErrors),
    ("parsed four-hero choices reach the AgentHost status heartbeat and clear on stop", SelectionStatusChecks.ParsedChoicesReachHostHeartbeat),
    ("choice changes signal the Agent loop once per revision", SelectionStatusChecks.ChangesSignalOnce),
    ("matchmaking revisions signal changes and preserve omit, null, progress and server echo", MatchmakingStatusChecks.RevisionDecisionsAndChanges),
    ("parsed matchmaking progresses through the ingest heartbeat and clears on cancellation", MatchmakingStatusChecks.ParsedProgressReachesIngestHeartbeat),
    ("party roster revisions are stable and drive omit, null and roster heartbeat decisions with server echo", PartyRosterStatusChecks.RevisionAndDecisions),
    ("party watcher keeps one background bridge, restarts with backoff and stops when disabled", PartyRosterStatusChecks.WatcherLifecycle),
    ("ingest-v2 status body omits, nulls or carries the party according to the acknowledged revision", PartyRosterStatusChecks.StatusBodyFollowsDecision),
    ("a party roster change wakes the Agent loop immediately", PartyRosterStatusChecks.HostWakesOnPartyChange),
    ("semantic event storage persists proven private visibility and owner", IngestV2MapperChecks.SemanticStoreAddsProvenanceEnvelope),
    ("ingest-v2 session retains login, capture and ack+1 upload state", IngestV2SessionChecks.HandshakeAndAckBoundary),
    ("ingest-v2 update access logs in and renews an expired session once", IngestV2SessionChecks.UpdateAccessRenewsExpiredSession),
    ("ingest-v2 client preserves ordered frame envelopes, reconnect headers and validation", async () => { await IngestV2Checks.OrderedBatchAndHeaders(); await IngestV2Checks.RejectsInvalidBatch(); }),
    ("ingest-v2 state delta keeps pre/post baselines and replaces on new players", IngestV2TransportChecks.StateDeltaCarriesPreBaselineAndReplacesForNewPlayers),
    ("ingest-v2 durable assignments promote prepared baselines and reject ack faults", IngestV2TransportChecks.DurableAssignmentsPromotePreparedBaselineAndRejectAckFaults),
    ("ingest-v2 gap unknown epoch and disconnect rotate to reset epochs", IngestV2TransportChecks.GapUnknownEpochAndDisconnectRotateToResetEpoch),
    ("ingest-v2 stream rotates after sixty-four successful chunks", IngestV2TransportChecks.SuccessfulStreamRotatesAfterSixtyFourChunks),
    ("in-flight native handshakes cannot undo an acknowledged update shutdown", UpdateShutdownChecks.InFlightHandshakeCannotUndoExit),
    ("update recovery preserves the same game and multi-source cursors without raw storage or duplicate events", UpdateRecoveryChecks.SameGameWithoutRawJournal),
    ("update recovery rejects replaced input, expired checkpoints and changed authority", UpdateRecoveryChecks.RejectsChangedInputAndAuthority),
    ("update shutdown command sends only IPC without starting another Agent", UpdateRecoveryChecks.IpcOnlyCommand),
    ("remembered ingest-v2 host keeps pre-game context and continues contiguous ACKs after update", UpdateRecoveryChecks.RememberedHostContinuesAcknowledgements),
    ("native connection proof preserves exact original continuity across reconnects and cold bounded reads", NativeConnectionIdentityChecks.BoundedProofAndContinuity),
    ("native connection proof rejects missing malformed spectating rotated and unbounded sources", NativeConnectionIdentityChecks.UnsafeSourcesFailClosed),
    ("native real-file staging and cold saved receivers use separate connection proof without a UUID", NativeConnectionIdentityChecks.ActualStagingAndColdSavedReceiver),
    ("pregame queue progresses without a game session and clears on cancellation handoff stop and new attempt", MatchmakingChecks.Progression),
    ("explicit cancellation and matchmaking failures close attempts and requeue with fresh identities", MatchmakingChecks.CancellationAndFailureRequeue),
    ("a fresh local concession in the network log is taken once; old or stale lines never count", MatchmakingChecks.LocalConcession),
    ("a requeue logged as CLIENT_STARTED then a queue delay is a fresh matching attempt", MatchmakingChecks.ClientStartedRequeue),
    ("network log fallback bounds split lines midnight staleness channel switches and consent cursors", MatchmakingChecks.FallbackAndBoundaries),
    ("matchmaking handshake sends only authorized semantic state under the current capture", MatchmakingChecks.AuthenticatedHandshake),
    ("a new Hearthstone process retains fresh queue events written after companion authorization", MatchmakingChecks.SessionRotation),
    ("long matchmaking queues and rotated logs resume only on fresh connection evidence", MatchmakingChecks.RotationAndLongQueue),
    ("FULL WAL and cursor/payload survive reopen without changing epoch", Durability),
    ("pasted room links normalize to the website origin across configuration and restart", WebsiteOrigin),
    ("fixed companion website and directory save preserve transport, credentials and pending evidence", DirectoryConnectionChecks.FixedWebsiteAndDirectorySave),
    ("explicit log directory edit preserves queues and reconnects without importing old games", DirectoryChangeChecks.PreservesQueueAndReconnects),
    ("log directory edit rejects active games, bootstrap and fixture input; retired simulation commands are unsupported", DirectoryChangeChecks.RejectsUnsafeTransitions),
    ("startup skips existing game bytes and waits for a fresh logged game", NativeBoundaryChecks.StartupWaitsForFreshGame),
    ("dedicated log directory edit does not weaken fixed website configuration", DirectoryChangeChecks.DoesNotWeakenServerConfiguration),
    ("a late Agent cannot reopen a retired data directory before explicit config recovery", DirectoryChangeChecks.LateRetiredAgent),
    ("fixed companion refuses mismatched or unknown saved website ownership", DirectoryConnectionChecks.FixedWebsiteRejectsOldScope),
    ("missing remembered directories retry automatic discovery and expose accurate fallback state", DirectoryConnectionChecks.DiscoveryRetriesMissingPaths),
    ("manual selection accepts game/log structures and rejects arbitrary existing directories", DirectoryConnectionChecks.ManualDirectoryStructure),
    ("a missing game log directory revokes native read readiness and enables configuration fallback", DirectoryConnectionChecks.MissingDirectoryCannotRemainReady),
    ("stale cursor rolls back payload and never advances twice", AtomicRollback),
    ("Windows stable identity survives rename, replacement gets new epoch", Rotation),
    ("stop/start and process restart resume same source without replay", StopResume),
    ("from-now omits history, preserves first appended line, reads later sessions", FromNow),
    ("from-now survives restarts and capture switches without importing an old match", FromNowSwitch),
    ("truncated or rewritten source reports durable gap", Truncation),
    ("current session selection never walks historical files; prefix is bounded", CurrentSession),
    ("hard cap includes WAL and leaves usable control reserve", Capacity),
    ("same-user IPC requires explicit read authorization and singleton", Ipc),
    ("Windows IPC owner and protected ACL use only the individual account SID", IpcAccessChecks.AccountSecurity),
    ("IPC verifies the connected website before sending login credentials on the same pipe", IpcAccessChecks.WebsiteScope),
    ("DPAPI credential is encrypted and restricted to current user", Dpapi),
    ("command is durable before send and nonterminal results survive restart", Commands),
    ("capture switch refuses pending bytes and safely archives a drained session", CaptureSwitch),
    ("explicit log enable preserves other settings and creates exact backup", LogConfig),
    ("hard-killed subprocess recovers committed payload and reports missing source", HardKill),
    ("slow upload cannot block user stop authorization", SlowUpload),
    ("explicit local reset clears test session and unbinds device", ResetLocal),
    ("semantic default emits compact game events without raw frames", SemanticChecks.DefaultCapture),
    ("recruit pairing retains tag origin and separates combat/fallback through durable transport", async () => {
        await RecruitPairingTransportChecks.RecruitOriginAndDedup(); await RecruitPairingTransportChecks.FallbackCannotBecomeEarlyProof(); }),
    ("selection preview plans collect only disclosed hero trinket and gift choices in their actual phases", SelectionPreviewPlanChecks.CategoryAndPhaseBoundaries),
    ("hero selection locks retain true false and unknown across compact transport", SelectionPreviewPlanChecks.HeroLockTransport),
    ("local parser contexts join only files from the same directory and never enter upload events", SemanticSourceContextChecks.LocalSourceBoundaries),
    ("confirmed elimination reaches compact numeric-field transport in the same round without raw logs", SemanticChecks.ImmediateOutcome),
    ("every card snapshot carries only observed keyword hex bits and clears consumed shields", KeywordProjectionChecks.Projection),
    ("reinforced shield cracks and exhaustion survive JSON, durable spool and compact numeric-field transport", KeywordProjectionChecks.ReinforcedShieldTransport),
    ("hand minion and spell locks preserve positive, clear and unknown states through JSON, replay, spool and compact transport", HandLockTransportChecks.CurrentHandLocks),
    ("current multiple gifts preserve unknown/clear states, durable identity and bounded compact transport", DarkGiftTransportChecks.CurrentIdentities),
    ("current skills and fixed trinket slots preserve selected, empty and unknown IDs through durable compact transport", PlayerLoadoutTransportChecks.CurrentLoadouts),
    ("semantic restart restores split UTF8, counters and immutable event sequence", SemanticChecks.Restart),
    ("live recruitment boards flush open blocks and survive restart without duplicates", SemanticChecks.LiveRecruitment),
    ("semantic from-now and stop discard unauthorized historical intervals", SemanticChecks.FromNowAndStop),
    ("capture plan permits only known detail kinds and round/player subscriptions", SemanticChecks.Plan),
    ("upgrade verdicts and combat tiers preserve unknown, review snapshots and explicit maxima through durable compact transport", UpgradeBoundaryTransportChecks.DecisionEvidence),
    ("formal basics preserve public loadout changes without development counters or repeated full roster frames", SemanticChecks.FormalBasics),
    ("fresh identity requires current log/account anchor and rejects old/different games", SemanticChecks.Identity),
    ("public combat history emits compact changed rounds and stays deduplicated after durable replay", PublicCombatHistoryChecks.CompactAndDurable),
    ("optional memory combat cache remains supplementary through compact transport and durable replay", PublicCombatMemoryChecks.CompactAndDurable),
    ("optional memory combat cache terminal allowance keeps freshness source and UUID boundaries", PublicCombatMemoryChecks.TerminalAndBoundaries),
    ("native warband supplementary summaries retain eight players through durable replay and v2 upload", NativeWarbandChecks.RealCollectorDurableAndV2),
    ("native warband whitelist strips private fields and rejects malformed or authoritative claims", NativeWarbandChecks.MinimalPayloadAndGuards),
    ("native warband stale other-game and completed observations cannot supplement live facts", NativeWarbandChecks.InactiveAndStaleCannotSupplement),
    ("coin cap minimal own-view current/final facts survive private durable v2 transport", CoinCapTransportChecks.PrivateDurableAndMinimal),
    ("coin cap owner binding cannot widen to public or another player", CoinCapTransportChecks.OwnershipCannotBecomePublic),
    ("coin cap real collector default plan reaches v2 without legacy economy traces", CoinCapTransportChecks.RealCollectorDefaultPlan),
    ("public history rejects stale, untrusted, spectating, mismatched and malformed identities", PublicCombatHistoryChecks.FreshIdentityBoundaries),
    ("same-game late terminal history includes own death round and excludes later combat", PublicCombatHistoryChecks.TerminalAndElimination),
    ("fresh real games clear public round dedup without inheriting previous UUID", PublicCombatHistoryChecks.NewGameResetsRoundDedup),
    ("completed public history cannot bootstrap an old game or queue unbound facts", PublicCombatHistoryChecks.CompletedHistoryCannotBootstrap),
    ("semantic cursor and selected events roll back together on stale writes", SemanticChecks.Atomic),
    ("semantic event offsets migrate to safe strings and retry immediately", SemanticChecks.OffsetMigration),
    ("latest recruitment state replaces previous rounds only before dispatch within a continuous player scope", CoalescingChecks.LatestAndBoundaries),
    ("live display snapshots compact across rounds while round counters, combat and decision evidence survive", RealtimeChecks.LatestStateAndEvidence),
    ("upgrade compacts only never-dispatched display state and partial log lines do not spin", RealtimeChecks.UpgradeAndPartialLine),
    ("dense multi-round real log changes preserve latest cards without accumulating visual deltas", RealtimeChecks.DenseRecruitment),
    ("SQLite busy preserves parsed evidence through stop and source replacement without rereading", PendingCommitChecks.SqliteBusyAndStoppedSource),
    ("native start and source-close retries retain their original session and cursor through stop", PendingCommitChecks.NativeAndCloseBoundaries),
    ("SQLite full rollback retains one parsed batch and resumes without duplicate combat", PendingCommitChecks.SqliteFullRecovery),
    ("counter coalescing isolates real observer accounts, player accounts and perspectives", CoalescingChecks.CounterScopes),
    ("claim reservation respects disk limits while immutable retries remain read only", CoalescingChecks.ClaimCapacityAndReadOnlyRetry),
    ("local cumulative counters replace stale totals atomically and use compact wire fields", CoalescingChecks.CountersAndRollback),
    ("legacy queued observations and raw diagnostic sequence continuity survive coalescing migration", CoalescingChecks.MigrationAndDiagnosticMode),
    ("identical observable snapshots stay suppressed through in-flight uploads, ACK and reopen", SnapshotDeduplicationChecks.RepeatAndDurability),
    ("snapshot dedup preserves real stats, keyword on/off, entity presence, hand and shop transitions", SnapshotDeduplicationChecks.MeaningfulTransitions),
    ("snapshot dedup preserves completeness and identity boundaries and rolls back atomically", SnapshotDeduplicationChecks.BoundariesAndRollback),
    ("formal settled elimination transport retains rank group and boundary", EliminationSettlementTransportChecks.FormalContract),
    ("membership task rejection preserves account authority and recovers only after a fresh room handshake", NativeTaskBindingChecks.TaskRejectionAndRecovery),
    ("rejected cold-start receivers cannot bootstrap their unopened old active game into a new room", CurrentGameBootstrapChecks.RejectedReceiverBeforeFirstRead),
    ("non-ready handshake presentation preserves queued evidence and its original receiver", NativeHandshakeWaitChecks.QueuedReceiverUnchanged),
    ("handshake waits distinguish room conflict closure early starts and ambiguity without exposing responses", NativeHandshakeWaitChecks.DistinctSafeReasons),
    ("Oracle verification and cooldown guide website pairing without creating a native session or retrying credentials", OracleLoginChecks.VerificationDoesNotCreateSession),
    ("midgame launch backfills only current-match rounds, real combat and final placements without raw cache", CurrentGameBootstrapChecks.CurrentStateOnly),
    ("launch during hero selection binds round zero and preserves observed offers and decisions", CurrentGameBootstrapChecks.HeroSelectionBeforeRecruitment),
    ("midgame launch rejects completed logs and missing stale or conflicting live identities", CurrentGameBootstrapChecks.SafeBoundaries),
    ("midgame bootstrap handles cross-block markers replay noise and split UTF8 tails", CurrentGameBootstrapChecks.ScannerAndPartialTail),
    ("midgame bootstrap anchors the local account and enriches missing remote accounts from live identity", CurrentGameBootstrapChecks.RemoteAccountEnrichment),
    ("current-match semantic backfill obeys newly confirmed subscriptions and compact projection", CurrentGameBootstrapChecks.PlanAtCommit),
    ("formal midgame backfill excludes thousands of unused details before bounded allocation while preserving real outcomes", CurrentGameBootstrapChecks.FormalIrrelevantDetails),
    ("current-match backfill pins its tail and fails closed when identity or source changes", CurrentGameBootstrapChecks.FixedTailAndFreshIdentity),
    ("current-match backfill rejects oversized semantic buffers and scans without raw or partial commits", CurrentGameBootstrapChecks.BoundedBackfill),
    ("repeated current-game parser restarts retain bounded facts and durable sequence under new receiver confirmation", CurrentGameBootstrapChecks.RestartBackfill),
    ("legacy migration, queued same-account recovery and offline logout respect account authorization", NativeChecks.AuthenticationBoundaries),
    ("remember me defaults preserve old sessions while temporary login clears saved account credentials", RememberMeChecks.CompatibilityAndChoices),
    ("split restored GameEntity waits for classification and preserves old interruption evidence", NativeChecks.SplitRestoration),
    ("dense restored definitions stage bounded complete-line prefixes and preserve choices/final state", LargeNativeDefinitionChecks.DenseDefinitionAndApproval),
    ("cold saved CREATE_GAME boundaries resume completed games only with unchanged native connection proof", LargeNativeDefinitionChecks.ColdCompletedBoundary),
    ("saved pending recovery revalidates directory physical identity and staged fingerprints before reading", LargeNativeDefinitionChecks.SavedPendingSourceValidation),
    ("oversized saved native input pauses without cursor advancement or repeated raw reads", LargeNativeDefinitionChecks.OversizedSavedInputPausesWithoutReread),
    ("cold native recovery keeps the backend alive and pauses malformed input before any authority request", LargeNativeDefinitionChecks.HostColdOversizedInputKeepsControlAlive),
    ("invalid collector data stays visible while the backend and IPC remain alive", CollectorFailureChecks.InvalidDataDoesNotExitHost),
    ("pending restored game accepts a late bridge without changing its old receiver queue or cursor", PendingNativeRecoveryChecks.LateBridgePreservesQueueAndCursor),
    ("pending restored recovery rejects stale conflicting spectating identities and different latest starts", PendingNativeRecoveryChecks.IdentityAndStartBoundaries),
    ("pending restored backfill pins the tail preserves aborted definitions and retries or stops cleanly", PendingNativeRecoveryChecks.FixedTailRetryAndCleanup),
    ("fresh pending games cannot inherit restored bootstrap UUIDs or receiver authority", PendingNativeRecoveryChecks.FreshGameIsolation),
    ("normal capture stores no raw replay and fails closed on parser commit loss", NativeChecks.NoRawCacheAndFailClosed),
    ("incomplete staged game survives log replacement without pinning the old source", NativeBoundaryChecks.IncompleteRotation),
    ("pause before native game binding cannot send the new game into the old receiver", NativeBoundaryChecks.PauseBeforeBinding),
    ("new room initial events follow its own subscription in both directions", NativeBoundaryChecks.NewRoomPlan),
    ("unassigned game is dropped without upload and only a fresh game may enter the next receiver", NativeBoundaryChecks.UnassignedGameIsDiscarded),
    ("idle diagnostics stay local while real-game coverage evidence retains sequence and delivery", IdleCoverageChecks.IdleAndScopedEvidence),
    ("upgrade quarantines only known unscoped idle gaps and resumes their exact protocol pause", IdleCoverageChecks.UpgradeBlockedQueue),
};
int failed = 0;
foreach (var test in tests)
{
    try { await test.Run(); Console.WriteLine("PASS " + test.Name); }
    catch (Exception ex) { failed++; Console.Error.WriteLine("FAIL " + test.Name + "\n" + ex); }
}
Console.WriteLine($"{tests.Length - failed}/{tests.Length} reliability tests passed.");
return failed == 0 ? 0 : 1;

static async Task WebsiteOrigin()
{
    Equal("http://127.0.0.1:4175", CollectorApi.NormalizeServerUrl(" http://127.0.0.1:4175/live-test.html?code=fixture#setup "));
    Equal("https://zoo.example", CollectorApi.NormalizeServerUrl("https://zoo.example/rooms/test"));
    Throws<ArgumentException>(() => CollectorApi.NormalizeServerUrl("http://zoo.example/rooms/test"));
    Throws<ArgumentException>(() => CollectorApi.NormalizeServerUrl("https://user:password@zoo.example/"));
    using var f = new Fixture();
    using (var spool = new SpoolStore(f.Options)) spool.SetSetting("serverUrl", "http://127.0.0.1:4175/live-test.html");
    using var handler = new Handler(request =>
    {
        Equal("http://127.0.0.1:4175/ingest/v2/pairings", request.RequestUri!.AbsoluteUri);
        return Task.FromResult(Json(AgentJson.Element(new { pairingId = "fixture", code = "ABC123", deviceToken = "fixture-poll-token-12345678901234567890", expiresAt = DateTimeOffset.UtcNow.AddMinutes(10).ToUnixTimeMilliseconds() })));
    });
    await using (var host = new AgentHost(f.Options, new MemoryCredentials(null), handler))
    {
        Equal("http://127.0.0.1:4175", (await host.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetProperty("serverUrl").GetString());
        Equal("ABC123", (await host.ExecuteAsync("pair", AgentJson.Element(new { deviceName = "Origin fixture" }))).GetProperty("userCode").GetString());
        var configured = await host.ExecuteAsync("configure", AgentJson.Element(new { serverUrl = "http://127.0.0.1:4175/live-test.html?code=fixture" }));
        Equal("http://127.0.0.1:4175", configured.GetProperty("serverUrl").GetString());
        Equal(false, configured.GetProperty("captureEnabled").GetBoolean());
    }
    using var persisted = new SpoolStore(f.Options);
    Equal("http://127.0.0.1:4175", persisted.GetSetting("serverUrl"));

    using var bound = new Fixture();
    await using var authorizedHost = new AgentHost(bound.Options with { ServerUrl = "https://zoo.example/old-room" }, new MemoryCredentials(Credential()));
    var sameOrigin = await authorizedHost.ExecuteAsync("configure", AgentJson.Element(new { serverUrl = "https://zoo.example/live-test.html?code=fixture" }));
    Equal("https://zoo.example", sameOrigin.GetProperty("serverUrl").GetString());
    foreach (var changed in new[] { "https://another.example", "https://zoo.example:444" })
        await ThrowsAsync<InvalidOperationException>(() => authorizedHost.ExecuteAsync("configure", AgentJson.Element(new { serverUrl = changed })));
    await ThrowsAsync<ArgumentException>(() => authorizedHost.ExecuteAsync("configure", AgentJson.Element(new { serverUrl = "http://zoo.example" })));
    Equal("https://zoo.example", (await authorizedHost.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetProperty("serverUrl").GetString());
}

static Task Durability()
{
    using var fixture = new Fixture(); string epoch; byte[] raw = RandomNumberGenerator.GetBytes(262144);
    using (var spool = new SpoolStore(fixture.Options))
    {
        var source = spool.OpenSource("power", "power-log", "win:test", "0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", 0, "from_start"); epoch = source.SourceEpoch;
        var frame = spool.AppendFrame(source, raw); Equal(262144, frame.Metadata.RawByteCount); Bytes(raw, Inflate(frame.Payload));
        using var db = new SqliteConnection($"Data Source={Path.Combine(fixture.Directory, "spool", "spool.db")};Pooling=False"); db.Open(); using var command = db.CreateCommand(); command.CommandText = "PRAGMA journal_mode"; Equal("wal", command.ExecuteScalar());
        command.CommandText = "PRAGMA synchronous"; Equal(2L, command.ExecuteScalar());
    }
    using (var spool = new SpoolStore(fixture.Options))
    {
        Equal(epoch, spool.GetSources().Single().SourceEpoch); Equal(262144L, spool.GetSources().Single().SpooledOffset);
        Equal(2L, spool.GetSources().Single().NextFrameSeq); Bytes(raw, Inflate(spool.NextFrame()!.Payload));
        Equal(Convert.ToHexStringLower(SHA256.HashData(raw)), spool.NextFrame()!.Metadata.RawSha256);
        Throws<ArgumentOutOfRangeException>(() => spool.AppendFrame(spool.GetSources().Single(), new byte[262145]));
    }
    return Task.CompletedTask;
}
static Task AtomicRollback()
{
    using var f = new Fixture(); using var s = new SpoolStore(f.Options);
    var source = s.OpenSource("power", "power-log", "win:test", EmptyFingerprint(), 0, "from_start");
    s.AppendFrame(source, "first"u8); ThrowsAny(() => s.AppendFrame(source, "again"u8));
    Equal(1, s.Pending().Frames); Equal(5L, s.GetSources().Single().SpooledOffset); Equal("first", Encoding.UTF8.GetString(Inflate(s.NextFrame()!.Payload)));
    return Task.CompletedTask;
}
static Task Rotation()
{
    using var f = new Fixture(); string path = f.PowerFile("old"); using var s = new SpoolStore(f.Options); using var c = new SourceCollector(s, f.Options);
    c.Tick(f.Directory); var old = s.GetSources().Single();
    File.Move(path, path + ".old"); File.AppendAllText(path + ".old", " tail"); File.WriteAllText(path, "new");
    c.Tick(f.Directory); c.Tick(f.Directory);
    var sources = s.GetSources(); Equal(2, sources.Length); Equal("closed", sources[0].Status); Equal(8L, sources[0].SpooledOffset); Equal(3L, sources[1].SpooledOffset);
    if (sources[0].FileIdentity == sources[1].FileIdentity) throw new Exception("Replacement reused file identity.");
    using var first = new FileStream(path + ".old", FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
    Equal(old.FileIdentity, WindowsFileIdentity.Read(first)); return Task.CompletedTask;
}
static Task StopResume()
{
    using var f = new Fixture(); string path = f.PowerFile("abc"); string epoch;
    using (var s = new SpoolStore(f.Options))
    using (var c = new SourceCollector(s, f.Options))
    {
        c.Tick(f.Directory); epoch = s.GetSources().Single().SourceEpoch; c.Stop(); File.AppendAllText(path, "def"); c.Tick(f.Directory);
        Equal(1, s.GetSources().Length); Equal(epoch, s.GetSources().Single().SourceEpoch); Equal(6L, s.Pending().Bytes);
    }
    File.AppendAllText(path, "ghi");
    using (var s = new SpoolStore(f.Options)) using (var c = new SourceCollector(s, f.Options))
    { c.Tick(f.Directory); Equal(epoch, s.GetSources().Single().SourceEpoch); Equal(9L, s.Pending().Bytes); Equal(3, s.Pending().Frames); }
    return Task.CompletedTask;
}
static Task FromNow()
{
    using var f = new Fixture(); string path = f.PowerFile("private old game\n");
    var options = f.Options with { StartFromEnd = true };
    using var s = new SpoolStore(options); using var c = new SourceCollector(s, options);
    s.BindCapture(new DeviceCredential("first-token", "first-capture", "test-epoch", "profile"));
    c.Tick(f.Directory);
    var first = s.NextFrame()!; Equal("\n", Encoding.UTF8.GetString(Inflate(first.Payload)));
    File.AppendAllText(path, "CREATE_GAME new match\n"); c.Tick(f.Directory);
    var source = s.GetSources().Single(); Equal(new FileInfo(path).Length, source.SpooledOffset);
    File.Move(path, path + ".old"); File.WriteAllText(path, "CREATE_GAME later session\n");
    c.Tick(f.Directory); c.Tick(f.Directory);
    var later = s.GetSources().Single(x => x.Status == "open"); Equal(0L, later.InitialOffset);
    return Task.CompletedTask;
}
static Task FromNowSwitch()
{
    using var f = new Fixture(); string path = f.PowerFile("first private\n");
    var options = f.Options with { StartFromEnd = true };
    using var s = new SpoolStore(options); using var c = new SourceCollector(s, options);
    s.BindCapture(new DeviceCredential("first-token", "first-capture", "test-epoch", "profile"));
    c.Tick(f.Directory);
    while (s.NextFrame() is StoredFrame frame) s.AcceptFrame(frame, FrameReceipt(frame.Metadata, "test-epoch"));
    while (s.NextObservation() is StoredObservation observation) s.AcceptObservation(observation, ObservationReceipt(observation, "test-epoch"));
    c.Stop(); File.AppendAllText(path, "CREATE_GAME unselected old match\n");
    s.BindCapture(new DeviceCredential("next-token", "next-capture", "test-epoch", "profile"));
    c.Tick(f.Directory);
    Equal(new FileInfo(path).Length - 1, s.GetSources().Single(x => x.Status == "open").InitialOffset);
    Equal("\n", Encoding.UTF8.GetString(Inflate(s.NextFrame()!.Payload)));
    Equal("true", s.GetSetting("startFromEnd"));
    return Task.CompletedTask;
}
static Task Truncation()
{
    using var f = new Fixture(); string path = f.PowerFile(new string('x', 10000)); using var s = new SpoolStore(f.Options); using var c = new SourceCollector(s, f.Options);
    c.Tick(f.Directory); File.WriteAllText(path, "new"); c.Tick(f.Directory);
    Equal(2, s.GetSources().Length); Equal("closed", s.GetSources()[0].Status);
    var observations = new List<Observation>();
    while (s.NextObservation() is StoredObservation o) { observations.Add(o.Metadata); s.AcceptObservation(o, ObservationReceipt(o, "epoch")); }
    var gap = observations.Single(o => o.Kind == "source_gap"); Equal("2", gap.Payload.GetProperty("nextFrameSeq").GetString()); True(gap.Payload.GetProperty("unknownTail").GetBoolean());
    // Same-size rewrite at the saved cursor is also detected, even if the initial prefix is unchanged.
    c.Stop(); File.WriteAllText(path, "NEW"); c.Tick(f.Directory); Equal(3, s.GetSources().Length); return Task.CompletedTask;
}
static Task CurrentSession()
{
    using var f = new Fixture(); string old = Path.Combine(f.Directory, "Hearthstone_2026_01_01"), current = Path.Combine(f.Directory, "Hearthstone_2026_10_15");
    Directory.CreateDirectory(old); Directory.CreateDirectory(current); File.WriteAllText(Path.Combine(old, "Power.log"), "secret-history");
    File.WriteAllBytes(Path.Combine(current, "Power.log"), new byte[200]); Directory.CreateDirectory(Path.Combine(old, "deep")); File.WriteAllText(Path.Combine(old, "deep", "Power.log"), "never");
    var options = f.Options with { CandidatePrefixBytes = 64 }; using var s = new SpoolStore(options); using var c = new SourceCollector(s, options); c.Tick(f.Directory);
    var source = s.GetSources().Single(); Equal(Path.Combine(current, "Power.log"), source.Path); Equal(136L, source.InitialOffset); Equal(64L, s.Pending().Bytes);
    Equal("partial", s.NextObservation()!.Metadata.Payload.GetProperty("initialCoverage").GetString()); return Task.CompletedTask;
}
static Task Capacity()
{
    using var f = new Fixture(); var options = f.Options with { HardLimitBytes = 2 * 1024 * 1024, ControlReserveBytes = 256 * 1024, MinimumFreeDiskBytes = 0 };
    using var s = new SpoolStore(options); var source = s.OpenSource("power", "power-log", "id", EmptyFingerprint(), 0, "from_start"); byte[] raw = RandomNumberGenerator.GetBytes(262144); int committed = 0;
    for (int i = 0; i < 30; i++)
    { try { s.AppendFrame(source, raw); committed++; source = s.GetSources().Single(); } catch (Exception ex) when (ex is SpoolCapacityException or SqliteException) { break; } }
    True(committed > 0 && committed < 30); Equal(committed, s.Pending().Frames); True(s.DiskBytes <= options.HardLimitBytes); long offset = source.SpooledOffset;
    s.AddObservation("source_gap", new { sourceEpoch = source.SourceEpoch, offsetStart = offset.ToString(), offsetEnd = offset.ToString(), nextFrameSeq = source.NextFrameSeq.ToString(), unknownTail = true, reason = "test" }); True(s.DiskBytes <= options.HardLimitBytes); Equal(offset, s.GetSources().Single().SpooledOffset);
    return Task.CompletedTask;
}
#if LEGACY_COLLECTOR_V1
static async Task LostAck()
{
    using var f = new Fixture(); var auth = Credential(); using var s = new SpoolStore(f.Options); s.BindCapture(auth); var source = s.OpenSource("power", "power-log", "id", EmptyFingerprint(), 0, "from_start"); byte[] raw = Encoding.UTF8.GetBytes("半行无换行" + new string('z', 4000)); s.AppendFrame(source, raw);
    int frameCalls = 0; var seen = new List<FrameMetadata>();
    using var handler = new Handler(async request =>
    {
        if (request.RequestUri!.AbsolutePath.EndsWith("observations", StringComparison.Ordinal)) { var observation = JsonSerializer.Deserialize<Observation>(await request.Content!.ReadAsStringAsync(), AgentJson.Options)!; return Json(AgentJson.Element(new { status = "accepted", receiptId = "obs", observationId = observation.ObservationId, controlSeq = observation.ControlSeq, serverRecoveryEpoch = "epoch" })); }
        var parts = ((MultipartFormDataContent)request.Content!).ToArray(); var m = JsonSerializer.Deserialize<FrameMetadata>(await parts[0].ReadAsStringAsync(), AgentJson.Options)!; Bytes(raw, Inflate(await parts[1].ReadAsByteArrayAsync())); seen.Add(m); frameCalls++;
        if (frameCalls == 1) throw new HttpRequestException("response lost after server commit");
        return Json(FrameReceipt(m, "epoch", "duplicate"));
    });
    using var api = new CollectorApi("http://localhost:4180", handler); var upload = new UploadWorker(s, api, () => auth, true);
    True(await upload.TickAsync()); True(!await upload.TickAsync()); Equal(1, s.Pending().Frames); var frame = s.NextFrame()!; s.RetryFrame(frame.Id, frame.Attempts, DateTimeOffset.MinValue);
    True(await upload.TickAsync()); Equal(0, s.Pending().Frames); Equal(seen[0], seen[1]); Equal((long)raw.Length, s.GetSources().Single().RawAcceptedOffset);
}
static async Task RejectedAck()
{
    using var f = new Fixture(); var auth = Credential(); using var s = new SpoolStore(f.Options); s.BindCapture(auth); var source = s.OpenSource("power", "power-log", "id", EmptyFingerprint(), 0, "from_start"); var frame = s.AppendFrame(source, "bytes"u8); var obs = s.NextObservation()!; s.AcceptObservation(obs, ObservationReceipt(obs, "epoch"));
    var bad = FrameReceipt(frame.Metadata with { RawSha256 = new string('0', 64) }, "epoch"); Throws<InvalidDataException>(() => s.AcceptFrame(frame, bad)); Equal(1, s.Pending().Frames);
    using var handler = new Handler(_ => Task.FromResult(Json(AgentJson.Element(new { error = "unauthorized" }), HttpStatusCode.Unauthorized))); using var api = new CollectorApi("http://localhost:4180", handler); var upload = new UploadWorker(s, api, () => auth, true); True(!await upload.TickAsync()); Equal(1, s.Pending().Frames);
    True(s.GetSetting("uploadPausedReason")!.StartsWith("authorization_required", StringComparison.Ordinal)); s.SetSetting("uploadPausedReason", "");
    s.RetryFrame(frame.Id, 1, DateTimeOffset.MinValue);
    using var recoveryHandler = new Handler(_ => Task.FromResult(Json(FrameReceipt(frame.Metadata, "restored-server")))); using var recoveryApi = new CollectorApi("http://localhost:4180", recoveryHandler); var recovering = new UploadWorker(s, recoveryApi, () => auth, true); True(!await recovering.TickAsync()); Equal("true", s.GetSetting("recoveryRequired")); Equal(1, s.Pending().Frames); True(!await recovering.TickAsync());
}
#endif
static async Task Ipc()
{
    using var f = new Fixture(); f.PowerFile("authorized bytes"); await using var host = new AgentHost(f.Options with { DiagnosticRaw = true }, new MemoryCredentials());
    Throws<InvalidOperationException>(() => new AgentHost(f.Options, new MemoryCredentials()));
    using var ct = new CancellationTokenSource(TimeSpan.FromSeconds(10)); Task run = host.RunAsync(ct.Token); var client = new AgentIpcClient(f.Directory);
    var status = await client.SendAsync("getStatus", ct: ct.Token); True(!status.GetProperty("captureEnabled").GetBoolean()); Equal(0, status.GetProperty("pendingFrames").GetInt32());
    await ThrowsAsync<AgentIpcException>(() => client.SendAsync("start", new { }, ct.Token));
    await client.SendAsync("start", new { authorized = true }, ct.Token); await host.TickAsync(ct.Token);
    status = await client.SendAsync("getStatus", ct: ct.Token); True(status.GetProperty("captureEnabled").GetBoolean()); True(status.GetProperty("pendingFrames").GetInt32() > 0);
    await client.SendAsync("stop", ct: ct.Token); status = await client.SendAsync("getStatus", ct: ct.Token); True(!status.GetProperty("captureEnabled").GetBoolean());
    host.Shutdown.Cancel(); await run;
}
static Task Dpapi()
{
    using var f = new Fixture(); var credential = Credential(); var store = new DpapiCredentialStore(f.Directory); store.Save(credential); Equal(credential, store.Load());
    True(!Encoding.UTF8.GetString(File.ReadAllBytes(Path.Combine(f.Directory, "device.dpapi"))).Contains(credential.DeviceToken, StringComparison.Ordinal)); return Task.CompletedTask;
}
static async Task Commands()
{
    using var f = new Fixture(); string commandId = Guid.NewGuid().ToString();
    var args = AgentJson.Element(new { roomId = "room", commandId, taskId = "task", actionRevision = "1", payload = new { target = "a" } });
    using var handler = new Handler(_ => throw new HttpRequestException("offline"));
    await using (var host = new AgentHost(f.Options, new MemoryCredentials(Credential()), handler))
    { var result = await host.ExecuteAsync("submitCommand", args); Equal("unknown", result.GetProperty("status").GetString()); }
    using (var spool = new SpoolStore(f.Options))
    {
        Equal(args.GetRawText(), spool.CommandArguments(commandId)!.Value.GetRawText()); Equal(1, spool.PendingCommands().Length);
        spool.SaveCommandResult(commandId, AgentJson.Element(new { commandId, status = "accepted" })); Equal(1, spool.PendingCommands().Length);
        spool.SaveCommandResult(commandId, AgentJson.Element(new { commandId, status = "effective" })); Equal(0, spool.PendingCommands().Length);
        Throws<InvalidOperationException>(() => spool.SaveCommand(commandId, AgentJson.Element(new { commandId, payload = "changed" })));
    }
}
static Task CaptureSwitch()
{
    using var f = new Fixture(); string path = f.PowerFile("abc"); using var s = new SpoolStore(f.Options); s.BindCapture(Credential()); using var collector = new SourceCollector(s, f.Options); collector.Tick(f.Directory); collector.Stop(); var frame = s.NextFrame()!;
    var next = Credential() with { CaptureId = "capture-2" }; Throws<InvalidOperationException>(() => s.BindCapture(next));
    var observation = s.NextObservation()!; s.AcceptObservation(observation, ObservationReceipt(observation, "epoch")); s.AcceptFrame(frame, FrameReceipt(frame.Metadata, "epoch")); s.BindCapture(next);
    Equal("capture-2", s.CaptureId); Equal("archived", s.GetSources().Single().Status); Equal(3L, s.GetSources().Single().SpooledOffset); Equal("1", s.GetSetting("controlSeq"));
    File.AppendAllText(path, "def"); collector.Tick(f.Directory);
    var opened = s.NextObservation()!.Metadata; Equal("source_opened", opened.Kind); Equal("1", opened.ControlSeq); Equal("1", opened.Payload.GetProperty("firstFrameSeq").GetString()); Equal("3", opened.Payload.GetProperty("initialOffset").GetString());
    var newFrame = s.NextFrame()!; Equal("capture-2", newFrame.Metadata.CaptureId); Equal("1", newFrame.Metadata.FrameSeq); Equal("def", Encoding.UTF8.GetString(Inflate(newFrame.Payload))); Equal(3L, s.Pending().Bytes);
    return Task.CompletedTask;
}
static Task LogConfig()
{
    using var f = new Fixture(); string path = Path.Combine(f.Directory, "log.config"); string original = "[Other]\r\nSetting=Keep\r\n[Power]\r\nLogLevel=0\r\nComment=Keep\r\n"; File.WriteAllText(path, original);
    var result = AgentJson.Element(LogConfiguration.Enable(path)); string backup = result.GetProperty("backupPath").GetString()!; Equal(original, File.ReadAllText(backup));
    string updated = File.ReadAllText(path); True(updated.Contains("Setting=Keep", StringComparison.Ordinal)); True(updated.Contains("Comment=Keep", StringComparison.Ordinal)); True(AgentJson.Element(LogConfiguration.Check(path)).GetProperty("enabled").GetBoolean());
    True(result.GetProperty("restartRequired").GetBoolean()); return Task.CompletedTask;
}
static async Task HardKill()
{
    using var f = new Fixture();
    var start = new ProcessStartInfo("dotnet") { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
    start.ArgumentList.Add(typeof(Fixture).Assembly.Location); start.ArgumentList.Add("--child-spool"); start.ArgumentList.Add(f.Directory);
    using var child = Process.Start(start) ?? throw new Exception("Could not start crash fixture.");
    try { Equal("READY", await child.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(10))); }
    finally { if (!child.HasExited) child.Kill(true); await child.WaitForExitAsync(); }
    using var s = new SpoolStore(f.Options); Equal(26L, s.GetSources().Single().SpooledOffset); Equal("child-committed-byte-range", Encoding.UTF8.GetString(Inflate(s.NextFrame()!.Payload)));
    using var collector = new SourceCollector(s, f.Options); collector.Tick(f.Directory); Equal("closed", s.GetSources().Single().Status);
    var observations = new List<Observation>(); while (s.NextObservation() is StoredObservation o) { observations.Add(o.Metadata); s.AcceptObservation(o, ObservationReceipt(o, "epoch")); }
    True(observations.Any(o => o.Kind == "source_gap" && o.Payload.GetProperty("reason").GetString() == "source_missing_after_restart"));
}
static async Task SlowUpload()
{
    using var f = new Fixture(); f.PowerFile("bytes");
    var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
    var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
    using var handler = new Handler(async request =>
    {
        var o = JsonSerializer.Deserialize<Observation>(await request.Content!.ReadAsStringAsync(), AgentJson.Options)!;
        entered.SetResult(); await release.Task;
        return Json(AgentJson.Element(new { status = "accepted", receiptId = "obs", observationId = o.ObservationId, controlSeq = o.ControlSeq, serverRecoveryEpoch = "epoch" }));
    });
    await using var host = new AgentHost(f.Options with { DiagnosticRaw = true }, new MemoryCredentials(Credential()), handler);
    await host.ExecuteAsync("start", AgentJson.Element(new { authorized = true })); Task tick = host.TickAsync();
    try
    {
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(2));
        var stopped = await host.ExecuteAsync("stop", AgentJson.Element(new { })).WaitAsync(TimeSpan.FromSeconds(1));
        True(!stopped.GetProperty("captureEnabled").GetBoolean()); True(!tick.IsCompleted);
    }
    finally { release.TrySetResult(); await tick; }
}

static async Task ResetLocal()
{
    using var f = new Fixture();
    f.PowerFile("bytes");
    var credentials = new MemoryCredentials(Credential());
    using var handler = new Handler(_ => throw new HttpRequestException("offline"));
    await using var host = new AgentHost(f.Options with { DiagnosticRaw = true }, credentials, handler);
    await host.ExecuteAsync("start", AgentJson.Element(new { authorized = true }));
    await host.TickAsync();
    await host.ExecuteAsync("stop", AgentJson.Element(new { }));
    var before = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
    True(before.GetProperty("pendingFrames").GetInt32() > 0);
    await ThrowsAsync<InvalidOperationException>(() => host.ExecuteAsync("resetLocal", AgentJson.Element(new { })));
    var after = await host.ExecuteAsync("resetLocal", AgentJson.Element(new { confirmed = true }));
    True(!after.GetProperty("captureEnabled").GetBoolean());
    Equal("unpaired", after.GetProperty("pairingState").GetString());
    Equal(0, after.GetProperty("pendingFrames").GetInt32());
    Equal(null, credentials.Load());
    using var spool = new SpoolStore(f.Options);
    True(spool.CaptureId.StartsWith("local_", StringComparison.Ordinal));
    Equal(0, spool.GetSources().Length);
}

static string EmptyFingerprint() => "0:" + Convert.ToHexStringLower(SHA256.HashData(Array.Empty<byte>()));
static DeviceCredential Credential() => new("secret-device-token-unique", "capture-1", "epoch", "sha256:profile");
static JsonElement ObservationReceipt(StoredObservation o, string epoch) => AgentJson.Element(new { status = "accepted", receiptId = "receipt-" + o.Id, observationId = o.Metadata.ObservationId, controlSeq = o.Metadata.ControlSeq, serverRecoveryEpoch = epoch });
static JsonElement FrameReceipt(FrameMetadata m, string epoch, string status = "accepted") => AgentJson.Element(new { status, receiptId = "receipt-" + m.FrameSeq, captureId = m.CaptureId, sourceEpoch = m.SourceEpoch, frameSeq = m.FrameSeq, offsetStart = m.OffsetStart, offsetEnd = m.OffsetEnd, rawSha256 = m.RawSha256, deliverySettledThrough = new { frameSeq = m.FrameSeq, offset = m.OffsetEnd }, rawAcceptedThrough = new { frameSeq = m.FrameSeq, offset = m.OffsetEnd }, serverRecoveryEpoch = epoch });
static HttpResponseMessage Json(JsonElement json, HttpStatusCode status = HttpStatusCode.OK) => new(status) { Content = new StringContent(json.GetRawText(), Encoding.UTF8, "application/json") };
static byte[] Inflate(byte[] compressed) { using var input = new MemoryStream(compressed); using var gzip = new GZipStream(input, CompressionMode.Decompress); using var output = new MemoryStream(); gzip.CopyTo(output); return output.ToArray(); }
static void True(bool value) { if (!value) throw new Exception("Expected true."); }
static void Equal<T>(T expected, T actual) { if (!Equals(expected, actual)) throw new Exception($"Expected {expected}; actual {actual}."); }
static void Bytes(byte[] expected, byte[] actual) { if (!expected.AsSpan().SequenceEqual(actual)) throw new Exception("Byte payload mismatch."); }
static void Throws<T>(Action action) where T : Exception { try { action(); } catch (T) { return; } throw new Exception("Expected " + typeof(T).Name); }
static void ThrowsAny(Action action) { try { action(); } catch { return; } throw new Exception("Expected operation to fail."); }
static async Task ThrowsAsync<T>(Func<Task> action) where T : Exception { try { await action(); } catch (T) { return; } throw new Exception("Expected " + typeof(T).Name); }

sealed class Fixture : IDisposable
{
    public string Directory { get; } = Path.Combine(AppContext.BaseDirectory, "fixtures", Guid.NewGuid().ToString("N"));
    public AgentOptions Options => new() { DataDirectory = Directory, LogDirectory = Directory, PollInterval = TimeSpan.FromMilliseconds(20), PersistSemanticJournal = true };
    public Fixture() => System.IO.Directory.CreateDirectory(Directory);
    public string PowerFile(string text) { string path = Path.Combine(Directory, "Power.log"); File.WriteAllText(path, text); return path; }
    public void Dispose() { try { System.IO.Directory.Delete(Directory, true); } catch (IOException) { } }
}
sealed class Handler(Func<HttpRequestMessage, Task<HttpResponseMessage>> respond) : HttpMessageHandler
{ protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => respond(request); }
sealed class MemoryCredentials(DeviceCredential? initial = null) : ICredentialStore, IResettableCredentialStore
{ private DeviceCredential? value = initial; public DeviceCredential? Load() => value; public void Save(DeviceCredential credential) => value = credential; public void Clear() => value = null; }
