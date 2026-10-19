using System;
using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Text;

namespace Zoo.GameBridge
{
    public static class BridgeDiagnostics
    {
        public static string Describe(Exception exception)
        {
            while (exception is TargetInvocationException && exception.InnerException != null) exception = exception.InnerException;
            var result = new StringBuilder();
            result.Append(exception.GetType().FullName).Append(";hresult=0x")
                .Append(exception.HResult.ToString("x8", CultureInfo.InvariantCulture));
            var trace = new StackTrace(exception, false);
            if (trace.FrameCount > 0)
            {
                for (var index = 0; index < trace.FrameCount && index < 5; index++)
                {
                    var method = trace.GetFrame(index)?.GetMethod();
                    if (method != null) result.Append(";at=").Append(Symbol(method.DeclaringType?.FullName))
                        .Append('.').Append(Symbol(method.Name));
                }
            }
            // Messages, arguments and file paths may contain player data. Only
            // bounded runtime type/method symbols are included in diagnostics.
            return result.ToString();
        }

        private static string Symbol(string? value)
        {
            if (string.IsNullOrEmpty(value)) return "unknown";
            var result = new StringBuilder();
            foreach (var character in value!)
            {
                if (result.Length == 160) break;
                if (character >= 'a' && character <= 'z' || character >= 'A' && character <= 'Z'
                    || character >= '0' && character <= '9' || character == '.' || character == '_'
                    || character == '+' || character == '`' || character == '[' || character == ']')
                    result.Append(character);
                else result.Append('?');
            }
            return result.ToString();
        }
    }
}
