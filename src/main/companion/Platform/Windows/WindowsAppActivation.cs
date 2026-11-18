using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace Zoo.Platform.Windows;

/// <summary>注册表登记浏览器回调；会话内命名互斥量做单实例；带账户权限的命名事件做重启确认。</summary>
public sealed class WindowsAppActivation : IAppActivation
{
    public bool RegisterBrowserCallback(string scheme, string description, string launcherPath)
    {
        try
        {
            using var protocol = Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + scheme);
            protocol.SetValue("", "URL:" + description);
            protocol.SetValue("URL Protocol", "");
            using var command = protocol.CreateSubKey(@"shell\open\command");
            command.SetValue("", ProtocolCommand(launcherPath));
            return true;
        }
        catch (Exception error) when (error is UnauthorizedAccessException or IOException or System.Security.SecurityException)
        {
            return false;
        }
    }

    /// <summary>The launcher quotes and forwards exactly one URI argument.</summary>
    public static string ProtocolCommand(string launcherPath) => "\"" + Path.GetFullPath(launcherPath) + "\" \"%1\"";

    public IDisposable? TryAcquireInstance(string name)
    {
        var mutex = new Mutex(false, "Local\\" + name);
        bool owner;
        try { owner = mutex.WaitOne(0); }
        catch (AbandonedMutexException) { owner = true; }
        if (owner) return new MutexLease(mutex);
        mutex.Dispose();
        return null;
    }

    public IReadySignal CreateReadySignal(string name)
    {
        using var identity = WindowsIdentity.GetCurrent();
        var user = identity.User ?? throw new UnauthorizedAccessException("无法确认当前 Windows 账户。");
        // An elevated token's default owner can be the administrators group.
        // Bind the handshake to the account SID, as we do for Agent IPC.
        var security = new EventWaitHandleSecurity();
        security.SetOwner(user);
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        security.AddAccessRule(new EventWaitHandleAccessRule(user, EventWaitHandleRights.FullControl, AccessControlType.Allow));
        var ready = EventWaitHandleAcl.Create(false, EventResetMode.ManualReset, "Local\\" + name, out var created, security);
        try
        {
            if (!created) throw new InvalidOperationException("重启确认信号已存在，请重新尝试更改数据目录。");
            AllowLowIntegrityAcknowledgement(ready);
            return new EventSignal(ready);
        }
        catch
        {
            ready.Dispose();
            throw;
        }
    }

    public IReadySignal OpenReadySignal(string name)
    {
        var rights = EventWaitHandleRights.Synchronize | EventWaitHandleRights.Modify | EventWaitHandleRights.ReadPermissions;
        var ready = EventWaitHandleAcl.OpenExisting("Local\\" + name, rights);
        try
        {
            using var identity = WindowsIdentity.GetCurrent();
            if (identity.User is null || !identity.User.Equals(ready.GetAccessControl().GetOwner(typeof(SecurityIdentifier))))
                throw new UnauthorizedAccessException("重启确认信号不属于当前 Windows 账户。");
            return new EventSignal(ready);
        }
        catch
        {
            ready.Dispose();
            throw;
        }
    }

    // Workspace executables can inherit a low integrity label. Permit that same
    // account's replacement to acknowledge an elevated UI; the protected SID-only
    // DACL still excludes all other accounts. EventWaitHandleSecurity drops
    // mandatory-label ACEs, so apply only this object's label natively.
    private static void AllowLowIntegrityAcknowledgement(EventWaitHandle ready)
    {
        var label = new RawSecurityDescriptor("S:(ML;;NW;;;LW)").SystemAcl!;
        var bytes = new byte[label.BinaryLength];
        label.GetBinaryForm(bytes, 0);
        var pinned = GCHandle.Alloc(bytes, GCHandleType.Pinned);
        try
        {
            var error = SetSecurityInfo(ready.SafeWaitHandle, 6 /* SE_KERNEL_OBJECT */, 0x10 /* LABEL_SECURITY_INFORMATION */,
                IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, pinned.AddrOfPinnedObject());
            if (error != 0) throw new Win32Exception((int)error, "无法设置重启确认信号的完整性权限。");
        }
        finally { pinned.Free(); }
    }

    [DllImport("advapi32.dll", ExactSpelling = true)]
    private static extern uint SetSecurityInfo(SafeWaitHandle handle, uint objectType, uint securityInformation,
        IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);

    private sealed class MutexLease(Mutex mutex) : IDisposable
    {
        private bool disposed;

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            mutex.ReleaseMutex();
            mutex.Dispose();
        }
    }

    private sealed class EventSignal(EventWaitHandle handle) : IReadySignal
    {
        public void Set() => handle.Set();

        public bool Wait(TimeSpan timeout) => handle.WaitOne(timeout);

        public void Dispose() => handle.Dispose();
    }
}
