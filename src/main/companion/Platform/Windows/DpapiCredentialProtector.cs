using System.Security.Cryptography;

namespace Zoo.Platform.Windows;

/// <summary>Windows 当前用户 DPAPI。</summary>
public sealed class DpapiCredentialProtector : ICredentialProtector
{
    public byte[] Protect(byte[] plain, byte[] purpose) =>
        ProtectedData.Protect(plain, purpose, DataProtectionScope.CurrentUser);

    public byte[] Unprotect(byte[] protectedData, byte[] purpose) =>
        ProtectedData.Unprotect(protectedData, purpose, DataProtectionScope.CurrentUser);
}
