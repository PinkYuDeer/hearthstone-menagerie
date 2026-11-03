using System;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using Zoo.Update;

// Compiled by the same Framework C# 5 compiler as the packaged bootstrap.
internal static class FrameworkTransportDriver
{
    private static int Main(string[] args)
    {
        long wire = 0, expanded = 0, length = -1;
        UpdateTransport.RequestTimeoutMilliseconds = 200;
        UpdateTransport.IdleTimeoutMilliseconds = 200;
        using (CancellationTokenSource cancellation = new CancellationTokenSource())
        using (MemoryStream output = new MemoryStream())
        {
            try
            {
                UpdateTransport.Download(new Uri(args[0]), new UpdateFile { Bytes = 65536 }, delegate { return output; },
                    delegate(long raw, long decoded) { wire = raw; expanded = decoded; if (args[1] == "cancel") cancellation.CancelAfter(50); },
                    delegate(long advertised) { length = advertised; }, cancellation.Token, null);
                byte[] expected = new byte[65536];
                for (int index = 0; index < expected.Length; index++) expected[index] = 0x41;
                using (SHA256 sha = SHA256.Create())
                    if (UpdateSecurity.Hex(sha.ComputeHash(output.ToArray())) != UpdateSecurity.Hex(sha.ComputeHash(expected)))
                        throw new InvalidDataException("Decoded content did not match the signed fixture hash.");
                Console.WriteLine("OK " + wire + " " + expanded + " " + length); return 0;
            }
            catch (Exception error) { Console.WriteLine(error.GetType().Name + " " + wire + " " + expanded + " " + length); return 0; }
        }
    }
}
