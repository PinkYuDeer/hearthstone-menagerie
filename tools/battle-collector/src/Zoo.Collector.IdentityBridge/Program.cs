using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Newtonsoft.Json;
using Newtonsoft.Json.Serialization;

namespace Zoo.Collector.IdentityBridge;

/// <summary>One-shot Windows adapter. Only the bundled reader knows game memory.</summary>
internal static class Program
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetDllDirectory(string path);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint access, bool inheritHandle, int processId);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint processId);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool Process32FirstW(IntPtr snapshot, ref ProcessEntry entry);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool Process32NextW(IntPtr snapshot, ref ProcessEntry entry);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ProcessEntry
    {
        public uint Size;
        public uint Usage;
        public uint ProcessId;
        public UIntPtr DefaultHeapId;
        public uint ModuleId;
        public uint Threads;
        public uint ParentProcessId;
        public int Priority;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string ExeFile;
    }

    private static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        var output = Console.Out;
        // Keep the protocol to one JSON line, even if an external library logs to stdout.
        Console.SetOut(TextWriter.Null);
        var observation = new Observation();
        // Party mode always answers with the party shape, even for rejected arguments.
        var party = args.Contains("--party") ? new PartyObservation() : null;
        try
        {
            // Framework process enumeration can omit a process when its name cannot be
            // queried. Toolhelp supplies the executable basename without opening its memory.
            var options = ParseOptions(args);
            if(options == null)
                throw new ArgumentException("invalid_arguments");
            if(options.MetadataOnly) observation.Source = "windows_hearthmirror_metadata";
            var suppliedId = options.ProcessId;
            var processes = suppliedId.HasValue ? new List<int> { suppliedId.Value } : FindGameProcesses();
            var running = processes.Count != 0;
            var processId = running ? processes[0] : 0;
            string? diagnostic = null;
            if(!running)
                diagnostic = "not_running";
            else if(processes.Count > 1)
                diagnostic = "ambiguous_game_process";
            else
            {
                var directory = options.LibraryDirectory;
                if(!File.Exists(Path.Combine(directory, "HearthMirror.dll")))
                    diagnostic = "library_missing:HearthMirror.dll";
                else
                {
                    var reader = CreateReader(directory, processId, out diagnostic);
                    if(reader != null)
                    {
                        try
                        {
                            if(party != null) ReadParty(reader, party);
                            else Read(reader, observation, options.MetadataOnly);
                        }
                        finally { (reader as IDisposable)?.Dispose(); }
                    }
                }
            }
            if(diagnostic != null) SetDiagnostic(observation, party, diagnostic);
        }
        catch(Exception ex)
        {
            SetDiagnostic(observation, party, "bridge_error:" + Describe(ex));
        }
        var settings = new JsonSerializerSettings
        {
            ContractResolver = new CamelCasePropertyNamesContractResolver(),
            NullValueHandling = NullValueHandling.Include
        };
        if(party != null)
        {
            party.ObservedAt = DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
            output.WriteLine(JsonConvert.SerializeObject(party, settings));
        }
        else
        {
            observation.ObservedAt = DateTimeOffset.UtcNow;
            output.WriteLine(JsonConvert.SerializeObject(observation, settings));
        }
        output.Flush();
        return 0;
    }

    private static void SetDiagnostic(Observation observation, PartyObservation? party, string diagnostic)
    {
        observation.Diagnostic = diagnostic;
        if(party != null)
        {
            // Any failure before or during the roster read reports no members.
            party.Diagnostic = diagnostic;
            party.Members.Clear();
        }
    }

    private static Options? ParseOptions(string[] args)
    {
        var options = new Options();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        for(var index = 0; index < args.Length; index++)
        {
            var option = args[index];
            if(!seen.Add(option)) return null;
            if(option == "--metadata-only") options.MetadataOnly = true;
            else if(option == "--party") options.Party = true;
            else if(option == "--library-dir" && index + 1 < args.Length && !string.IsNullOrWhiteSpace(args[index + 1]))
                options.LibraryDirectory = Path.GetFullPath(args[++index]);
            else if(option == "--process-id" && index + 1 < args.Length &&
                int.TryParse(args[++index], NumberStyles.None, CultureInfo.InvariantCulture, out var id) && id > 0)
                options.ProcessId = id;
            else return null;
        }
        if(options.Party && options.MetadataOnly) return null;
        return string.IsNullOrWhiteSpace(options.LibraryDirectory) ? null : options;
    }

    private static List<int> FindGameProcesses()
    {
        var result = new List<int>();
        var snapshot = CreateToolhelp32Snapshot(0x00000002, 0);
        if(snapshot == new IntPtr(-1))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            var entry = new ProcessEntry { Size = (uint)Marshal.SizeOf(typeof(ProcessEntry)), ExeFile = "" };
            if(!Process32FirstW(snapshot, ref entry))
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            do
            {
                if(string.Equals(entry.ExeFile, "Hearthstone.exe", StringComparison.OrdinalIgnoreCase))
                    result.Add(checked((int)entry.ProcessId));
            } while(Process32NextW(snapshot, ref entry));
        }
        finally { CloseHandle(snapshot); }
        return result;
    }

    /// <summary>Prepares the bundled reader. Null with a diagnostic when the game cannot be read.</summary>
    private static object? CreateReader(string directory, int processId, out string? diagnostic)
    {
        diagnostic = null;
        // The native search path is limited to this short-lived bridge process.
        if(!SetDllDirectory(directory))
        {
            diagnostic = "native_dependency_path_failed";
            return null;
        }
        AppDomain.CurrentDomain.AssemblyResolve += (_, request) =>
        {
            var fileName = new AssemblyName(request.Name).Name + ".dll";
            if(Path.GetFileName(fileName) != fileName) return null;
            var path = Path.Combine(directory, fileName);
            return File.Exists(path) ? Assembly.LoadFrom(path) : null;
        };
        // Probe only query/read rights. This adapter never requests write or injection rights,
        // changes token privileges, or relaunches the game/collector with elevation.
        var processHandle = OpenProcess(0x0010 | 0x0400, false, processId);
        if(processHandle == IntPtr.Zero)
        {
            diagnostic = "process_read_access_unavailable:win32=" + Marshal.GetLastWin32Error();
            return null;
        }
        else CloseHandle(processHandle);
        var frameworkGames = Process.GetProcessesByName("Hearthstone");
        var readerCanDiscoverGame = frameworkGames.Any(p => p.Id == processId);
        foreach(var process in frameworkGames) process.Dispose();
        if(!readerCanDiscoverGame)
        {
            diagnostic = "legacy_reader_process_discovery_unavailable";
            return null;
        }
        var assembly = Assembly.LoadFrom(Path.Combine(directory, "HearthMirror.dll"));
        var reflectionType = assembly.GetType("HearthMirror.Reflection", throwOnError: true)!;
        return Activator.CreateInstance(reflectionType)!;
    }

    /// <summary>Battlegrounds party roster (schema 1). See PartyRosterReader.</summary>
    private static void ReadParty(object reader, PartyObservation party)
    {
        var errors = new List<string>();
        PartySelfInput? self = null;
        // The first call also waits, bounded, for the game's Mono image.
        var account = Invoke(reader, "GetAccountId", errors, retryInitialization: true);
        try
        {
            var own = Account(account);
            if(own != null)
            {
                var battleTag = Invoke(reader, "GetBattleTag", errors);
                self = new PartySelfInput
                {
                    Hi = ulong.Parse(own.Hi, CultureInfo.InvariantCulture),
                    Lo = ulong.Parse(own.Lo, CultureInfo.InvariantCulture),
                    Name = SafeValue(battleTag, "Name", errors)?.ToString(),
                    Number = SafeValue(battleTag, "Number", errors)?.ToString()
                };
            }
            else errors.Add("account_unavailable");
        }
        catch(Exception ex) { errors.Add("account:" + Describe(ex)); }
        var roster = PartyRosterReader.Read(reader, self, errors);
        party.Members.Clear();
        party.Members.AddRange(roster.Members);
        if(errors.Count > 0) party.Diagnostic = string.Join(";", errors);
    }

    private static void Read(object reader, Observation observation, bool metadataOnly)
    {
        var errors = new List<string>();
        {
            var spectating = Invoke(reader, "IsSpectating", errors, retryInitialization: true);
            if (spectating is bool spectatorMode) observation.IsSpectating = spectatorMode;
            if(!metadataOnly)
            {
                var battleTag = Invoke(reader, "GetBattleTag", errors, retryInitialization: true);
                var name = SafeValue(battleTag, "Name", errors)?.ToString();
                var number = SafeValue(battleTag, "Number", errors)?.ToString();
                if(!string.IsNullOrWhiteSpace(name) && !string.IsNullOrWhiteSpace(number))
                    observation.BattleTag = name + "#" + number;
                else
                    errors.Add("battle_tag_unavailable");

                try { observation.Account = Account(Invoke(reader, "GetAccountId", errors)); }
                catch(Exception ex) { errors.Add("account:" + Describe(ex)); }
                if(observation.Account == null) errors.Add("account_unavailable");
            }
            var lobby = Invoke(reader, "GetBattlegroundsLobbyInfo", errors, retryInitialization: metadataOnly);
            observation.GameUuid = SafeValue(lobby, "GameUuid", errors)?.ToString();
            if(SafeValue(lobby, "Players", errors) is IEnumerable participants)
            {
                var presence = new PresenceIdentityReader(reader);
                foreach(var participant in participants)
                {
                    var participantAccount = SafeValue(participant, "AccountId", errors);
                    var entry = new Participant
                    {
                        Name = SafeValue(participant, "Name", errors)?.ToString(),
                        HeroCardId = SafeValue(participant, "HeroCardId", errors)?.ToString()
                    };
                    entry.RawName = entry.Name;
                    entry.NameSource = ParticipantIdentityFallback.IsFullBattleTag(entry.Name) ? "lobby_name_full_tag" : "lobby_name_partial";
                    try { entry.Account = Account(participantAccount); }
                    catch(Exception ex) { errors.Add("lobby_account:" + Describe(ex)); }
                    if(entry.Account != null)
                    {
                        entry.Name = ParticipantIdentityFallback.Resolve(reader, participantAccount, entry.Name, errors, presence, out var nameSource);
                        entry.NameSource = nameSource;
                    }
                    observation.Players.Add(entry);
                }
            }
            if(observation.Players.Any(p => p.NameSource?.StartsWith("presence_", StringComparison.Ordinal) == true))
            {
                // Presence maps and the lobby are separate memory reads. Discard
                // an enriched roster when the game changed while we were reading.
                var checkedLobby = Invoke(reader, "GetBattlegroundsLobbyInfo", errors);
                var checkedUuid = SafeValue(checkedLobby, "GameUuid", errors)?.ToString();
                if(string.IsNullOrWhiteSpace(observation.GameUuid) || checkedUuid != observation.GameUuid)
                {
                    observation.Players.Clear();
                    observation.GameUuid = null;
                    errors.Add("lobby_changed_during_presence_read");
                }
            }
            if(lobby == null) errors.Add("lobby_unavailable");
            else if(observation.Players.Count == 0) errors.Add("lobby_players_unavailable");
            else if(observation.Players.Any(p => string.IsNullOrWhiteSpace(p.Name))) errors.Add("lobby_player_names_incomplete");
            if(observation.Players.Any(p => p.Account != null && !ParticipantIdentityFallback.IsFullBattleTag(p.Name)))
                errors.Add("lobby_battle_tags_incomplete");
            // Never infer the local account by matching a display name. Hi AND Lo form its key.
            if(observation.IsSpectating != true && observation.Account != null && observation.Players.Count > 0 && !observation.Players.Any(p =>
                p.Account?.Hi == observation.Account.Hi && p.Account?.Lo == observation.Account.Lo))
                errors.Add("local_account_not_in_lobby");

            if(!metadataOnly && observation.Account != null && observation.IsSpectating == false)
            {
                var cache = PublicCombatCacheReader.Read(reader, observation.GameUuid, errors);
                if(cache != null)
                {
                    if(string.IsNullOrEmpty(observation.GameUuid)) observation.GameUuid = cache.GameUuid;
                    // A legacy lobby API may fail on a changed field name. Its
                    // absence does not invalidate the separately checked raw map.
                    // Raw IDs/accounts are enough; other players' names stay unknown.
                    if(observation.Players.Count == 0)
                        foreach(var player in cache.Players)
                            observation.Players.Add(new Participant { PlayerId = player.PlayerId,
                                Account = new AccountDto { Hi = player.Hi, Lo = player.Lo },
                                Name = player.Hi == observation.Account.Hi && player.Lo == observation.Account.Lo ? observation.BattleTag : null });
                    // Bind actual game player IDs through BOTH account words, never
                    // names, hero choice, leaderboard position or array order.
                    var mapped = observation.Players.Select(p => cache.Players.SingleOrDefault(c =>
                        c.Hi == p.Account?.Hi && c.Lo == p.Account?.Lo)).ToList();
                    if(mapped.Count == cache.Players.Count && mapped.All(p => p != null)
                        && mapped.Select(p => p!.PlayerId).Distinct().Count() == mapped.Count
                        && cache.Players.Any(p => p.Hi == observation.Account.Hi && p.Lo == observation.Account.Lo))
                    {
                        for(var index = 0; index < mapped.Count; index++) observation.Players[index].PlayerId = mapped[index]!.PlayerId;
                        if(cache.Entries.Count > 0) observation.CombatCache = cache.Entries;
                    }
                    else errors.Add("public_combat_cache:roster_mismatch");
                }
            }

            var rating = Invoke(reader, "GetBattlegroundRatingInfo", errors);
            var solo = IntegerValue(rating, "Rating", errors);
            var duos = IntegerValue(rating, "DuosRating", errors);
            if(solo.HasValue || duos.HasValue) observation.Rating = new RatingDto { Solo = solo, Duos = duos };
            else errors.Add("battlegrounds_rating_unavailable");
            observation.Diagnostic = errors.Count == 0 ? "ok" : string.Join(";", errors);
        }
    }

    private static object? Invoke(object reader, string method, List<string> errors,
        bool retryInitialization = false)
    {
        // Some game startup states have not exposed their Mono image yet. Retry on the
        // same reader, bounded to 1.5 seconds; persistent failures remain explicit.
        for(var attempt = 0; ; attempt++)
        {
            try
            {
                var info = reader.GetType().GetMethod(method, Type.EmptyTypes);
                if(info == null)
                {
                    errors.Add(method + ":unsupported");
                    return null;
                }
                return info.Invoke(reader, null);
            }
            catch(Exception ex)
            {
                if(retryInitialization && Root(ex).GetType().Name == "ScryInitializationException" && attempt < 3)
                {
                    Thread.Sleep(500);
                    continue;
                }
                errors.Add(method + ":" + Describe(ex));
                return null;
            }
        }
    }

    private static string Describe(Exception exception)
    {
        var ex = Root(exception);
        var details = ex.GetType().Name + "(hresult=0x" + ex.HResult.ToString("X8", CultureInfo.InvariantCulture) + ")";
        if(ex is FileNotFoundException missing && !string.IsNullOrWhiteSpace(missing.FileName))
            details += ":missing=" + SafeDetail(missing.FileName!);
        else if(ex is FileLoadException blocked && !string.IsNullOrWhiteSpace(blocked.FileName))
            details += ":assembly=" + SafeDetail(blocked.FileName!);
        if(ex.GetType().Name == "ScryInitializationException")
            details += ":game_mono_image_unavailable_or_reader_incompatible";
        else if(!string.IsNullOrWhiteSpace(ex.Message))
            details += ":" + SafeDetail(ex.Message);
        if(ex.InnerException != null) details += ":inner=" + Describe(ex.InnerException);
        return details;
    }

    private static string SafeDetail(string value)
    {
        // No stack, FusionLog, command line, environment, or game credentials in diagnostics.
        var line = value.Replace('\r', ' ').Replace('\n', ' ');
        return line.Length <= 400 ? line : line.Substring(0, 400);
    }

    private static object? Value(object? instance, string property) =>
        instance?.GetType().GetProperty(property)?.GetValue(instance, null);

    private static object? SafeValue(object? instance, string property, List<string> errors)
    {
        try { return Value(instance, property); }
        catch(Exception ex)
        {
            errors.Add(property + ":" + Describe(ex));
            return null;
        }
    }

    private static int? IntegerValue(object? instance, string property, List<string> errors)
    {
        var value = SafeValue(instance, property, errors);
        if(value == null) return null;
        try { return Convert.ToInt32(value, CultureInfo.InvariantCulture); }
        catch(Exception ex)
        {
            errors.Add(property + ":" + Describe(ex));
            return null;
        }
    }

    private static AccountDto? Account(object? source)
    {
        if(source == null) return null;
        var hi = Convert.ToUInt64(Value(source, "Hi"), CultureInfo.InvariantCulture);
        var lo = Convert.ToUInt64(Value(source, "Lo"), CultureInfo.InvariantCulture);
        if(lo == 0) return null;
        return new AccountDto
        {
            Hi = hi.ToString(CultureInfo.InvariantCulture),
            Lo = lo.ToString(CultureInfo.InvariantCulture)
        };
    }

    private static Exception Root(Exception ex)
    {
        while(ex is TargetInvocationException && ex.InnerException != null) ex = ex.InnerException;
        return ex;
    }

    private sealed class Observation
    {
        public string? BattleTag { get; set; }
        public AccountDto? Account { get; set; }
        public string? GameUuid { get; set; }
        public List<Participant> Players { get; set; } = new List<Participant>();
        public string Source { get; set; } = "windows_hearthmirror_bridge";
        public DateTimeOffset ObservedAt { get; set; } = DateTimeOffset.UtcNow;
        public string? Diagnostic { get; set; }
        public RatingDto? Rating { get; set; }
        public bool? IsSpectating { get; set; }
        public List<PublicCombatCacheReader.Entry>? CombatCache { get; set; }
    }

    private sealed class Options
    {
        public string LibraryDirectory { get; set; } = "";
        public int? ProcessId { get; set; }
        public bool MetadataOnly { get; set; }
        public bool Party { get; set; }
    }

    private sealed class PartyObservation
    {
        public int Schema { get; } = 1;
        public string ObservedAt { get; set; } = "";
        public string Source { get; } = "hearthmirror_party";
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string? Diagnostic { get; set; }
        public List<PartyMemberDto> Members { get; } = new List<PartyMemberDto>();
    }

    private sealed class RatingDto
    {
        public int? Solo { get; set; }
        public int? Duos { get; set; }
    }

    private sealed class AccountDto
    {
        public string Hi { get; set; } = "";
        public string Lo { get; set; } = "";
    }

    private sealed class Participant
    {
        public int? PlayerId { get; set; }
        public string? Name { get; set; }
        public string? RawName { get; set; }
        public string? NameSource { get; set; }
        public AccountDto? Account { get; set; }
        public string? HeroCardId { get; set; }
    }
}
