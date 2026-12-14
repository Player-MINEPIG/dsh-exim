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
    assert {t.name for t in await server.mcp.list_tools()} == {"frames", "subtitle", "search"}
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
        assert await server.resolve("https://bili2233.cn/X123abc?share=secret") == bv
        get.assert_called_with("https://bili2233.cn/X123abc", allow_redirects=False)
        response.headers = {"Location": link + "?p=2"}
        await rejects(server.resolve("https://bili2233.cn/X123abc"))
        response.headers = {"Location": "http://127.0.0.1/"}
        await rejects(server.resolve("https://b23.tv/xyz"))
        assert get.call_count == 4
        for url in ("https://bili2233.cn.evil.org/x", "https://bili2233.cn@localhost/x"):
            await rejects(server.resolve(url))
        for url in ("https://pic.ugcimg.cn.evil.org/x", "https://pic.ugcimg.cn/../test",
                    "https://localhost/preview", "http://pic.ugcimg.cn/x"):
            assert await server.card_preview(url) is None
        assert get.call_count == 4
    for args in ({"num": 7}, {"at": [1] * 7}, {"at": [-1]}, {"at": [float("nan")]}):
        await rejects(server.frames(bv, **args))
    with patch.object(server.scroll, "load_credential", return_value=None):
        assert "凭据" in await server.subtitle(bv)
    with patch.object(server.scroll, "load_credential", return_value=True), \
         patch.object(server.scroll, "bili_subtitle", AsyncMock(return_value=json.dumps({"text": "字" * 12001}))):
        result = json.loads(await server.subtitle(bv))
        assert len(result["text"]) == 12000 and result["truncated"]
    await rejects(server.search("   "))
    await rejects(server.search("a" * 161))
    rows = [{"bvid": bv, "title": "卡片 标题"}, {"bvid": "BV1GNxz6YE1C", "title": "类似"}]
    with patch.object(server.scroll, "bili_search", AsyncMock(return_value=json.dumps({"videos": rows}))):
        result = json.loads(await server.search("卡片标题"))
        assert result["matched_bvid"] == bv
        assert json.loads(await server.search("其他标题"))["matched_bvid"] is None
    rows[1]["title"] = rows[0]["title"]
    assert server.match_video("卡片标题", rows) is None
    rows[0]["cover"] = "similar"
    assert server.match_video("卡片标题", rows) == bv
    rows[1]["cover"] = "similar"
    assert server.match_video("卡片标题", rows) is None
    rows[0]["cover"] = "different"
    assert server.match_video("卡片标题", rows[:1]) is None
    with patch.object(server.scroll, "bili_search", AsyncMock(side_effect=RuntimeError("private value"))):
        failure = await server.search("测试")
        assert "private" not in failure and json.loads(failure)["matched_bvid"] is None
    print("bili-scroll checks passed")


asyncio.run(main())
