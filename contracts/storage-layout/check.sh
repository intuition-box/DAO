#!/usr/bin/env bash
# Compares the enforcer's storage with the committed baselines (spec ADR 0118):
# - QuestVoteEnforcer.json, the enforcer's sequential layout, empty: all of its state lives in
#   ERC-7201 namespaces. A difference means a version declared storage outside them.
# - QuestVoteEnforcerStorage.json, the members of its namespaced struct, with their slots,
#   offsets and types, read through test/utils/QuestVoteEnforcerLayoutProbe.sol, since the
#   enforcer's own layout cannot show a namespace. A version may only append members after the
#   last one: a moved, retyped or removed member would read another version's data.
# AST ids and source paths are stripped, so a baseline changes only with the layout.
#
# Usage, from anywhere: contracts/storage-layout/check.sh (exits 1 and prints the diff on drift).
# Needs forge and jq.
set -euo pipefail
cd "$(dirname "$0")/.."

# Struct, contract, enum and value type ids end with the AST id of their declaration.
ast_id='(?<kind>t_(struct|contract|enum|userDefinedValueType)\([A-Za-z0-9_$]*\))[0-9]+'
normalize='walk(if type == "object" then del(.astId, .contract) | with_entries(.key |= gsub($id; "\(.kind)"))
  elif type == "string" then gsub($id; "\(.kind)") else . end)'

layout() {
  forge inspect "$1" storageLayout --json | jq -S --arg id "$ast_id" "$normalize"
}

# Read first, so a failing `forge inspect` stops the script instead of diffing an empty layout.
sequential=$(layout QuestVoteEnforcer)
namespaced=$(layout QuestVoteEnforcerLayoutProbe)
status=0
diff -u storage-layout/QuestVoteEnforcer.json <(printf '%s\n' "$sequential") || status=1
diff -u storage-layout/QuestVoteEnforcerStorage.json <(printf '%s\n' "$namespaced") || status=1
if [ "$status" -ne 0 ]; then
  echo "QuestVoteEnforcer storage differs from storage-layout/: see the diff above" >&2
  exit 1
fi
echo "QuestVoteEnforcer storage matches storage-layout/QuestVoteEnforcer.json and QuestVoteEnforcerStorage.json"
