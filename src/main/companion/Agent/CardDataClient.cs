using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;
using Zoo.Collector.Core;

namespace Zoo.Agent;

public sealed record CardDataResult(CardDataStatus Status, CardDataBundle? Bundle = null);
public interface ICardDataClient : IDisposable
{
    bool EnabledFor(string serverUrl);
    Task<CardDataResult> EnsureAsync(string serverUrl, string build, CancellationToken ct);
}

/// <summary>Public signed data only. Trust comes exclusively from the installed companion deployment.</summary>
public sealed class CardDataClient : ICardDataClient
{
    private const int MaximumEnvelope = 4 * 1024 * 1024, MaximumPayload = 3 * 1024 * 1024;
    private readonly string applicationDirectory, cacheDirectory;
    private readonly HttpClient http;
    private readonly Dictionary<string, (int Revision, string Hash)> highest = new(StringComparer.Ordinal);
    public CardDataClient(string? applicationDirectory = null, string? cacheDirectory = null, HttpMessageHandler? handler = null)
    {
        this.applicationDirectory = Path.GetFullPath(applicationDirectory ?? AppContext.BaseDirectory);
        this.cacheDirectory = Path.GetFullPath(cacheDirectory ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "card-data"));
        http = handler is null ? new(new HttpClientHandler { AllowAutoRedirect = false }) : new(handler, false);
        http.Timeout = TimeSpan.FromSeconds(4);
    }
    public bool EnabledFor(string serverUrl) => File.Exists(Path.Combine(applicationDirectory, "deployment.json"));
    public async Task<CardDataResult> EnsureAsync(string serverUrl, string build, CancellationToken ct)
    {
        if (!Regex.IsMatch(build, "^[1-9][0-9]{0,11}$")) return Unmatched(build);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(4));
        var downloadToken = timeout.Token;
        CardDataBundle? cached = null;
        try
        {
            string origin = CollectorApi.NormalizeServerUrl(serverUrl);
            using var deployment = JsonDocument.Parse(ReadBounded(Path.Combine(applicationDirectory, "deployment.json"), 65536));
            var root = deployment.RootElement;
            string configured = root.GetProperty("serverUrl").GetString() ?? "";
            // A package's trust root must never be carried over to an IPC-selected unrelated server.
            if (CollectorApi.NormalizeServerUrl(configured) != origin) throw new InvalidDataException("Card-data server scope mismatch.");
            var key = root.GetProperty("updatePublicKey");
            byte[] modulus = Decode(key.GetProperty("modulus"), 1024), exponent = Decode(key.GetProperty("exponent"), 8);
            if (modulus.Length < 256) throw new InvalidDataException("Card-data RSA root is too small.");
            using var rsa = RSA.Create(); rsa.ImportParameters(new() { Modulus = modulus, Exponent = exponent });
            string scope = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(origin + ":" + Convert.ToBase64String(modulus) + ":" + Convert.ToBase64String(exponent))))[..32];
            string directory = Path.Combine(cacheDirectory, scope), file = Path.Combine(directory, build + ".json");
            string cacheKey = scope + ":" + build;
            NoLinks(directory);
            if (File.Exists(file))
            {
                try { var previous = Verify(ReadBounded(file, MaximumEnvelope), rsa, build); Remember(cacheKey, previous); cached = previous.Bundle; }
                catch (Exception error) when (InvalidPackage(error)) { /* A damaged cache is never installed. A signed download may repair it. */ }
            }
            try
            {
                using var response = await http.GetAsync(origin + "/collector/v1/card-data/" + build, HttpCompletionOption.ResponseHeadersRead, downloadToken);
                if (response.StatusCode != System.Net.HttpStatusCode.OK || response.RequestMessage?.RequestUri?.GetLeftPart(UriPartial.Authority) != origin)
                    throw new InvalidDataException("Card-data download is unavailable or redirected.");
                if (response.Content.Headers.ContentLength is > MaximumEnvelope) throw new InvalidDataException("Card-data response is oversized.");
                await using var input = await response.Content.ReadAsStreamAsync(downloadToken);
                using var output = new MemoryStream(); byte[] buffer = new byte[32768];
                while (true)
                {
                    int count = await input.ReadAsync(buffer, downloadToken); if (count == 0) break;
                    if (output.Length + count > MaximumEnvelope) throw new InvalidDataException("Card-data response is oversized.");
                    output.Write(buffer, 0, count);
                }
                byte[] envelope = output.ToArray(); var downloaded = Verify(envelope, rsa, build);
                CheckRevision(cacheKey, downloaded);
                NoLinks(directory); Directory.CreateDirectory(directory); NoLinks(file);
                if (File.Exists(file)) using (OpenRegular(file)) { }
                string temporary = Path.Combine(directory, "." + Guid.NewGuid().ToString("N") + ".tmp");
                try
                {
                    using (var target = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
                    { target.Write(envelope); target.Flush(true); }
                    NoLinks(file); NoLinks(temporary); File.Move(temporary, file, overwrite: true);
                }
                finally { try { NoLinks(temporary); File.Delete(temporary); } catch (IOException) { } }
                Remember(cacheKey, downloaded);
                return new(new("matched", build, downloaded.Bundle.Revision, "已验证并加载对应游戏版本的卡牌数据。", true), downloaded.Bundle);
            }
            catch (Exception error) when (InvalidPackage(error) || error is HttpRequestException or TaskCanceledException or OperationCanceledException)
            {
                ct.ThrowIfCancellationRequested();
                return cached is null ? Unmatched(build) : new(new("cached", build, cached.Revision, "下载暂不可用，继续使用已验证的同版本缓存。", true), cached);
            }
        }
        catch (Exception error) when (InvalidPackage(error)) { return Unmatched(build); }
    }
    private static CardDataResult Unmatched(string build) => new(new("unmatched", build, null, "对应版本卡牌数据暂不可用；继续采集日志，静态元数据保持版本未匹配。"));
    private sealed record Verified(CardDataBundle Bundle, string PayloadHash);
    private void CheckRevision(string key, Verified value)
    {
        if (highest.TryGetValue(key, out var old) && (old.Revision > value.Bundle.Revision || old.Revision == value.Bundle.Revision && old.Hash != value.PayloadHash))
            throw new InvalidDataException("Card-data revision rollback or collision.");
    }
    private void Remember(string key, Verified value)
    {
        CheckRevision(key, value); highest[key] = (value.Bundle.Revision, value.PayloadHash);
        if (highest.Count > 128) highest.Remove(highest.Keys.First(k => k != key));
    }
    private static Verified Verify(byte[] envelopeBytes, RSA rsa, string build)
    {
        if (envelopeBytes.Length is < 1 or > MaximumEnvelope) throw new InvalidDataException("Card-data envelope size is invalid.");
        using var envelope = JsonDocument.Parse(envelopeBytes);
        var root = envelope.RootElement;
        if (root.GetProperty("schemaVersion").GetInt32() != 1) throw new InvalidDataException("Unsupported card-data envelope.");
        byte[] payload = Decode(root.GetProperty("payload"), MaximumPayload), signature = Decode(root.GetProperty("signature"), 1024);
        if (signature.Length != rsa.KeySize / 8 || !rsa.VerifyData(payload, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
            throw new InvalidDataException("Card-data signature is invalid.");
        using var document = JsonDocument.Parse(payload); var value = document.RootElement;
        if (value.GetProperty("schemaVersion").GetInt32() != 1 || value.GetProperty("product").GetString() != "Zoo Card Data"
            || value.GetProperty("build").GetString() != build || !value.GetProperty("issuedAt").TryGetDateTimeOffset(out _))
            throw new InvalidDataException("Card-data identity is invalid.");
        int revision = value.GetProperty("revision").GetInt32();
        byte[] Catalog(string name)
        {
            var item = value.GetProperty(name); byte[] raw = Decode(item.GetProperty("data"), 2 * 1024 * 1024);
            string hash = item.GetProperty("sha256").GetString() ?? "";
            if (raw.Length != item.GetProperty("bytes").GetInt32() || !Regex.IsMatch(hash, "^[a-f0-9]{64}$")
                || Convert.ToHexStringLower(SHA256.HashData(raw)) != hash) throw new InvalidDataException("Card-data catalog hash is invalid.");
            return raw;
        }
        return new(CardDataBundle.Parse(Catalog("metadata"), Catalog("definitions"), build, revision), Convert.ToHexStringLower(SHA256.HashData(payload)));
    }
    private static byte[] Decode(JsonElement value, int maximum)
    {
        string text = value.GetString() ?? "";
        if (text.Length > (maximum + 2) / 3 * 4) throw new InvalidDataException("Card-data encoded size is invalid.");
        byte[] bytes = Convert.FromBase64String(text);
        if (bytes.Length is < 1 || bytes.Length > maximum || Convert.ToBase64String(bytes) != text) throw new InvalidDataException("Card-data base64 is not canonical.");
        return bytes;
    }
    private static bool InvalidPackage(Exception error) => error is IOException or InvalidDataException or UnauthorizedAccessException or JsonException or CryptographicException
        or FormatException or ArgumentException or InvalidOperationException or KeyNotFoundException or Win32Exception or OverflowException;
    private static byte[] ReadBounded(string path, int maximum)
    {
        using var input = OpenRegular(path);
        if (input.Length is < 1 || input.Length > maximum) throw new InvalidDataException("Card-data file size is invalid.");
        byte[] bytes = new byte[(int)input.Length]; input.ReadExactly(bytes); return bytes;
    }
    private static FileStream OpenRegular(string path)
    {
        NoLinks(path); var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        try
        {
            if (OperatingSystem.IsWindows())
            {
                if (!GetFileInformationByHandle(stream.SafeFileHandle, out var info)) throw new Win32Exception(Marshal.GetLastWin32Error());
                if (info.NumberOfLinks != 1) throw new InvalidDataException("Card-data file is hard-linked.");
            }
            return stream;
        }
        catch { stream.Dispose(); throw; }
    }
    private static void NoLinks(string path)
    {
        for (string? current = Path.GetFullPath(path); current is not null; current = Path.GetDirectoryName(current))
        {
            try { if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException("Card-data path is linked."); }
            catch (FileNotFoundException) { } catch (DirectoryNotFoundException) { }
        }
    }
    [DllImport("kernel32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInformation info);
    [StructLayout(LayoutKind.Sequential)] private struct FileInformation
    { public uint Attributes; public System.Runtime.InteropServices.ComTypes.FILETIME Creation, Access, Write; public uint Volume, SizeHigh, SizeLow, NumberOfLinks, IndexHigh, IndexLow; }
    public void Dispose() => http.Dispose();
}
