#!/bin/bash
# Build a local, self-contained Mac bundle. The default deployment targets the local website.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
case "$(uname -sm)" in
  "Darwin arm64") rid=osx-arm64 ;;
  "Darwin x86_64") rid=osx-x64 ;;
  *) echo "请在 macOS 上构建。" >&2; exit 1 ;;
esac
server=${1:-http://127.0.0.1:4190}
if ! command -v dotnet >/dev/null && [[ -x "$HOME/.dotnet/dotnet" ]]; then export PATH="$HOME/.dotnet:$PATH"; fi
mkdir -p build run/companion-mac
stage=$(mktemp -d "$root/build/mac-publish.XXXXXX")
trap 'rm -rf "$stage"' EXIT
bundle="$stage/package/Zoo.app"
contents="$bundle/Contents"
app="$contents/MacOS"
mkdir -p "$app" "$contents/Resources"
cp src/main/companion/Agent/packages.lock.json "$stage/Agent.lock.json"
for project in Agent Desktop; do
  dotnet publish "src/main/companion/$project/$project.csproj" -c Release -r "$rid" --self-contained true \
    -p:DebugType=None -p:DebugSymbols=false -p:NuGetLockFilePath="$stage/$project.lock.json" -o "$app"
done
clang -fobjc-arc -O2 -framework AppKit src/main/companion/Platform/Mac/Identity/read-identity.m -o "$app/Zoo.Identity"
node --input-type=module - "$server" "$app/deployment.json" <<'JS'
import {writeFileSync} from 'node:fs';
const url = new URL(process.argv[2]);
if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
    !(url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
  throw Error('站点必须为 HTTPS 或回环 HTTP 地址');
writeFileSync(process.argv[3], JSON.stringify({serverUrl:url.origin})+'\n');
JS
version=$(/usr/bin/xmllint --xpath 'string(/Project/PropertyGroup/Version)' src/main/companion/Desktop/Desktop.csproj)
cat > "$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>asia.pinkyudeer.zoo.companion</string>
<key>CFBundleName</key><string>动物园伴侣</string>
<key>CFBundleExecutable</key><string>Zoo.Desktop</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>$version</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$contents/Info.plist"
install -m 755 scripts/companion/mac-login-item.sh "$contents/Resources/mac-login-item.sh"
node scripts/companion/check-single-entry.mjs "$stage/package" --entry Zoo.app
destination="$root/run/companion-mac/Zoo.app"
if [[ -e "$destination" ]]; then
  [[ -f "$destination/Contents/Resources/mac-login-item.sh" ]] || { echo "已有其他 Zoo.app，保留原文件。" >&2; exit 1; }
  mv "$destination" "$stage/previous.app"
fi
if ! mv "$bundle" "$destination"; then
  if [[ -d "$stage/previous.app" ]]; then mv "$stage/previous.app" "$destination"; fi
  exit 1
fi
node scripts/companion/check-single-entry.mjs "$root/run/companion-mac" --entry Zoo.app
echo "$destination"
