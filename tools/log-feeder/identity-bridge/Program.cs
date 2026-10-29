// Stand-in for the companion's game-memory identity bridge during log feeder
// replays. The game's memory names every lobby player at game start; a saved
// log does not. The feeder writes that lobby (taken from the same log) to
// <library-dir>/replay-identity.json once the replay reaches the game start;
// this program reports it with a fresh observation time, like a memory read.
using System.Diagnostics;
using System.Text.Json.Nodes;

string? library = null, parent = null; bool watch = false, party = false;
for (int i = 0; i < args.Length; i++)
{
    if (args[i] == "--library-dir" && i + 1 < args.Length) library = args[++i];
    else if (args[i] == "--parent-pid" && i + 1 < args.Length) parent = args[++i];
    else if (args[i] == "--party-watch") watch = true;
    else if (args[i] == "--party") party = true;
}
if (watch)
{
    // No party roster in a replay: stay quiet until the Agent goes away.
    if (int.TryParse(parent, out int pid))
        try { using var owner = Process.GetProcessById(pid); owner.WaitForExit(); } catch (ArgumentException) { }
    return 0;
}
if (party || library is null) return 2;
string file = Path.Combine(library, "replay-identity.json");
if (!File.Exists(file)) return 3;
if (JsonNode.Parse(File.ReadAllText(file)) is not JsonObject observation || observation["players"] is not JsonArray) return 3;
observation["observedAt"] = DateTimeOffset.UtcNow.ToString("O");
Console.Out.Write(observation.ToJsonString());
return 0;
