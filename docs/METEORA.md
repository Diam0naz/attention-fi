# Meteora integration

Two features, both per curve and both stored on one `FeeConfig` PDA
(`["feecfg", mint]`). Curves that use neither have no account there and trade
exactly as before (flat fee, creator/treasury split).

## Fee scheduler (anti-sniper)

`set_fee_schedule(params)` — signed by the curve's launcher or the protocol
authority, once, before the curve's first trade (send it in the launch
transaction). The parameters are Meteora's base fee scheduler fields:

| Field | Unit |
| --- | --- |
| `cliff_fee_numerator` | fee over 1e9 (1% = 10_000_000) |
| `number_of_period` | how many times the fee drops |
| `period_frequency` | seconds per period |
| `reduction_factor` | linear: numerator per period; exponential: bps of the current fee per period |
| `fee_scheduler_mode` | 0 linear, 1 exponential |

Fee at time `t` = `max(scheduled_fee(t), Global.fee_bps)`, then any perk
discount. Limits on top of Meteora's rules: cliff ≤ 50%, cliff ≥ the flat fee,
whole schedule ≤ 24h, final fee ≥ 0.01%.

## Dynamic Fee Sharing

Program: `dfsdo2UqvwfN8DuUVrMRNfQe11VaiNoKcMqLHVvDPzh` (same on devnet and
mainnet). Meteora ships DFS as an Anchor 1.x crate, which can't be linked into
this Anchor 0.32 program, so `src/meteora.rs` encodes `initialize_fee_vault_pda`,
`fund_fee` and `claim_fee` by hand from Meteora's published IDL
(`@meteora-ag/dynamic-fee-sharing-sdk` 1.1.0). Unit tests pin the
discriminators and account order.

1. `enable_fee_sharing(handle)` — launcher or authority. Creates a DFS PDA fee
   vault for wSOL with `FeeConfig` as its `base`, and three fixed recipients:

   | Index | Recipient | Share |
   | --- | --- | --- |
   | 0 | the X account (`FeeConfig` holds it until the handle verifies) | 40% |
   | 1 | the launcher (`curve.creator`) | 10% |
   | 2 | the protocol (`Global.treasury`) | 50% |

   DFS recipients can't be changed afterwards. Fees the creator accrued
   before this stay claimable through `claim_creator_fee`.
2. Every buy and sell then sends its whole fee to `FeeConfig`
   (`pending_fees`) instead of the old creator/treasury split.
3. `sweep_fees` — anyone. Wraps `pending_fees` into the config's wSOL account
   and calls DFS `fund_fee`.
4. Claims:
   - launcher and protocol call DFS `claim_fee` themselves (index 1 or 2), for
     example with Meteora's SDK;
   - the X account calls `claim_subject_fee`: it needs a `Verification` whose
     handle matches `FeeConfig.subject_handle`, and receives wSOL.

The handle is set by whoever enables fee sharing, with the same trust as the
tier passed to `launch_token`. Binding it to the mindshare feed or an
attestation is a follow-up.

## Testing

`cargo test -p attention_fi --lib` covers the scheduler math, the DFS
encoders and the fee routing helpers. The TypeScript suite tests the scheduler
on localnet; the DFS suite skips unless the validator has the DFS program:

```bash
solana-test-validator --url m \
  --clone-upgradeable-program dfsdo2UqvwfN8DuUVrMRNfQe11VaiNoKcMqLHVvDPzh
```
