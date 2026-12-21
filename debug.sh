#!/usr/bin/env bash
set -euo pipefail

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
debug_directory="${script_directory}/_debug"
port="${PORT:-8000}"

esbuild "${script_directory}/text-editor.ts" \
	--bundle \
	--format=esm \
	--target=es2022 \
	--outfile="${debug_directory}/text-editor.js"

echo "serving ${debug_directory} at http://localhost:${port}"

python3 -m http.server "${port}" --directory "${debug_directory}"
