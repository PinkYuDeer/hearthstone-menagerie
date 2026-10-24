using System.Reflection;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class LargeNativeDefinitionChecks
{
    // [x] Dense restored snapshots yield a bounded complete-line handshake batch.
    // [x] Approval owns cursor/facts atomically; unapproved reads preserve old queue.
    // [x] Selected cards and final outcome survive the untouched read-block suffix.
    // [x] A cold saved CREATE_GAME resumes after COMPLETE only with file/connection proof.
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Line(string text) => "D 12:10:00.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Opening => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"))
        .Split("D 12:00:00.0000080", StringSplitOptions.None)[0].Replace("12:00:00.", "12:10:00.")
        .Replace("tag=TURN value=0", "tag=TURN value=5");
    private static string Choice => "D 12:10:01.0000001 GameState.DebugPrintEntityChoices() - id=7 Player=同名#1111 TaskList=1 ChoiceType=GENERAL CountMin=1 CountMax=1\n"
        + "D 12:10:01.0000001 GameState.DebugPrintEntityChoices() - Source=[entityName=饰品 id=200 zone=SETASIDE zonePos=0 cardId=BG30_Trinket_1st player=1]\n"
        + "D 12:10:01.0000001 GameState.DebugPrintEntityChoices() - Entities[0]=[entityName=饰品 id=201 zone=SETASIDE zonePos=0 cardId=BG30_MagicItem_847 player=1]\n"
        + "D 12:10:01.0000001 GameState.DebugPrintEntitiesChosen() - id=7 Player=同名#1111 EntitiesCount=1\n"
        + "D 12:10:01.0000001 GameState.DebugPrintEntitiesChosen() - Entities[0]=[entityName=饰品 id=201 zone=SETASIDE zonePos=0 cardId=BG30_MagicItem_847 player=1]\n";
    private static string End => Line("TAG_CHANGE Entity=2 tag=PLAYSTATE value=WON")
        + Line("TAG_CHANGE Entity=4 tag=PLAYER_LEADERBOARD_PLACE value=1")
        + Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
    private static string Restored => Opening + string.Concat(Enumerable.Repeat(Line("tag=X value=1"), 4000)) + Choice + End;
    private static string Queue(SpoolStore store) => JsonSerializer.Serialize(store.NextObservations(true, 64).Select(row => row.Metadata), AgentJson.Options);
    private static void Drain(SpoolStore store, List<JsonElement> events)
    {
        var rows = store.NextObservations(true, 64);
        foreach (var row in rows) events.Add(row.Metadata.Payload.GetProperty("event").Clone());
        if (rows.Length > 0) store.AcceptObservations(rows, rows.Select(row => AgentJson.Element(new { status="accepted", receiptId="offline-fixture", observationId=row.Metadata.ObservationId, controlSeq=row.Metadata.ControlSeq })).ToArray());
    }
    private static void Finish(LocalSemanticCollector collector, SpoolStore store, Fixture fixture, string path, List<JsonElement> events)
    {
        for (int tick=0;tick<3000;tick++)
        {
            collector.Tick(fixture.Directory);
            if (collector.PendingGameSessionId is string session) collector.CommitNativeSession(session);
            Drain(store, events);
            if (collector.CaughtUp) break;
        }
        Require(collector.CaughtUp && !collector.CurrentStatus.Active && collector.CurrentStatus.Phase=="complete"
            && store.SemanticSources().Last(s=>s.Path==path).Offset==new FileInfo(path).Length, "Restored suffix did not reach its final committed boundary.");
        Require(events.Any(e=>e.GetProperty("kind").GetString()=="selection_picked" && e.GetProperty("data").GetProperty("selected").EnumerateArray()
            .Any(card=>card.GetProperty("cardId").GetString()=="BG30_MagicItem_847")), "Native staging skipped the confirmed choice after its read-block cut.");
        Require(events.Count(e=>e.GetProperty("kind").GetString()=="game_ended")==1, "Final state was lost or duplicated.");
        Require(store.SemanticJournal().Length==0 && store.NextFrame() is null, "Bounded native recovery persisted raw input.");
    }

    public static Task DenseDefinitionAndApproval()
    {
        using var fixture=new Fixture(); string path=fixture.PowerFile(Restored);
        var options=fixture.Options with {FixtureInput=path,PersistSemanticJournal=false,FrameBytes=256*1024};
        using var store=new SpoolStore(options);
        store.CommitSemantic(null,null,[],[new("old-immutable",0,"game_started","old-session",null,"unknown",DateTimeOffset.UtcNow,null,"old-source",0,false,new {identityPending=true})]);
        string original=Queue(store);
        using var collector=new LocalSemanticCollector(store,options);collector.EnableNativeRouting("old-session");
        collector.ApplyCapturePlan(AgentJson.Element(new {schemaVersion=1,mode="test",eventKinds=new[]{"selection_snapshot","selection_picked"}}));
        collector.Tick(fixture.Directory);
        string candidate=collector.PendingGameSessionId ?? throw new Exception("Dense restored GameEntity never reached its handshake.");
        Require(collector.PendingRestoredSnapshot && store.SemanticSources().Single().Offset==0 && Queue(store)==original,
            "Unapproved dense input advanced its durable cursor or changed the old receiver queue.");
        var pending=typeof(LocalSemanticCollector).GetField("nativePending",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(collector)!;
        var inputs=(List<SemanticJournalEntry>)pending.GetType().GetProperty("Inputs")!.GetValue(pending)!;
        var after=(SemanticSourceState)pending.GetType().GetProperty("After")!.GetValue(pending)!;
        Require(inputs.Sum(e=>(long)e.Payload.Length)<1024*1024 && after.Offset>0 && after.Offset<256*1024 && after.PendingLine.Length==0,
            "Dense native staging did not yield below its existing budget at a complete line.");
        long lines=collector.CurrentStatus.Lines;collector.Tick(fixture.Directory);
        Require(collector.CurrentStatus.Lines==lines && Queue(store)==original,"Waiting for authority parsed or committed the untouched suffix.");
        collector.CommitNativeSession(candidate);
        Require(store.SemanticSources().Single().Offset==after.Offset && collector.BoundNativeSessionId==candidate,
            "Approved bounded prefix did not atomically own its cursor and receiver.");
        var events=new List<JsonElement>();Drain(store,events);Finish(collector,store,fixture,path,events);return Task.CompletedTask;
    }

    public static Task ColdCompletedBoundary()
    {
        foreach(string boundary in new[]{"valid","missing-proof","wrong-file","wrong-prefix","wrong-cursor","mid-line","renamed","renamed-wrong-file","renamed-with-new-live","explicit-stop-reopen","explicit-stop-renamed","explicit-stop-renamed-with-new-live"})
        {
            bool validProof=boundary!="missing-proof";
            using var fixture=new Fixture();string prefix="D 11:59:00.0000001 harmless prior source line\n";
            string path=fixture.PowerFile(prefix+Restored);
            File.WriteAllText(Path.Combine(fixture.Directory,"GameNetLogger.log"),
                "I 11:59:59.0000000 Network.GotoGameServe() - address= 192.0.2.45:3724, game=5842, client=987654321, spectateKey=fixture reconnecting=False\n"
                + (validProof?"I 12:09:59.0000000 Network.GotoGameServe() - address= 192.0.2.45:3724, game=5842, client=987654321, spectateKey=fixture reconnecting=True\n":""));
            var options=fixture.Options with {PersistSemanticJournal=false,FrameBytes=256*1024};using var store=new SpoolStore(options);
            string savedEpoch;
            using(var input=File.OpenRead(path))
            {
                var saved=store.OpenSemanticSource(path,"power-log",boundary=="wrong-file"?"different-file":WindowsFileIdentity.Read(input),
                    boundary=="wrong-prefix"?"4096:incorrect":WindowsFileIdentity.Fingerprint(input),Encoding.UTF8.GetByteCount(prefix)+(boundary=="mid-line"?1:0),false);
                savedEpoch=saved.Epoch;
                if(boundary=="wrong-cursor") store.CommitSemantic(saved,saved with {CursorFingerprint="4096:incorrect"},[],[]);
            }
            if(boundary.Contains("renamed",StringComparison.Ordinal))
            {
                File.Move(path,Path.Combine(fixture.Directory,"Power_old.log"));
                File.WriteAllText(Path.Combine(fixture.Directory,"Zone.log"),"");
                if(boundary=="renamed-wrong-file")
                { string old=Path.Combine(fixture.Directory,"Power_old.log");File.Move(old,old+".unavailable");File.WriteAllText(old,prefix+Restored); }
                if(boundary.EndsWith("with-new-live",StringComparison.Ordinal)) File.WriteAllText(path,"D 12:11:00.0000001 new live source\n");
            }
            store.SetSetting("nativeGameSessionId","original-receiver");
            if(boundary.StartsWith("explicit-stop",StringComparison.Ordinal))
            {
                using var stopped=new LocalSemanticCollector(store,options,currentGameIdentity:()=>null);stopped.EnableNativeRouting("original-receiver");stopped.Stop();
            }
            string before=Queue(store);long cursor=store.SemanticSources().Single().Offset;
            using var collector=new LocalSemanticCollector(store,options,currentGameIdentity:()=>null);collector.EnableNativeRouting("original-receiver");
            collector.ApplyCapturePlan(AgentJson.Element(new {schemaVersion=1,mode="test",eventKinds=new[]{"selection_snapshot","selection_picked"}}));
            for(int i=0;i<1000 && collector.PendingGameSessionId is null;i++)
            {
                bool progressing=collector.RefreshPendingNativeRecovery(fixture.Directory);
                if(!progressing && collector.PendingGameSessionId is null) break;
            }
            if(boundary is not ("valid" or "renamed" or "renamed-with-new-live"))
            {
                Require(collector.PendingGameSessionId is null && Queue(store)==before && store.SemanticSources().Single().Offset==cursor,"Finished game resumed through an invalid saved source boundary: "+boundary);
                if(boundary.StartsWith("explicit-stop",StringComparison.Ordinal))
                {
                    collector.ArmNativeInput(fixture.Directory);collector.Tick(fixture.Directory);
                    Require(collector.PendingGameSessionId is null && collector.CurrentStatus.Lines==0
                        && !store.NextObservations(true,64).Any(row=>row.Metadata.Payload.GetProperty("event").GetProperty("kind").GetString() is "game_started" or "game_ended"),
                        "Explicit stop reauthorized unread completed history instead of starting from now.");
                }
                continue;
            }
            collector.RefreshPendingNativeConnectionIdentity(fixture.Directory);
            Require(collector.PendingGameSessionId is not null && collector.PendingRestoredSnapshot && collector.PendingGameConnectionKey is not null
                && store.SemanticSources().Single().Offset==cursor && Queue(store)==before && collector.BoundNativeSessionId=="original-receiver",
                "Saved completed boundary changed old ownership/cursor or lost its original native proof.");
            var events=new List<JsonElement>();
            string physical=boundary.StartsWith("renamed",StringComparison.Ordinal)?Path.Combine(fixture.Directory,"Power_old.log"):path;
            for(int tick=0;tick<3000;tick++)
            {
                collector.Tick(fixture.Directory);
                if(collector.PendingGameSessionId is string session) collector.CommitNativeSession(session);
                Drain(store,events);
                if(collector.CaughtUp) break;
            }
            Require(collector.CurrentStatus.Phase=="complete" && store.SemanticSources().Single(s=>s.Epoch==savedEpoch).Offset==new FileInfo(physical).Length
                && events.Count(e=>e.GetProperty("kind").GetString()=="game_ended")==1,
                "Proven saved boundary did not finish its exact physical source: "+boundary);
            if(boundary=="renamed-with-new-live")
            {
                Require(store.SemanticSources().Single(s=>s.Epoch==savedEpoch).Status=="closed"
                    && store.SemanticSources().Any(s=>s.Path==path && s.Epoch!=savedEpoch && s.Status=="open"),
                    "Drained renamed source prevented discovery of its replacement.");
                File.AppendAllText(path,Opening);
                for(int tick=0;tick<100 && collector.PendingGameSessionId is null;tick++) collector.Tick(fixture.Directory);
                Require(collector.PendingGameSessionId is not null,"Replacement Power.log did not observe a subsequently appended game.");
            }
        }
        return Task.CompletedTask;
    }

    public static Task SavedPendingSourceValidation()
    {
        foreach(string changed in new[]{"directory","replacement","rewrite"})
        {
            using var fixture=new Fixture();string prefix="D 11:59:00.0000001 prior source line\n";
            string path=fixture.PowerFile(prefix+Restored);
            File.WriteAllText(Path.Combine(fixture.Directory,"GameNetLogger.log"),
                "I 11:59:59.0000000 Network.GotoGameServe() - address= 192.0.2.45:3724, game=5842, client=987654321, spectateKey=fixture reconnecting=False\n"
                + "I 12:09:59.0000000 Network.GotoGameServe() - address= 192.0.2.45:3724, game=5842, client=987654321, spectateKey=fixture reconnecting=True\n");
            var options=fixture.Options with {PersistSemanticJournal=false,FrameBytes=96};using var store=new SpoolStore(options);
            using(var input=File.OpenRead(path)) store.OpenSemanticSource(path,"power-log",WindowsFileIdentity.Read(input),
                WindowsFileIdentity.Fingerprint(input),Encoding.UTF8.GetByteCount(prefix),false);
            store.SetSetting("nativeGameSessionId","original-receiver");
            using var collector=new LocalSemanticCollector(store,options,currentGameIdentity:()=>null);collector.EnableNativeRouting("original-receiver");
            Require(collector.RefreshPendingNativeRecovery(fixture.Directory) && collector.HasPendingNativeInput && collector.PendingGameSessionId is null,
                "Incomplete saved definition did not stage before source validation.");
            long lines=collector.CurrentStatus.Lines,cursor=store.SemanticSources().Single().Offset;string before=Queue(store);
            string selected=fixture.Directory;
            if(changed=="directory") {selected=Path.Combine(fixture.Directory,"other");Directory.CreateDirectory(selected);}
            if(changed=="replacement") {File.Move(path,path+".unavailable");File.WriteAllText(path,prefix+Restored);}
            if(changed=="rewrite") {using var rewritten=new FileStream(path,FileMode.Open,FileAccess.Write,FileShare.ReadWrite|FileShare.Delete);rewritten.WriteByte((byte)'X');}
            Require(!collector.RefreshPendingNativeRecovery(selected) && collector.CurrentStatus.Lines==lines
                && store.SemanticSources().Single().Offset==cursor && Queue(store)==before && collector.PendingGameSessionId is null,
                "Saved pending input bypassed changed source validation: "+changed);
        }
        return Task.CompletedTask;
    }

    public static Task OversizedSavedInputPausesWithoutReread()
    {
        using var fixture=new Fixture();string prefix="D 11:59:00.0000001 prior source line\n";
        string path=fixture.PowerFile(prefix+Line("CREATE_GAME")+new string('X',1100*1024));
        File.WriteAllText(Path.Combine(fixture.Directory,"GameNetLogger.log"),
            "I 11:59:59.0000000 Network.GotoGameServe() - address= 192.0.2.45:3724, game=5842, client=987654321, spectateKey=fixture reconnecting=False\n"
            + "I 12:09:59.0000000 Network.GotoGameServe() - address= 192.0.2.45:3724, game=5842, client=987654321, spectateKey=fixture reconnecting=True\n");
        var options=fixture.Options with {PersistSemanticJournal=false,FrameBytes=256*1024};using var store=new SpoolStore(options);
        using(var input=File.OpenRead(path)) store.OpenSemanticSource(path,"power-log",WindowsFileIdentity.Read(input),
            WindowsFileIdentity.Fingerprint(input),Encoding.UTF8.GetByteCount(prefix),false);
        store.SetSetting("nativeGameSessionId","original-receiver");int horizonReads=0;
        using var collector=new LocalSemanticCollector(store,options,readLimit:()=>{horizonReads++;return new FileInfo(path).Length;},currentGameIdentity:()=>null);
        collector.EnableNativeRouting("original-receiver");string before=Queue(store);long cursor=store.SemanticSources().Single().Offset;
        InvalidOperationException? failure=null;
        for(int attempt=0;attempt<20 && failure is null;attempt++)
            try {collector.RefreshPendingNativeRecovery(fixture.Directory);} catch(InvalidOperationException error) {failure=error;}
        Require(failure?.InnerException is InvalidDataException && collector.PendingGameSessionId is null
            && store.SemanticSources().Single().Offset==cursor && Queue(store)==before,"Oversized saved input escaped its recoverable pause or changed durable evidence.");
        int reads=horizonReads;
        try {collector.RefreshPendingNativeRecovery(fixture.Directory);throw new Exception("Poisoned recovery source was silently retried.");} catch(InvalidOperationException) {}
        try {collector.Tick(fixture.Directory);throw new Exception("Poisoned ordinary source was silently retried.");} catch(InvalidDataException) {}
        Require(horizonReads==reads && store.SemanticSources().Single().Offset==cursor && Queue(store)==before,
            "Paused oversized source reread raw input or advanced its original cursor.");
        collector.Stop();collector.ArmNativeInput(fixture.Directory);collector.Tick(fixture.Directory);
        Require(collector.PendingGameSessionId is null && store.SemanticSources().Last(s=>s.Path==path).Offset==new FileInfo(path).Length,
            "Explicit from-now reauthorization could not leave the poisoned old interval.");
        return Task.CompletedTask;
    }

    public static async Task HostColdOversizedInputKeepsControlAlive()
    {
        using var fixture=new Fixture();string prefix="D 11:59:00.0000001 prior source line\n";
        string path=fixture.PowerFile(prefix+Line("CREATE_GAME")+new string('X',1100*1024));
        File.WriteAllText(Path.Combine(fixture.Directory,"GameNetLogger.log"),
            "I 11:59:59.0000000 Network.GotoGameServe() - address= 192.0.2.45:3724, game=5842, client=987654321, spectateKey=fixture reconnecting=False\n"
            + "I 12:09:59.0000000 Network.GotoGameServe() - address= 192.0.2.45:3724, game=5842, client=987654321, spectateKey=fixture reconnecting=True\n");
        var options=fixture.Options with {PersistSemanticJournal=false,FrameBytes=256*1024};
        using(var saved=new SpoolStore(options))
        {
            using var input=File.OpenRead(path);saved.OpenSemanticSource(path,"power-log",WindowsFileIdentity.Read(input),
                WindowsFileIdentity.Fingerprint(input),Encoding.UTF8.GetByteCount(prefix),false);
            saved.SetSetting("nativeGameSessionId","original-receiver");saved.SetSetting("nativeMode","true");
            saved.SetSetting("nativePrivacyVersion",AgentHost.PrivacyVersion);saved.SetSetting("nativePrivacyServer",options.ServerUrl);
            saved.CommitSemantic(null,null,[],[new("old-immutable",0,"game_started","original-receiver",null,"unknown",DateTimeOffset.UtcNow,null,"old-source",0,false,new {identityPending=true})]);
        }
        var sessions=new MemoryAccountSessionStore();sessions.Save(new("fixture-session","fixture-account","local#1111",options.ServerUrl,AgentHost.PrivacyVersion));
        int sourceReads=0,requests=0;
        using var handler=new Handler(request=>{requests++;throw new Exception("Cold malformed input must not reach authority or upload.");});
        await using var host=new AgentHost(options,new MemoryCredentials(),handler,
            fileIdentity:stream=>{sourceReads++;return WindowsFileIdentity.Read(stream);},accountSessionStore:sessions);
        var store=(SpoolStore)typeof(AgentHost).GetField("store",BindingFlags.Instance|BindingFlags.NonPublic)!.GetValue(host)!;
        string before=Queue(store);long cursor=store.SemanticSources().Single().Offset;
        JsonElement status=default;
        for(int tick=0;tick<20;tick++)
        {
            await host.TickAsync();status=await host.ExecuteAsync("getStatus",AgentJson.Element(new {}));
            if(status.TryGetProperty("lastError",out var error) && error.ValueKind==JsonValueKind.String && error.GetString()!.Contains("1 MiB",StringComparison.Ordinal)) break;
        }
        Require(status.GetProperty("lastError").GetString()!.Contains("1 MiB",StringComparison.Ordinal)
            && !status.GetProperty("captureEnabled").GetBoolean() && !host.Shutdown.IsCancellationRequested,
            "Cold oversized native recovery escaped its host fence or lost its visible pause.");
        int pausedReads=sourceReads;
        await host.TickAsync();await host.TickAsync();status=await host.ExecuteAsync("getStatus",AgentJson.Element(new {}));
        Require(sourceReads==pausedReads && requests==0 && Queue(store)==before && store.SemanticSources().Single().Offset==cursor
            && status.GetProperty("lastError").GetString()!.Contains("1 MiB",StringComparison.Ordinal),
            "Paused Host reread malformed native input, contacted authority, or changed original evidence.");
    }
}
