#!/usr/bin/env bash
# Deploy the AttentionFi program to devnet and set up a fresh deployment:
#
#   1. deploy the program (the deploy wallet becomes its upgrade authority)
#   2. initialize Global (the deploy wallet becomes protocol authority and
#      treasury; initialize also creates the NFT market's FeeConfig)
#   3. register the SAS attestation issuer, if ISSUER is set
#   4. switch off the features outside the current scope (lib/scope.ts)
#
# Usage:
#   ISSUER=<sas-issuer-pubkey> ./scripts/deploy-devnet.sh
#
# The deploy wallet is ~/.config/solana/id.json (override with WALLET=...).
# It becomes BOTH the upgrade authority and the protocol authority — back it
# up (seed phrase somewhere off this machine) before running this. Losing it
# is what forced this program onto a new ID.
#
# Each step is safe to re-run: init-global and set-issuer are idempotent, and
# the feature gate is written whole each time. Re-running after a deploy that
# succeeded upgrades the program in place.
set -euo pipefail

CLUSTER_URL="https://api.devnet.solana.com"
PROGRAM_ID="2trJGYM8SWKjgpLcSeybHWPALMz2eVr9FyF4nEuhfGm2"
PROGRAM_KEYPAIR="target/deploy/attention_fi-keypair.json"
SO="target/deploy/attention_fi.so"
WALLET="${WALLET:-$HOME/.config/solana/id.json}"
# Features outside the current product scope; see app/.../lib/scope.ts.
DISABLED_FEATURES="${DISABLED_FEATURES:-dutch conviction revenue nft perks}"
# Rent for a ~1.8 MB program is ~12.5 SOL (rent-exempt minimum for the
# program-data account), plus write fees for ~1,800 transactions.
MIN_SOL=13

die() { echo "error: $*" >&2; exit 1; }

command -v solana >/dev/null || die "solana CLI not found"
command -v anchor >/dev/null || die "anchor CLI not found"
[[ -f "$SO" ]] || die "$SO missing — run 'anchor build' first"
[[ -f "$WALLET" ]] || die "deploy wallet not found: $WALLET"

# A fresh deploy needs the keypair whose address is the program ID. target/
# gets cleaned, so a backup is kept beside the deploy wallet.
if [[ ! -f "$PROGRAM_KEYPAIR" ]]; then
  backup="$HOME/.config/solana/attention_fi-program-${PROGRAM_ID}.json"
  [[ -f "$backup" ]] || die "$PROGRAM_KEYPAIR missing and no backup at $backup"
  mkdir -p "$(dirname "$PROGRAM_KEYPAIR")"
  cp "$backup" "$PROGRAM_KEYPAIR"
fi
[[ "$(solana-keygen pubkey "$PROGRAM_KEYPAIR")" == "$PROGRAM_ID" ]] \
  || die "$PROGRAM_KEYPAIR is not the keypair for $PROGRAM_ID"

wallet="$(solana-keygen pubkey "$WALLET")"
echo "Deploy wallet : ${wallet}  (upgrade + protocol authority)"

balance="$(solana balance "$wallet" --url "$CLUSTER_URL" | awk '{print $1}')"
echo "Devnet balance: ${balance} SOL"

already_deployed=false
solana program show "$PROGRAM_ID" --url "$CLUSTER_URL" >/dev/null 2>&1 && already_deployed=true

if ! $already_deployed && ! awk -v b="$balance" -v m="$MIN_SOL" 'BEGIN { exit !(b + 0 >= m) }'; then
  die "need >= ${MIN_SOL} SOL for a fresh deploy (~12.5 rent + fees). Fund ${wallet} on devnet (faucet.solana.com), then re-run."
fi

echo "Deploying ${PROGRAM_ID} to devnet..."
anchor deploy \
  --provider.cluster devnet \
  --provider.wallet "$WALLET" \
  || die "anchor deploy failed"

export ANCHOR_PROVIDER_URL="$CLUSTER_URL" ANCHOR_WALLET="$WALLET"

echo "Initializing Global..."
npx ts-node scripts/init-global.ts || die "Global init failed"

if [[ -n "${ISSUER:-}" ]]; then
  echo "Registering SAS issuer ${ISSUER}..."
  npx ts-node scripts/set-issuer.ts "$ISSUER" || die "set-issuer failed"
else
  echo "Skipping SAS issuer (set ISSUER=<pubkey> to register it; verification needs it)."
fi

echo "Setting the feature gate (disabled: ${DISABLED_FEATURES:-none})..."
# shellcheck disable=SC2086 # word-splitting the feature list is intended
npx ts-node scripts/set-feature-gate.ts $DISABLED_FEATURES || die "set-feature-gate failed"

echo "Done — live at https://explorer.solana.com/address/${PROGRAM_ID}?cluster=devnet"
