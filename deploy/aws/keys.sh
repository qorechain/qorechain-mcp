#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Issue, list and revoke API keys for the QoreChain MCP server deployed with
# deploy/aws/template.yaml.
#
# A key is 32 random bytes in hex. Only its SHA-256 hash is registered in API
# Gateway (as the API key value, attached to the standard usage plan); the
# plaintext key is written once to a file readable only by you, to hand to the
# client. It is never printed, logged or stored by AWS.
#
#   deploy/aws/keys.sh issue  --stack NAME --name LABEL [--out FILE] [--plan-id ID]
#   deploy/aws/keys.sh list   --stack NAME
#   deploy/aws/keys.sh revoke --stack NAME --name LABEL      (disables the key)
#   deploy/aws/keys.sh enable --stack NAME --name LABEL
#   deploy/aws/keys.sh delete --stack NAME --name LABEL      (removes it for good)
#
# Uses the AWS CLI with your usual AWS_PROFILE / AWS_REGION. LABEL names the
# key holder (letters, digits, dot, dash, underscore). The key is hashed with
# `qorechain-mcp hash-key` (the local build if present, else npx).

set -euo pipefail

usage() { sed -n '4,20p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

cmd="${1:-}"; shift || true
stack=""; name=""; out=""; plan_id=""
while [ $# -gt 0 ]; do
  case "$1" in
    --stack) stack="${2:-}"; shift 2 ;;
    --name) name="${2:-}"; shift 2 ;;
    --out) out="${2:-}"; shift 2 ;;
    --plan-id) plan_id="${2:-}"; shift 2 ;;
    -h|--help) usage ;;
    *) echo "keys.sh: unknown option $1" >&2; usage ;;
  esac
done
[ -n "$cmd" ] && [ -n "$stack" ] || usage

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"

output() {
  aws cloudformation describe-stacks --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

prefix() { output ServerFunctionName; }

key_name() {
  case "$name" in
    ''|*[!A-Za-z0-9._-]*) echo "keys.sh: --name must use letters, digits, dot, dash or underscore" >&2; exit 2 ;;
  esac
  echo "$(prefix)-key-$name"
}

key_id_by_name() {
  aws apigateway get-api-keys --name-query "$1" --query "items[?name=='$1'].id | [0]" --output text
}

hash_key() {
  if [ -f "$repo/packages/server/dist/bin.js" ]; then
    node "$repo/packages/server/dist/bin.js" hash-key
  else
    npx -y @qorechain/mcp hash-key
  fi
}

case "$cmd" in
  issue)
    full="$(key_name)"
    if [ "$(key_id_by_name "$full")" != "None" ]; then
      echo "keys.sh: a key named $full already exists" >&2; exit 1
    fi
    [ -n "$plan_id" ] || plan_id="$(output StandardUsagePlanId)"
    [ -n "$out" ] || out="./$name.key"
    [ ! -e "$out" ] || { echo "keys.sh: $out already exists" >&2; exit 1; }

    umask 077
    key="$(openssl rand -hex 32)"
    hash="$(printf '%s' "$key" | hash_key)"
    check="$(printf '%s' "$key" | openssl dgst -sha256 -r | cut -d' ' -f1)"
    [ "$hash" = "$check" ] || { echo "keys.sh: hash mismatch, aborting" >&2; exit 1; }

    id="$(aws apigateway create-api-key --name "$full" --value "$hash" --enabled \
      --description "QoreChain MCP API key ($name)" \
      --tags "holder=$name,created=$(date -u +%Y-%m-%d)" --query id --output text)"
    aws apigateway create-usage-plan-key --usage-plan-id "$plan_id" --key-type API_KEY --key-id "$id" >/dev/null
    printf '%s\n' "$key" > "$out"
    unset key
    echo "issued $full (id $id) on usage plan $plan_id"
    echo "plaintext key written to $out (mode 600); hand it to the client, then delete the file"
    echo "client header: Authorization: Bearer <contents of $out>"
    ;;
  list)
    aws apigateway get-api-keys --name-query "$(prefix)-key-" \
      --query 'items[].{name:name,id:id,enabled:enabled,created:createdDate}' --output table
    ;;
  revoke|enable)
    full="$(key_name)"; id="$(key_id_by_name "$full")"
    [ "$id" != "None" ] || { echo "keys.sh: no key named $full" >&2; exit 1; }
    value=false; [ "$cmd" = enable ] && value=true
    aws apigateway update-api-key --api-key "$id" --patch-operations "op=replace,path=/enabled,value=$value" >/dev/null
    echo "$full enabled=$value (takes effect within about a minute)"
    ;;
  delete)
    full="$(key_name)"; id="$(key_id_by_name "$full")"
    [ "$id" != "None" ] || { echo "keys.sh: no key named $full" >&2; exit 1; }
    aws apigateway delete-api-key --api-key "$id"
    echo "$full deleted"
    ;;
  *) usage ;;
esac
