#!/bin/bash
# The release flow against a running Igor (e.g. k8s/test-cluster.sh): plan a version, two builds through the ImageBuilder
# scripts, the second replaces the first, release with a reason, text in the ImageWriter feed.
#   URL=http://igor.localhost:8088 PW=… IMAGEBUILDER=~/OpenHD-ImageBuilder ci/release-live-test.sh
set -euo pipefail
: "${URL:?}" "${PW:?admin password}" "${IMAGEBUILDER:?checkout of OpenHD-ImageBuilder with scripts/publish_igor.sh}"
bad=0; ok() { if eval "$1"; then echo "ok   $2"; else echo "FAIL $2"; bad=$((bad + 1)); fi; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
jwt=$(curl -sf "$URL/api/auth/login" -H 'Content-Type: application/json' -d "$(jq -n --arg p "$PW" '{username:"admin",password:$p}')" | jq -er .token)
api() { curl -sS -H "Authorization: Bearer $jwt" -H 'Content-Type: application/json' "$@"; }
version="9.$(date +%s)"

ci=$(api "$URL/api/ci-tokens" -d '{"name":"release-live-test","channels":["NIGHTLY","TESTING"]}')
token=$(jq -er .token <<<"$ci"); tokenId=$(jq -er .id <<<"$ci")
release=$(api "$URL/api/releases" -d "$(jq -n --arg v "$version" '{version:$v,title:"Live test",notes:"## What is new\n\n- Everything"}')" | jq -er .id)
ok '[ -n "$release" ]' "planned $version"

build() { # run-id file-content
  dd if=/dev/urandom of="$work/disk.img" bs=1M count=3 status=none
  ( cd "$IMAGEBUILDER"
    export GITHUB_RUN_ID=$1 GITHUB_RUN_ATTEMPT=1 GITHUB_RUN_NUMBER=7 GITHUB_REF_TYPE=branch GITHUB_REF_NAME=dev-release GITHUB_ENV="$work/env"
    : >"$work/env"; IMAGE_RELEASE=$version IGOR_CHANNEL=testing bash scripts/prepare_release.sh >/dev/null
    git checkout -q last.release 2>/dev/null || true
    set -a; . "$work/env"; set +a
    cp "$work/disk.img" "$work/openhd-image-x20-$1.img"
    IGOR_URL=$URL IGOR_TOKEN=$token IMAGE_RELEASE=$version IGOR_CHANNEL=testing bash scripts/publish_igor.sh x20 image "$work/openhd-image-x20-$1.img" 2>&1 | tail -1 )
}
build 5001
ok '[ "$(api "$URL/api/releases/$release" | jq -r ".status + \" \" + (.files | length | tostring)")" = "PUBLISHED 1" ]' "first build is with testers"
build 5002
r=$(api "$URL/api/releases/$release")
ok '[ "$(jq -r "[.files[] | select(.trashed | not) | .build] | join(\",\")" <<<"$r")" = "5002-1" ]' "second build replaces the first"
ok '[ "$(jq -r "[.files[] | select(.trashed) | .build] | join(\",\")" <<<"$r")" = "5001-1" ]' "first build is in the trash"
ok '[ "$(jq -r .branch <<<"$r")" = dev-release ]' "branch from the run"

out=$(api "$URL/api/releases/$release/promote" -d '{"channel":"RELEASE","reason":"live test of the release flow"}')
ok '[ "$(jq -r .channel <<<"$out")" = RELEASE ]' "released"
feed=$(curl -sf "$URL/api/imagewriter/catalog")
ok 'jq -e --arg v "$version" ".releases[] | select(.version == \$v) | .notes | contains(\"Everything\")" <<<"$feed" >/dev/null' "text in the ImageWriter feed"
ok 'jq -e --arg v "$version" "[.images[] | select(.version == \$v)] | length == 1" <<<"$feed" >/dev/null' "one image offered"
ok 'jq -e ".manufacturers | length > 0" <<<"$feed" >/dev/null' "manufacturers in the feed"
ok '[ "$(curl -s -o /dev/null -w "%{http_code}" "$URL/api/ci/releases" -H "Authorization: Bearer $token" -H "Content-Type: application/json" -d "{\"version\":\"$version\",\"channel\":\"TESTING\",\"build\":\"9\"}")" = 409 ]' "a released version takes no new builds"

# Clean up: the release goes into the trash, the token is revoked
api -X DELETE "$URL/api/releases/$release" >/dev/null; api -X DELETE "$URL/api/ci-tokens/$tokenId" >/dev/null
[ $bad = 0 ] && echo "all ok" || { echo "$bad FAILED"; exit 1; }
