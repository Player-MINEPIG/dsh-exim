"""Run with the dedicated bili/venv and pass the install directory."""
import asyncio
import json
import sys
from unittest.mock import AsyncMock, MagicMock, patch

sys.path.insert(0, sys.argv[1])
import server


async def rejects(call):
    try:
        await call
    except ValueError:
        return
    raise AssertionError("invalid request accepted")


async def main():
    assert {t.name for t in await server.mcp.list_tools()} == {"frames", "subtitle"}
    bv = "BV1GNxz6YE1B"
    link = "https://www.bilibili.com/video/" + bv
    assert await server.resolve(bv) == await server.resolve(link + "/?p=1") == bv
    for bad in (link + "?p=2", link + "?p=1&p=2", "https://b23.tv@localhost/x",
                "https://b23.tv/../", "file:///tmp", "https://localhost/" + bv):
        await rejects(server.resolve(bad))
    with patch.object(server.aiohttp, "ClientSession") as client:
        get = client.return_value.__aenter__.return_value.get = MagicMock()
        response = get.return_value.__aenter__.return_value
        response.status = 302
        response.headers = {"Location": link}
        assert await server.resolve("http://b23.tv/xyz?share=secret") == bv
        get.assert_called_once_with("https://b23.tv/xyz", allow_redirects=False)
        response.headers = {"Location": "http://127.0.0.1/"}
        await rejects(server.resolve("https://b23.tv/xyz"))
        assert get.call_count == 2
    for args in ({"num": 7}, {"at": [1] * 7}, {"at": [-1]}, {"at": [float("nan")]}):
        await rejects(server.frames(bv, **args))
    with patch.object(server.scroll, "load_credential", return_value=None):
        assert "凭据" in await server.subtitle(bv)
    with patch.object(server.scroll, "load_credential", return_value=True), \
         patch.object(server.scroll, "bili_subtitle", AsyncMock(return_value=json.dumps({"text": "字" * 12001}))):
        result = json.loads(await server.subtitle(bv))
        assert len(result["text"]) == 12000 and result["truncated"]
    print("bili-scroll checks passed")


asyncio.run(main())
