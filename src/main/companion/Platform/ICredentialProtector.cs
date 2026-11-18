namespace Zoo.Platform;

/// <summary>凭据保管：把凭据加密到只有当前系统账户能解开。</summary>
public interface ICredentialProtector
{
    /// <summary>加密；purpose 区分不同用途的凭据。</summary>
    byte[] Protect(byte[] plain, byte[] purpose);

    /// <summary>解密；不是当前账户加密的数据抛出 CryptographicException。</summary>
    byte[] Unprotect(byte[] protectedData, byte[] purpose);
}
