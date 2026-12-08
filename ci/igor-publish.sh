#!/bin/bash
# Uploads images to Igor and publishes them. Needs curl, jq and, depending on the files, xz/gzip/unzip.
set -euo pipefail

usage() {
  cat >&2 <<'U'
Usage: IGOR_URL=https://… IGOR_TOKEN=igor_ci_… igor-publish.sh OPTIONS FILE...
  --channel nightly|testing|release   required
  --version VERSION                   required, e.g. 2.7.0 or 2.7.0-nightly.20261208
  --category NAME                     required with files: group in the ImageWriter, e.g. "Raspberry Pi"
  --name NAME                         shown in the ImageWriter (default: file name)
  --description TEXT, --icon URL, --init-format FORMAT
  --draft                             upload only, publish later (several build jobs for one version)
Without files: publish what has been uploaded with --draft.
U
  exit 2
}

channel='' version='' category='' name='' description='' icon='' init=systemd publish=true files=()
while [ $# -gt 0 ]; do
  case "$1" in
    --draft) publish=false; shift ;;
    --channel|--version|--category|--name|--description|--icon|--init-format)
      [ $# -ge 2 ] || usage
      case "$1" in
        --channel) channel=${2^^} ;; --version) version=$2 ;; --category) category=$2 ;; --name) name=$2 ;;
        --description) description=$2 ;; --icon) icon=$2 ;; --init-format) init=$2 ;;
      esac
      shift 2 ;;
    --) shift; files+=("$@"); break ;;
    -*) usage ;;
    *) files+=("$1"); shift ;;
  esac
done
: "${IGOR_URL:?}" "${IGOR_TOKEN:?}"
[ -n "$channel" ] && [ -n "$version" ] || usage
[ ${#files[@]} -eq 0 ] || [ -n "$category" ] || usage
for f in "${files[@]}"; do [ -f "$f" ] || { echo "Not a file: $f" >&2; exit 1; }; done

# The token goes through a file descriptor, so it does not show up in the process list
api() { # path json
  curl -sS --fail-with-body --retry 3 -K <(printf 'header = "Authorization: Bearer %s"\n' "$IGOR_TOKEN") \
    -H 'Content-Type: application/json' -d "$2" "${IGOR_URL%/}/api/ci/releases$1" || { echo >&2; return 1; }
}

unpack() {
  case "$1" in
    *.xz) xz -dc -- "$1" ;;
    *.gz) gzip -dc -- "$1" ;;
    *.zip) unzip -p "$1" ;;
    *) cat -- "$1" ;;
  esac
}

build_url=''
[ -z "${GITHUB_RUN_ID:-}" ] || build_url="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
answer=$(api '' "$(jq -n --arg v "$version" --arg c "$channel" --arg s "${GITHUB_SHA:-}" --arg b "$build_url" \
  '{version:$v, channel:$c, commit:$s} + (if $b == "" then {} else {buildUrl:$b} end)')") || { echo "$answer" >&2; exit 1; }
id=$(jq -er .id <<<"$answer")

for f in "${files[@]}"; do
  file=$(basename "$f")
  echo "$file: checking" >&2
  sha=$(sha256sum <"$f" | cut -d' ' -f1)
  tmp=$(mktemp -d)
  unpack "$f" | tee >(wc -c >"$tmp/size") | sha256sum | cut -d' ' -f1 >"$tmp/sha"
  until [ -s "$tmp/size" ]; do sleep 0.1; done
  answer=$(api "/$id/files" "$(jq -n --arg filename "$file" --argjson size "$(stat -c %s "$f")" --arg sha256 "$sha" \
    --argjson extractSize "$(tr -d ' ' <"$tmp/size")" --arg extractSha256 "$(cat "$tmp/sha")" --arg name "${name:-$file}" \
    --arg description "$description" --arg icon "$icon" --arg category "$category" --arg initFormat "$init" \
    '$ARGS.named')") || { echo "$answer" >&2; exit 1; }
  rm -r "$tmp"
  headers=()
  while IFS= read -r h; do headers+=(-H "$h"); done < <(jq -r '.upload.headers | to_entries[] | "\(.key): \(.value)"' <<<"$answer")
  echo "$file: uploading" >&2
  curl -sS --fail-with-body --retry 3 -H 'Content-Type:' "${headers[@]}" -T "$f" "$(jq -er .upload.url <<<"$answer")" >&2
done

if $publish; then
  answer=$(api "/$id/publish" '{}') || { echo "$answer" >&2; exit 1; }
  echo "Published $version to ${channel,,}" >&2
else
  echo "Uploaded to draft $version" >&2
fi
