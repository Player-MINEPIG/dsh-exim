#!/bin/sh
set -eu
umask 077
dest=${1:?Specify a dedicated installation directory}
mkdir -p "$dest"
pin=9af983215cfe82117dff870b0d38021e53d18975
tmp=$(mktemp "$dest/scroll.XXXXXXXX")
trap 'rm -f "$tmp"' EXIT
curl -fsSL "https://raw.githubusercontent.com/c1overzz/dsh-bili-scroll/$pin/vendor/bilibili-mcp/mcp_server.py" -o "$tmp"
python3 -c 'import hashlib, sys
if hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest() != "a88ad4e478a519b13ee0fadedfe93aa448057d8e8b562176928adfabbfdcdea6":
    sys.exit("Unexpected bili-scroll checksum")' "$tmp"
set -- 'bilibili-api-python==17.4.2' 'mcp==1.30.0' 'aiohttp>=3.9.0' 'qrcode[pil]>=8.0' 'Pillow>=9.0'
if command -v uv >/dev/null; then
    test -x "$dest/venv/bin/python" || uv venv --python 3.12 "$dest/venv"
    uv pip install --python "$dest/venv/bin/python" "$@"
else
    python3 -m venv "$dest/venv"
    "$dest/venv/bin/python" -m pip install "$@"
fi
mv "$tmp" "$dest/mcp_server.py"
cp "$(dirname "$0")/server.py" "$dest/server.py"
