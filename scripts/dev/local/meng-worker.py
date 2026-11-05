"""Run the tavern ASGI API over stdin/stdout; no TCP listener is opened."""
import asyncio
import base64
import json
import sys

from wechat_group_stats.tavern_web import create_app


async def dispatch(app, message):
    completed = asyncio.Event()
    received = False
    response = {"id": message["id"], "status": 500, "headers": [], "body": ""}
    chunks = []

    async def receive():
        nonlocal received
        if not received:
            received = True
            return {"type": "http.request", "body": base64.b64decode(message["body"]), "more_body": False}
        await completed.wait()
        return {"type": "http.disconnect"}

    async def send(event):
        if event["type"] == "http.response.start":
            response["status"] = event["status"]
            response["headers"] = [[name.decode("latin-1"), value.decode("latin-1")] for name, value in event["headers"]]
        elif event["type"] == "http.response.body":
            chunks.append(event.get("body", b""))
            if not event.get("more_body", False):
                completed.set()

    scope = {"type": "http", "asgi": {"version": "3.0", "spec_version": "2.3"},
             "http_version": "1.1", "method": message["method"], "scheme": "http",
             "path": message["path"], "raw_path": message["path"].encode("utf-8"),
             "query_string": message["query"].encode("ascii"), "root_path": "",
             "headers": [(name.encode("latin-1"), value.encode("latin-1")) for name, value in message["headers"]],
             "server": ("localhost", 4173), "client": ("127.0.0.1", 0)}
    try:
        await app(scope, receive, send)
        response["body"] = base64.b64encode(b"".join(chunks)).decode("ascii")
    except Exception:
        response.update(status=500, headers=[["content-type", "application/json; charset=utf-8"]],
                        body=base64.b64encode('{"error":"小酒馆服务处理失败，请重试"}'.encode()).decode())
    return response


async def run():
    app = create_app(sys.argv[1])
    # Requests are short JSON API operations; static assets stream from Node.
    # Sequential dispatch preserves the room revision order and bounds memory.
    while line := await asyncio.to_thread(sys.stdin.buffer.readline):
        result = await dispatch(app, json.loads(line))
        sys.stdout.write(json.dumps(result, ensure_ascii=True) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    asyncio.run(run())
