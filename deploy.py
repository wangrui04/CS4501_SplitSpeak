from pathlib import Path

from fastapi import HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.main import get_app

app = get_app()

DIST = Path(__file__).resolve().parent / "dist"

app.mount(
    "/assets",
    StaticFiles(directory=DIST / "assets"),
    name="assets",
)


@app.middleware("http")
async def frontend_security_headers(request, call_next):
    response = await call_next(request)

    path = request.url.path

    if not path.startswith("/api/") and path != "/health":
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; "
            "font-src 'self' data:; "
            "connect-src 'self'; "
            "frame-ancestors 'none';"
        )

    return response


@app.get("/{path:path}", include_in_schema=False)
async def serve_frontend(path: str):
    if path == "api" or path.startswith("api/"):
        raise HTTPException(status_code=404)

    file_path = (DIST / path).resolve()

    if file_path.is_relative_to(DIST) and file_path.is_file():
        return FileResponse(file_path)

    return FileResponse(DIST / "index.html")