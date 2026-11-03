// Shared with the Framework bootstrap. Keep C# 5 compatibility.
#if NET
#pragma warning disable CS8600, CS8602, CS8603, CS8604, CS8625, SYSLIB0014
#endif
using System;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Threading;

namespace Zoo.Update
{
    internal static class UpdateTransport
    {
        internal static int RequestTimeoutMilliseconds = 30000;
        internal static int IdleTimeoutMilliseconds = 30000;
        private const int FileTimeoutMilliseconds = 10 * 60 * 1000;

        internal sealed class NetworkFailure : IOException
        {
            internal NetworkFailure(string message, Exception inner) : base(message, inner) { }
        }

        internal sealed class AuthorizationRejected : IOException
        {
            internal AuthorizationRejected()
                : base("更新下载授权已失效，需要刷新下载授权。") { }
        }

        private static T Network<T>(Func<T> operation, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            try { return operation(); }
            catch (OperationCanceledException error)
            {
                token.ThrowIfCancellationRequested();
                throw new NetworkFailure("更新连接超时或正文长时间没有数据。", error);
            }
#if NET
            catch (System.Net.Http.HttpRequestException error)
            {
                token.ThrowIfCancellationRequested();
                throw new NetworkFailure("更新连接中断。", error);
            }
#endif
            catch (IOException error)
            {
                token.ThrowIfCancellationRequested();
                throw new NetworkFailure("更新正文传输中断。", error);
            }
            catch (WebException error)
            {
                token.ThrowIfCancellationRequested();
                using (HttpWebResponse response = error.Response as HttpWebResponse)
                {
                    if (response != null) ValidateStatus(response.StatusCode);
                }
                throw new NetworkFailure("更新连接超时或中断。", error);
            }
        }

        private static void ValidateStatus(HttpStatusCode status)
        {
            if (status == HttpStatusCode.Unauthorized || status == HttpStatusCode.Forbidden)
                throw new AuthorizationRejected();
            if (status == HttpStatusCode.RequestTimeout || (int)status == 429 || (int)status >= 500)
                throw new NetworkFailure("更新服务暂时不可用。", null);
            if (status != HttpStatusCode.OK) throw new InvalidDataException("更新服务返回无效响应。");
        }

        private static bool IsGzip(string encoding)
        {
            if (String.IsNullOrWhiteSpace(encoding) || encoding.Trim().Equals("identity", StringComparison.OrdinalIgnoreCase)) return false;
            if (encoding.Trim().Equals("gzip", StringComparison.OrdinalIgnoreCase)) return true;
            throw new InvalidDataException("更新服务返回不支持的压缩编码。");
        }

        private static long MaximumWireBytes(long maximum)
        {
            // Incompressible gzip adds framing and deflate block overhead.
            // Bound even chunked responses with large optional gzip headers.
            return maximum + maximum / 16 + 65536;
        }

        private static void ValidateLength(long length, long maximum, long expected, bool gzip)
        {
            if (length > (gzip ? MaximumWireBytes(maximum) : maximum) || (!gzip && length >= 0 && expected >= 0 && length != expected))
                throw new InvalidDataException("下载文件长度与签名清单不符。");
        }

        internal static byte[] Fetch(Uri uri, int maximum, CancellationToken token, string access)
        {
            using (MemoryStream output = new MemoryStream())
            {
                Transfer(uri, maximum, -1, delegate { return output; }, null, null, token, access);
                return output.ToArray();
            }
        }

        internal static void Download(Uri uri, UpdateFile file, Func<Stream> openOutput,
            Action<long, long> progress, Action<long> wireLength, CancellationToken token, string access)
        {
            Transfer(uri, file.Bytes, file.Bytes, openOutput, progress, wireLength, token, access);
        }

        private static void Transfer(Uri uri, long maximum, long expected, Func<Stream> openOutput,
            Action<long, long> progress, Action<long> wireLength, CancellationToken token, string access)
        {
            UpdateSecurity.ValidateSource(new Uri(uri.GetLeftPart(UriPartial.Authority)).AbsoluteUri);
            token.ThrowIfCancellationRequested();
            using (CancellationTokenSource deadline = CancellationTokenSource.CreateLinkedTokenSource(token))
            {
                // HttpClient's ResponseHeadersRead timeout ends at the headers.
                // Keep a separate deadline alive until the last body byte.
                deadline.CancelAfter(expected < 0 ? RequestTimeoutMilliseconds : FileTimeoutMilliseconds);
#if NET
                using (System.Net.Http.HttpClientHandler handler = new System.Net.Http.HttpClientHandler())
                {
                    handler.AllowAutoRedirect = false;
                    handler.AutomaticDecompression = DecompressionMethods.None;
                    handler.UseDefaultCredentials = false;
                    handler.UseProxy = false;
                    handler.MaxResponseHeadersLength = 64;
                    using (System.Net.Http.HttpClient client = new System.Net.Http.HttpClient(handler))
                    using (System.Net.Http.HttpRequestMessage request = new System.Net.Http.HttpRequestMessage(System.Net.Http.HttpMethod.Get, uri))
                    using (CancellationTokenSource headers = CancellationTokenSource.CreateLinkedTokenSource(deadline.Token))
                    {
                        client.Timeout = Timeout.InfiniteTimeSpan;
                        headers.CancelAfter(RequestTimeoutMilliseconds);
                        request.Headers.AcceptEncoding.ParseAdd("gzip");
                        request.Headers.Add("X-Zoo-Update-Capabilities", "optional-runtime-v1");
                        if (access != null) request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", access);
                        using (System.Net.Http.HttpResponseMessage response = Network(delegate {
                            return client.SendAsync(request, System.Net.Http.HttpCompletionOption.ResponseHeadersRead, headers.Token).GetAwaiter().GetResult();
                        }, token))
                        {
                            ValidateStatus(response.StatusCode);
                            bool gzip = IsGzip(String.Join(",", response.Content.Headers.ContentEncoding));
                            long length = response.Content.Headers.ContentLength ?? -1;
                            ValidateLength(length, maximum, expected, gzip);
                            if (wireLength != null) wireLength(length);
                            using (Stream input = Network(delegate { return response.Content.ReadAsStream(deadline.Token); }, token))
                                Copy(input, openOutput, maximum, expected, length, gzip, progress, deadline.Token, token);
                        }
                    }
                }
#else
                ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(uri);
                request.Method = "GET";
                request.AllowAutoRedirect = false;
                request.AutomaticDecompression = DecompressionMethods.None;
                request.Timeout = RequestTimeoutMilliseconds;
                request.ReadWriteTimeout = IdleTimeoutMilliseconds;
                request.UseDefaultCredentials = false;
                request.Proxy = null;
                request.Headers[HttpRequestHeader.AcceptEncoding] = "gzip";
                request.Headers["X-Zoo-Update-Capabilities"] = "optional-runtime-v1";
                if (access != null) request.Headers[HttpRequestHeader.Authorization] = "Bearer " + access;
                using (deadline.Token.Register(delegate { request.Abort(); }))
                using (HttpWebResponse response = Network(delegate { return (HttpWebResponse)request.GetResponse(); }, token))
                {
                    ValidateStatus(response.StatusCode);
                    bool gzip = IsGzip(response.ContentEncoding);
                    ValidateLength(response.ContentLength, maximum, expected, gzip);
                    if (wireLength != null) wireLength(response.ContentLength);
                    using (Stream input = response.GetResponseStream())
                        Copy(input, openOutput, maximum, expected, response.ContentLength, gzip, progress, deadline.Token, token);
                }
#endif
            }
        }

        private sealed class CountingStream : Stream
        {
            private readonly Stream input;
            private readonly CancellationToken deadline, token;
            private readonly long maximum;
            private readonly Action<long> progress;
            private readonly byte[] tail = new byte[8];
            internal long Received;

            internal CountingStream(Stream input, long maximum, Action<long> progress, CancellationToken deadline, CancellationToken token)
            {
                this.input = input; this.maximum = maximum; this.progress = progress; this.deadline = deadline; this.token = token;
            }
            public override int Read(byte[] buffer, int offset, int count)
            {
                int read;
#if NET
                using (CancellationTokenSource idle = CancellationTokenSource.CreateLinkedTokenSource(deadline))
                {
                    idle.CancelAfter(IdleTimeoutMilliseconds);
                    read = Network(delegate { return input.ReadAsync(buffer, offset, count, idle.Token).GetAwaiter().GetResult(); }, token);
                }
#else
                read = Network(delegate { deadline.ThrowIfCancellationRequested(); return input.Read(buffer, offset, count); }, token);
#endif
                token.ThrowIfCancellationRequested();
                long previous = Received;
                Received += read;
                if (Received > maximum) throw new InvalidDataException("更新网络正文超过长度限制。");
                for (int index = Math.Max(0, read - 8); index < read; index++) tail[(previous + index) % 8] = buffer[offset + index];
                if (read > 0 && progress != null) progress(Received);
                return read;
            }
            internal void ValidateGzip(uint crc, long expanded)
            {
                // GZipStream validates deflate/CRC errors. Explicitly check its
                // single-member trailer too: some host versions tolerate EOF
                // without a complete trailer. The server emits one gzip member.
                if (Received < 18) throw new InvalidDataException("更新 gzip 正文不完整。");
                uint expectedCrc = 0, expectedSize = 0;
                for (int index = 0; index < 4; index++)
                {
                    expectedCrc |= (uint)tail[(Received + index) % 8] << (8 * index);
                    expectedSize |= (uint)tail[(Received + index + 4) % 8] << (8 * index);
                }
                if (expectedCrc != crc || expectedSize != unchecked((uint)expanded))
                    throw new InvalidDataException("更新 gzip 正文 CRC 或长度校验失败。");
            }
            public override bool CanRead { get { return true; } }
            public override bool CanSeek { get { return false; } }
            public override bool CanWrite { get { return false; } }
            public override long Length { get { throw new NotSupportedException(); } }
            public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
            public override void Flush() { }
            public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
            public override void SetLength(long value) { throw new NotSupportedException(); }
            public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
        }

        private static readonly uint[] CrcTable = CreateCrcTable();
        private static uint[] CreateCrcTable()
        {
            uint[] table = new uint[256];
            for (uint index = 0; index < table.Length; index++)
            {
                uint value = index;
                for (int bit = 0; bit < 8; bit++) value = (value & 1) == 0 ? value >> 1 : (value >> 1) ^ 0xedb88320;
                table[index] = value;
            }
            return table;
        }

        private static void Copy(Stream input, Func<Stream> openOutput, long maximum, long expected, long wireLength,
            bool gzip, Action<long, long> progress, CancellationToken deadline, CancellationToken token)
        {
            // Only CountingStream's underlying HTTP reads translate to retryable
            // failures. Decoder, signed-content and disk failures fail directly.
            long expanded = 0;
            using (CountingStream wire = new CountingStream(input, gzip ? MaximumWireBytes(maximum) : maximum,
                delegate(long received) { if (progress != null) progress(received, expanded); }, deadline, token))
            using (Stream decoded = gzip ? (Stream)new GZipStream(wire, CompressionMode.Decompress, true) : wire)
            using (Stream output = openOutput())
            {
                byte[] buffer = new byte[65536];
                uint crc = 0xffffffff;
                while (true)
                {
                    token.ThrowIfCancellationRequested();
                    if (deadline.IsCancellationRequested) throw new NetworkFailure("更新正文传输超过总时限。", null);
                    int count = decoded.Read(buffer, 0, buffer.Length);
                    token.ThrowIfCancellationRequested();
                    if (count == 0) break;
                    expanded += count;
                    if (expanded > maximum) throw new InvalidDataException("下载文件超出签名清单长度。");
                    if (gzip) for (int index = 0; index < count; index++) crc = CrcTable[(crc ^ buffer[index]) & 0xff] ^ (crc >> 8);
                    output.Write(buffer, 0, count);
                    if (progress != null) progress(wire.Received, expanded);
                }
                // Read through HTTP EOF, including the gzip trailer and any
                // trailing bytes, so accounting and Content-Length stay exact.
                if (gzip) while (wire.Read(buffer, 0, buffer.Length) != 0) { }
                if (wireLength >= 0 && wire.Received != wireLength) throw new NetworkFailure("更新网络正文下载不完整。", null);
                if (gzip) wire.ValidateGzip(~crc, expanded);
                if (expected >= 0 && expanded != expected) throw new InvalidDataException("下载文件长度与签名清单不符。");
                FileStream file = output as FileStream;
                if (file != null) file.Flush(true);
            }
        }
    }
}
