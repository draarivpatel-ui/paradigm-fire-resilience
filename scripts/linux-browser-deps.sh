#!/usr/bin/env bash
# Unprivileged Ubuntu dependency extraction for a run-remote WSL job. Source this file.
set -euo pipefail

probe_browser() {
  node - <<'NODE' >/dev/null 2>&1
const { chromium } = require('playwright');
(async () => { const b = await chromium.launch({ headless: true }); await b.close(); })().catch(() => process.exit(1));
NODE
}

if probe_browser; then
  echo 'browser dependencies already usable'
  return 0 2>/dev/null || exit 0
fi

root="$PWD/.browser-linux-libs"
mkdir -p "$root/debs" "$root/root"
initial=(
  libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libatspi2.0-0t64 libcairo2 libcups2t64
  libdbus-1-3 libdrm2 libgbm1 libglib2.0-0t64 libnspr4 libnss3 libpango-1.0-0 libx11-6 libxcb1
  libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 libfontconfig1 libfreetype6 fonts-liberation
)
{
  printf '%s\n' "${initial[@]}"
  for pkg in "${initial[@]}"; do
    apt-cache depends --recurse --no-recommends --no-suggests --no-conflicts --no-breaks --no-replaces --no-enhances "$pkg" 2>/dev/null |
      awk '/^  (Pre)?Depends: / { print $2 }'
  done
} | sed 's/[<>|].*$//' | awk 'NF' | sort -u > "$root/packages.txt"

count=0
while IFS= read -r pkg; do
  if (cd "$root/debs" && apt-get download "$pkg" >/dev/null 2>&1); then count=$((count + 1)); fi
done < "$root/packages.txt"
for deb in "$root"/debs/*.deb; do
  [ -e "$deb" ] && dpkg-deb -x "$deb" "$root/root"
done
export LD_LIBRARY_PATH="$root/root/usr/lib/x86_64-linux-gnu:$root/root/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
echo "browser dependency packages extracted: $count"
if ! probe_browser; then
  exe=$(node -e "console.log(require('playwright').chromium.executablePath())" 2>/dev/null || true)
  echo 'browser dependency probe still failed'
  [ -n "$exe" ] && ldd "$exe" 2>/dev/null | grep 'not found' || true
  exit 1
fi
echo 'browser dependency probe passed'
