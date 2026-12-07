#!/usr/bin/env bash
# The Kokoro voice model (Apache-2.0) used for the narration, from the kokoro-onnx project's GitHub release, checked
# against known checksums. Into ../tts-models by default (KOKORO_DIR to change). Then: pip install kokoro-onnx soundfile
set -euo pipefail
dir=${KOKORO_DIR:-$(cd "$(dirname "$0")/../.." && pwd)/tts-models}
mkdir -p "$dir"
base=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
while read -r sum file; do
  if [[ ! -f $dir/$file ]]; then
    curl -fsSL --retry 3 -o "$dir/$file.part" "$base/$file"
    mv "$dir/$file.part" "$dir/$file"
  fi
  echo "$sum  $dir/$file" | sha256sum -c --quiet || { echo "checksum mismatch: $file" >&2; rm -f "$dir/$file"; exit 1; }
done <<'SUMS'
7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5 kokoro-v1.0.onnx
bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d voices-v1.0.bin
SUMS
echo "voice model ready in $dir"
