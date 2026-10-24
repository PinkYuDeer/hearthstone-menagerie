using System;

namespace Zoo.Protocol
{
    // Keep the Framework bootstrap and the Desktop on the same narrow URI
    // contract. Windows canonicalizes an empty authority path to "/".
    internal static class BrowserAuthorizationCallback
    {
        internal static bool TryGetState(string value, out string state)
        {
            state = String.Empty;
            const string authority = "zoo-companion://authorization";
            const string query = "?state=";
            if (String.IsNullOrEmpty(value) || !value.StartsWith(authority, StringComparison.OrdinalIgnoreCase)) return false;
            int offset = authority.Length;
            if (value.Length > offset && value[offset] == '/') offset++;
            // Validate raw syntax: Uri would also normalize traversal paths.
            if (value.Length != offset + query.Length + 36 ||
                String.CompareOrdinal(value, offset, query, 0, query.Length) != 0) return false;
            string candidate = value.Substring(offset + query.Length);
            Guid parsed;
            if (!Guid.TryParseExact(candidate, "D", out parsed) || parsed.ToString("D") != candidate) return false;
            state = candidate;
            return true;
        }
    }
}
