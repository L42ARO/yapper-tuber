# Builds yapper.exe's icons from web/favicon.svg:
#   yapper/icons/yapper.ico  - the executable's icon (16 to 256 px)
#   yapper/icons/window.rgba - 64x64 raw RGBA for the overlay window icon
# Usage: python media/make-icons.py   (needs Google Chrome and Pillow)
import os, pathlib, subprocess, tempfile
from PIL import Image

root = pathlib.Path(__file__).resolve().parent.parent
svg = root / "web" / "favicon.svg"
out = root / "yapper" / "icons"
chrome = next(p for p in [
    os.path.expandvars(r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
    os.path.expandvars(r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),
    os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
] if os.path.isfile(p))

with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    page = tmp / "icon.html"
    page.write_text(
        '<html><body style="margin:0;background:transparent">'
        f'<img src="{svg.as_uri()}" width="512" height="512" style="display:block">'
        "</body></html>"
    )
    shot = tmp / "icon.png"
    subprocess.run([
        chrome, "--headless=new", "--disable-gpu", f"--user-data-dir={tmp / 'profile'}",
        "--default-background-color=00000000", "--hide-scrollbars",
        "--window-size=512,512", f"--screenshot={shot}", page.as_uri(),
    ], check=True, timeout=120, capture_output=True)
    big = Image.open(shot).convert("RGBA").crop((0, 0, 512, 512))

out.mkdir(parents=True, exist_ok=True)
big.resize((256, 256), Image.LANCZOS).save(
    out / "yapper.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
(out / "window.rgba").write_bytes(big.resize((64, 64), Image.LANCZOS).tobytes())
print("wrote", out / "yapper.ico", "and", out / "window.rgba")
