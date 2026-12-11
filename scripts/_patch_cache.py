"""Фикс кэша WebView: Cache-Control no-cache для / и /static/ + ?v= в index.html.

Запуск: python scripts/_patch_cache.py
"""
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
VERSION = "20261211-cache1"


def patch_app():
    path = ROOT / "server" / "app.py"
    raw = path.read_bytes()
    crlf = b"\r\n" in raw
    text = raw.decode("utf-8").replace("\r\n", "\n")

    old_index = (
        "async def index(request: web.Request) -> web.Response:\n"
        '    return web.FileResponse(WEBAPP_DIR / "index.html")'
    )
    new_index = (
        "@web.middleware\n"
        "async def cache_middleware(request: web.Request, handler):\n"
        '    """Статика и главная страница: всегда ревалидировать с сервером.\n'
        "\n"
        "    Без Cache-Control WebView Telegram держит старые app.js по эвристике\n"
        "    от Last-Modified, и обновления интерфейса не доходят до телефонов.\n"
        '    """\n'
        "    response = await handler(request)\n"
        '    if request.path == "/" or request.path.startswith("/static/"):\n'
        '        response.headers["Cache-Control"] = "no-cache, must-revalidate"\n'
        "    return response\n"
        "\n"
        "\n"
        "async def index(request: web.Request) -> web.Response:\n"
        '    response = web.FileResponse(WEBAPP_DIR / "index.html")\n'
        '    response.headers["Cache-Control"] = "no-cache, must-revalidate"\n'
        "    return response"
    )
    assert text.count(old_index) == 1, "index handler not found exactly once"
    text = text.replace(old_index, new_index)

    old_append = "    app.middlewares.append(errors_middleware)"
    new_append = old_append + "\n    app.middlewares.append(cache_middleware)"
    assert text.count(old_append) == 1, "middleware append not found exactly once"
    text = text.replace(old_append, new_append)

    if crlf:
        text = text.replace("\n", "\r\n")
    path.write_bytes(text.encode("utf-8"))
    print("server/app.py patched, crlf =", crlf)


def patch_index():
    path = ROOT / "webapp" / "index.html"
    raw = path.read_bytes()
    crlf = b"\r\n" in raw
    text = raw.decode("utf-8").replace("\r\n", "\n")

    def repl(m):
        return f"{m.group(1)}?v={VERSION}"

    text2, n = re.subn(r"(/static/[\w.\-]+)(?!\?v=)", repl, text)
    assert n >= 7, f"expected >=7 static refs, got {n}"
    if crlf:
        text2 = text2.replace("\n", "\r\n")
    path.write_bytes(text2.encode("utf-8"))
    print(f"webapp/index.html patched, {n} refs, crlf =", crlf)


if __name__ == "__main__":
    patch_app()
    patch_index()
    print("OK")
