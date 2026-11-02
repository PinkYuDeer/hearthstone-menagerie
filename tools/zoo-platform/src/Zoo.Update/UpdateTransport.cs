// Shared with the Framework bootstrap. Keep C# 5 compatibility.
#if NET
#pragma warning disable CS8600, CS8602, CS8603, CS8604, CS8625, SYSLIB0014
#endif
using System;
using System.IO;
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
                throw new IOException("更新下载需要登录。请重新登录后重试；旧版伴侣请从已登录的网站下载完整新版。");
            if (status == HttpStatusCode.RequestTimeout || (int)status == 429 || (int)status >= 500)
                throw new NetworkFailure("更新服务暂时不可用。", null);
            if (status != HttpStatusCode.OK) throw new InvalidDataException("更新服务返回无效响应。");
        }

        private static void ValidateLength(long length, long maximum, long expected)
        {
            if (length > maximum || (length >= 0 && expected >= 0 && length != expected))
                throw new InvalidDataException("下载文件长度与签名清单不符。");
        }

        internal static byte[] Fetch(Uri uri, int maximum, CancellationToken token, string access)
        {
            using (MemoryStream output = new MemoryStream())
            {
                Transfer(uri, maximum, -1, delegate { return output; }, null, token, access);
                return output.ToArray();
            }
        }

        internal static void Download(Uri uri, UpdateFile file, Func<Stream> openOutput,
            Action<long> progress, CancellationToken token, string access)
        {
            Transfer(uri, file.Bytes, file.Bytes, openOutput, progress, token, access);
        }

        private static void Transfer(Uri uri, long maximum, long expected, Func<Stream> openOutput,
            Action<long> progress, CancellationToken token, string access)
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
                        if (access != null) request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", access);
                        using (System.Net.Http.HttpResponseMessage response = Network(delegate {
                            return client.SendAsync(request, System.Net.Http.HttpCompletionOption.ResponseHeadersRead, headers.Token).GetAwaiter().GetResult();
                        }, token))
                        {
                            ValidateStatus(response.StatusCode);
                            ValidateLength(response.Content.Headers.ContentLength ?? -1, maximum, expected);
                            using (Stream input = Network(delegate { return response.Content.ReadAsStream(deadline.Token); }, token))
                                Copy(input, openOutput, maximum, expected, progress, deadline.Token, token);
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
                if (access != null) request.Headers[HttpRequestHeader.Authorization] = "Bearer " + access;
                using (deadline.Token.Register(delegate { request.Abort(); }))
                using (HttpWebResponse response = Network(delegate { return (HttpWebResponse)request.GetResponse(); }, token))
                {
                    ValidateStatus(response.StatusCode);
                    ValidateLength(response.ContentLength, maximum, expected);
                    using (Stream input = response.GetResponseStream())
                        Copy(input, openOutput, maximum, expected, progress, deadline.Token, token);
                }
#endif
            }
        }

        private static void Copy(Stream input, Func<Stream> openOutput, long maximum, long expected,
            Action<long> progress, CancellationToken deadline, CancellationToken token)
        {
            // Only network reads are translated into retryable failures. Disk
            // access, signed lengths and hashes must never trigger network retries.
            using (Stream output = openOutput())
            {
                byte[] buffer = new byte[65536];
                long received = 0;
                while (true)
                {
                    int count;
#if NET
                    using (CancellationTokenSource idle = CancellationTokenSource.CreateLinkedTokenSource(deadline))
                    {
                        idle.CancelAfter(IdleTimeoutMilliseconds);
                        count = Network(delegate { return input.ReadAsync(buffer, 0, buffer.Length, idle.Token).GetAwaiter().GetResult(); }, token);
                    }
#else
                    count = Network(delegate { deadline.ThrowIfCancellationRequested(); return input.Read(buffer, 0, buffer.Length); }, token);
#endif
                    token.ThrowIfCancellationRequested();
                    if (count == 0) break;
                    received += count;
                    if (received > maximum) throw new InvalidDataException("下载文件超出签名清单长度。");
                    output.Write(buffer, 0, count);
                    if (progress != null) progress(received);
                }
                if (expected >= 0 && received != expected) throw new NetworkFailure("更新文件下载不完整。", null);
                FileStream file = output as FileStream;
                if (file != null) file.Flush(true);
            }
        }
    }
}
