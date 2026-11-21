using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace Zoo.Platform.Mac;

// Keep a single AES key in the login keychain. Each protected value has its own nonce.
public sealed class MacCredentials : ICredentialProtector
{
    private const string Security = "/System/Library/Frameworks/Security.framework/Security";
    private readonly byte[] service;
    public MacCredentials() : this("Zoo.Companion") { }
    internal MacCredentials(string serviceName) => service = Encoding.UTF8.GetBytes(serviceName);
    private static readonly byte[] Account = Encoding.UTF8.GetBytes("credential-key-v1");
    private const int Missing = -25300, Duplicate = -25299;

    [DllImport(Security)]
    private static extern int SecKeychainFindGenericPassword(IntPtr chain, int serviceLength, byte[] service,
        int accountLength, byte[] account, out int length, out IntPtr password, IntPtr item);

    [DllImport(Security)]
    private static extern int SecKeychainAddGenericPassword(IntPtr chain, int serviceLength, byte[] service,
        int accountLength, byte[] account, int length, byte[] password, IntPtr item);

    [DllImport(Security)]
    private static extern int SecKeychainItemFreeContent(IntPtr attributes, IntPtr data);

    private byte[] Key(bool create)
    {
        int status = SecKeychainFindGenericPassword(IntPtr.Zero, service.Length, service, Account.Length,
            Account, out int length, out var data, IntPtr.Zero);
        if (status == 0)
        {
            try
            {
                if (length != 32) throw new CryptographicException("钥匙串里的伴侣密钥长度错误。");
                var key = new byte[length];
                Marshal.Copy(data, key, 0, length);
                return key;
            }
            finally { SecKeychainItemFreeContent(IntPtr.Zero, data); }
        }
        if (status != Missing || !create) throw new CryptographicException($"读取登录钥匙串失败（{status}）。");
        var candidate = RandomNumberGenerator.GetBytes(32);
        status = SecKeychainAddGenericPassword(IntPtr.Zero, service.Length, service, Account.Length,
            Account, candidate.Length, candidate, IntPtr.Zero);
        if (status == 0) return candidate;
        CryptographicOperations.ZeroMemory(candidate);
        if (status == Duplicate) return Key(false);
        throw new CryptographicException($"保存到登录钥匙串失败（{status}）。");
    }

    public byte[] Protect(byte[] plain, byte[] purpose)
    {
        var result = new byte[28 + plain.Length];
        RandomNumberGenerator.Fill(result.AsSpan(0, 12));
        var key = Key(true);
        try
        {
            using var aes = new AesGcm(key, 16);
            aes.Encrypt(result.AsSpan(0, 12), plain, result.AsSpan(28), result.AsSpan(12, 16), purpose);
            return result;
        }
        finally { CryptographicOperations.ZeroMemory(key); }
    }

    public byte[] Unprotect(byte[] protectedData, byte[] purpose)
    {
        if (protectedData.Length < 28) throw new CryptographicException("伴侣凭据不完整。");
        var plain = new byte[protectedData.Length - 28];
        var key = Key(false);
        try
        {
            using var aes = new AesGcm(key, 16);
            aes.Decrypt(protectedData.AsSpan(0, 12), protectedData.AsSpan(28), protectedData.AsSpan(12, 16), plain, purpose);
            return plain;
        }
        finally { CryptographicOperations.ZeroMemory(key); }
    }
}
