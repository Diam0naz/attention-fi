import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { AttentionFi } from "../target/types/attention_fi";
import { assert } from "chai";
import * as fs from "fs";

const { PublicKey, Keypair, SystemProgram, SYSVAR_RENT_PUBKEY, LAMPORTS_PER_SOL } =
  anchor.web3;
type PublicKey = anchor.web3.PublicKey;
type Keypair = anchor.web3.Keypair;

const TOKEN_PROGRAM_ID = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
);
const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey(
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
);
const MPL_CORE_PROGRAM_ID = new PublicKey(
  "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d"
);
const TOKEN_METADATA_PROGRAM_ID = new PublicKey(
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"
);

// Mirror the tier seeds from constants.rs (lamports of starting virtual SOL).
const SEED_TOP_100 = 26_700_000_000;
const TOKEN_TOTAL_SUPPLY = "1000000000000000"; // 1e9 * 1e6

// Per-mint curve fees PDA (fee schedule + Meteora fee sharing). Buy and sell
// always take it; it stays empty for curves that use neither.
function curveFeesPda(mint: PublicKey, programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("curvefees"), mint.toBuffer()],
    programId
  )[0];
}

function ata(owner: PublicKey, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID
  )[0];
}

/** The genesis fee pool for a mint — always passed now, existing or not. */
function genesisPoolPda(mint: PublicKey, programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("genpool"), mint.toBuffer()],
    programId
  )[0];
}

/**
 * The NFT market's default fee (2.5%), deliberately not the 1% the curve
 * charges — selling an asset is not the same act as trading a token.
 */
const NFT_FEE_BPS = 250;

/** The emergency stop. Empty until `set_guardians` installs a set. */
function guardiansPda(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("guardians")], programId)[0];
}

/** Which features accept new entries. Empty until `set_feature_gate` runs. */
function featureGatePda(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("featuregate")], programId)[0];
}

/** A token's disavowal record. Empty unless someone has disowned it. */
function disavowalPda(mint: PublicKey, programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("disavow"), mint.toBuffer()],
    programId
  )[0];
}

/** The singleton launch policy. Empty until an authority tunes it. */
function launchPolicyPda(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("launchpolicy")], programId)[0];
}

/** One creator's recent-launch ring. */
function launchQuotaPda(creator: PublicKey, programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("launchquota"), creator.toBuffer()],
    programId
  )[0];
}

/** The protocol's fee schedule, created alongside Global by `initialize`. */
function feeConfigPda(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("feeconfig")], programId)[0];
}

/** Metaplex token metadata for a mint — every launch writes one now. */
function metadataPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("metadata"),
      TOKEN_METADATA_PROGRAM_ID.toBuffer(),
      mint.toBuffer(),
    ],
    TOKEN_METADATA_PROGRAM_ID
  )[0];
}

/**
 * Metadata for launches whose test doesn't care what the token is called.
 *
 * An empty `uri` is what the app writes too — the launch artwork lives in the
 * registry rather than a hosted JSON document, and the field is valid empty.
 */
const META = { name: "Test Token", symbol: "TEST", uri: "" };

/** The metadata accounts every launch instruction now takes. */
function metadataAccounts(mint: PublicKey) {
  return {
    metadata: metadataPda(mint),
    tokenMetadataProgram: TOKEN_METADATA_PROGRAM_ID,
  };
}

/**
 * Seed a launch policy the suite can actually run under.
 *
 * The rate limit is per *wallet*, and every describe below launches from the
 * same provider wallet — so the default 3-per-24h stops the fourth describe
 * dead. That is the limit working, not a bug in it, and it surfaces something
 * worth knowing operationally: the authority's own wallet cannot seed a demo
 * environment without widening the window first.
 *
 * So the suite widens it: 8 launches per second, which is the most permissive
 * policy `validate_policy` allows. The limit itself is exercised properly in
 * "attention_fi launch rate limit", which installs its own strict policy and
 * launches from a dedicated creator.
 */
before(async () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;
  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );

  if (!(await program.account.global.fetchNullable(globalPda))) {
    await program.methods
      .initialize()
      .accountsPartial({ authority: wallet, treasury: Keypair.generate().publicKey })
      .rpc();
  }
  await program.methods
    .setLaunchPolicy(8, new anchor.BN(1))
    .accountsPartial({ authority: wallet, policy: launchPolicyPda(program.programId) })
    .rpc();
});

describe("attention_fi bonding curve", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );

  // Shared across the ordered test cases.
  let treasury: PublicKey;
  const mintKp = Keypair.generate();
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), mintKp.publicKey.toBuffer()],
    program.programId
  );
  const vault = ata(curvePda, mintKp.publicKey);
  const buyerAta = ata(wallet, mintKp.publicKey);

  async function tokenAmount(account: PublicKey): Promise<bigint> {
    const bal = await provider.connection.getTokenAccountBalance(account);
    return BigInt(bal.value.amount);
  }

  it("initializes global config", async () => {
    // Reuse existing config if the validator already has one (idempotent re-runs).
    const existing = await program.account.global.fetchNullable(globalPda);
    if (existing) {
      treasury = existing.treasury;
      return;
    }
    treasury = Keypair.generate().publicKey;
    await program.methods
      .initialize()
      .accountsStrict({
        authority: wallet,
        global: globalPda,
        feeConfig: feeConfigPda(program.programId),
        treasury,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const global = await program.account.global.fetch(globalPda);
    assert.strictEqual(global.treasury.toBase58(), treasury.toBase58());
    assert.strictEqual(global.feeBps, 100);
  });

  it("launches a Top100 token seeded from mindshare tier", async () => {
    await program.methods
      .launchToken({ top100: {} }, META)
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint: mintKp.publicKey,
        curve: curvePda,
        vault,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        ...metadataAccounts(mintKp.publicKey),
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();

    const curve = await program.account.bondingCurve.fetch(curvePda);
    assert.strictEqual(
      curve.virtualSolReserves.toString(),
      SEED_TOP_100.toString(),
      "curve seeded from Top100 tier"
    );
    assert.strictEqual(curve.realTokenReserves.toString(), TOKEN_TOTAL_SUPPLY);
    assert.strictEqual(curve.complete, false);
    assert.strictEqual(curve.tier, 2);
    assert.strictEqual((await tokenAmount(vault)).toString(), TOKEN_TOTAL_SUPPLY);
  });

  it("buys tokens along the curve and takes a fee", async () => {
    const solIn = new anchor.BN(2 * LAMPORTS_PER_SOL);
    const treasuryBefore = await provider.connection.getBalance(treasury);

    await program.methods
      .buy(solIn, new anchor.BN(0))
      .accountsStrict({
        buyer: wallet,
        global: globalPda,
        treasury,
        curve: curvePda,
        mint: mintKp.publicKey,
        vault,
        buyerTokenAccount: buyerAta,
        perk: null,
        traderStats: null,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        genesisPool: genesisPoolPda(mintKp.publicKey, program.programId),
        curveFees: curveFeesPda(mintKp.publicKey, program.programId),
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mintKp.publicKey, program.programId),
      })
      .rpc();

    const bought = await tokenAmount(buyerAta);
    assert.isTrue(bought > 0n, "buyer received tokens");

    const curve = await program.account.bondingCurve.fetch(curvePda);
    // 2 SOL in, 1% fee => 1.98 SOL into the curve reserves.
    assert.strictEqual(curve.realSolReserves.toString(), "1980000000");
    assert.strictEqual(curve.complete, false, "well below graduation threshold");
    // 1% fee = 0.02 SOL, split 50/50: 0.01 accrues to the creator on the curve.
    assert.strictEqual(curve.creatorFees.toString(), "10000000", "creator cut accrued");

    const treasuryAfter = await provider.connection.getBalance(treasury);
    assert.strictEqual(
      treasuryAfter - treasuryBefore,
      0.01 * LAMPORTS_PER_SOL,
      "protocol cut = half the 1% fee on 2 SOL"
    );
  });

  it("sells tokens back into the curve", async () => {
    const held = await tokenAmount(buyerAta);
    const sellAmount = new anchor.BN((held / 2n).toString());
    const curveBefore = await program.account.bondingCurve.fetch(curvePda);

    await program.methods
      .sell(sellAmount, new anchor.BN(0))
      .accountsStrict({
        seller: wallet,
        global: globalPda,
        treasury,
        curve: curvePda,
        mint: mintKp.publicKey,
        vault,
        sellerTokenAccount: buyerAta,
        perk: null,
        traderStats: null,
        tokenProgram: TOKEN_PROGRAM_ID,
        genesisPool: genesisPoolPda(mintKp.publicKey, program.programId),
        curveFees: curveFeesPda(mintKp.publicKey, program.programId),
        guardians: guardiansPda(program.programId),
      })
      .rpc();

    const afterHeld = await tokenAmount(buyerAta);
    assert.isTrue(afterHeld < held, "seller's token balance decreased");

    const curveAfter = await program.account.bondingCurve.fetch(curvePda);
    assert.isTrue(
      curveAfter.realTokenReserves.gt(curveBefore.realTokenReserves),
      "tokens returned to the curve vault"
    );
    assert.isTrue(
      curveAfter.realSolReserves.lt(curveBefore.realSolReserves),
      "SOL paid out of the curve reserves"
    );
  });
});

describe("attention_fi dutch auction", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );

  const START_PRICE = 1000; // lamports per whole token (ceiling)
  const FLOOR_PRICE = 100; // lamports per whole token
  const DURATION = 3600; // 1h — long enough not to end mid-test
  const TOTAL_FOR_SALE = "1000000000000000"; // whole minted supply (base units)

  let treasury: PublicKey;
  const mintKp = Keypair.generate();
  const [auctionPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("auction"), mintKp.publicKey.toBuffer()],
    program.programId
  );
  const vault = ata(auctionPda, mintKp.publicKey);
  const bidderAta = ata(wallet, mintKp.publicKey);

  async function tokenAmount(account: PublicKey): Promise<bigint> {
    const bal = await provider.connection.getTokenAccountBalance(account);
    return BigInt(bal.value.amount);
  }

  before(async () => {
    // Global is initialized by the bonding-curve suite that runs first; if this
    // suite runs alone, create it here.
    let global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      treasury = Keypair.generate().publicKey;
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      global = await program.account.global.fetch(globalPda);
    }
    treasury = global.treasury;
  });

  it("starts a descending-price auction", async () => {
    await program.methods
      .startAuction(
        { emerging: {} },
        new anchor.BN(START_PRICE),
        new anchor.BN(FLOOR_PRICE),
        new anchor.BN(DURATION),
        META
      )
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        creator: wallet,
        global: globalPda,
        mint: mintKp.publicKey,
        auction: auctionPda,
        vault,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        ...metadataAccounts(mintKp.publicKey),
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();

    const auction = await program.account.dutchAuction.fetch(auctionPda);
    assert.strictEqual(auction.startPrice.toString(), START_PRICE.toString());
    assert.strictEqual(auction.floorPrice.toString(), FLOOR_PRICE.toString());
    assert.strictEqual(auction.tokensSold.toString(), "0");
    assert.strictEqual(auction.complete, false);
    assert.strictEqual((await tokenAmount(vault)).toString(), TOTAL_FOR_SALE);
  });

  it("rejects a bid priced above the bidder's max", async () => {
    let threw = false;
    try {
      await program.methods
        .bid(new anchor.BN(1_000_000), new anchor.BN(FLOOR_PRICE - 1)) // cap below current price
        .accountsStrict({
          featureGate: featureGatePda(program.programId),
          bidder: wallet,
          global: globalPda,
          treasury,
          auction: auctionPda,
          mint: mintKp.publicKey,
          vault,
          bidderTokenAccount: bidderAta,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          ...metadataAccounts(mintKp.publicKey),
          guardians: guardiansPda(program.programId),
          disavowal: disavowalPda(mintKp.publicKey, program.programId),
        })
        .rpc();
    } catch (err) {
      threw = true;
      assert.include(String(err), "PriceAboveMax");
    }
    assert.isTrue(threw, "bid above max price must be rejected");
  });

  it("rejects settling before the auction has ended", async () => {
    let threw = false;
    try {
      await program.methods
        .settleAuction()
        .accountsStrict({
          caller: wallet,
          global: globalPda,
          auction: auctionPda,
          mint: mintKp.publicKey,
        })
        .rpc();
    } catch (err) {
      threw = true;
      assert.include(String(err), "AuctionNotEnded");
    }
    assert.isTrue(threw, "settle before end must be rejected");
  });

  it("bids and sells out the whole allocation", async () => {
    const total = BigInt(TOTAL_FOR_SALE);
    await program.methods
      .bid(new anchor.BN(total.toString()), new anchor.BN(START_PRICE))
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        bidder: wallet,
        global: globalPda,
        treasury,
        auction: auctionPda,
        mint: mintKp.publicKey,
        vault,
        bidderTokenAccount: bidderAta,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mintKp.publicKey, program.programId),
      })
      .rpc();

    assert.strictEqual((await tokenAmount(bidderAta)).toString(), TOTAL_FOR_SALE);
    const auction = await program.account.dutchAuction.fetch(auctionPda);
    assert.strictEqual(auction.tokensSold.toString(), TOTAL_FOR_SALE);
    assert.strictEqual(auction.complete, true, "auction marked complete when sold out");
    assert.isTrue(auction.realSolReserves.gt(new anchor.BN(0)), "proceeds collected");
  });
});

describe("attention_fi conviction curve", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );

  const PENALTY_BPS = 1000; // 10%
  let treasury: PublicKey;

  before(async () => {
    let global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      treasury = Keypair.generate().publicKey;
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      global = await program.account.global.fetch(globalPda);
    }
    treasury = global.treasury;
  });

  // Launch an Emerging-tier conviction curve, buy 2 SOL, then sell the whole
  // position. Returns the treasury balance gained on the sell (fee [+ penalty]).
  async function runCycle(lockPeriod: number): Promise<bigint> {
    const mintKp = Keypair.generate();
    const [curvePda] = PublicKey.findProgramAddressSync(
      [Buffer.from("conviction"), mintKp.publicKey.toBuffer()],
      program.programId
    );
    const [positionPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("position"), mintKp.publicKey.toBuffer(), wallet.toBuffer()],
      program.programId
    );
    const vault = ata(curvePda, mintKp.publicKey);
    const holderAta = ata(wallet, mintKp.publicKey);

    await program.methods
      .launchConviction(
        { emerging: {} },
        new anchor.BN(lockPeriod),
        PENALTY_BPS,
        META
      )
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        creator: wallet,
        global: globalPda,
        mint: mintKp.publicKey,
        curve: curvePda,
        vault,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        ...metadataAccounts(mintKp.publicKey),
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();

    await program.methods
      .buyConviction(new anchor.BN(2 * LAMPORTS_PER_SOL), new anchor.BN(0))
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        buyer: wallet,
        global: globalPda,
        treasury,
        curve: curvePda,
        mint: mintKp.publicKey,
        vault,
        buyerTokenAccount: holderAta,
        position: positionPda,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        ...metadataAccounts(mintKp.publicKey),
        traderStats: null,
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mintKp.publicKey, program.programId),
      })
      .rpc();

    const position = await program.account.convictionPosition.fetch(positionPda);
    assert.isTrue(position.amount.gt(new anchor.BN(0)), "position recorded");

    const treasuryBefore = await provider.connection.getBalance(treasury);
    await program.methods
      .sellConviction(position.amount, new anchor.BN(0))
      .accountsStrict({
        seller: wallet,
        global: globalPda,
        treasury,
        curve: curvePda,
        mint: mintKp.publicKey,
        vault,
        sellerTokenAccount: holderAta,
        position: positionPda,
        tokenProgram: TOKEN_PROGRAM_ID,
        guardians: guardiansPda(program.programId),
      })
      .rpc();
    const treasuryAfter = await provider.connection.getBalance(treasury);

    const closed = await program.account.convictionPosition.fetch(positionPda);
    assert.strictEqual(closed.amount.toString(), "0", "position fully sold");

    return BigInt(treasuryAfter - treasuryBefore);
  }

  it("charges an early-exit penalty on a still-locked sell but not an unlocked one", async () => {
    // Identical curves + identical 2 SOL buys => identical gross sell proceeds,
    // so the treasury delta differs only by the early-exit penalty.
    const unlockedTreasuryGain = await runCycle(0); // unlock_time = now => no penalty
    const lockedTreasuryGain = await runCycle(365 * 24 * 60 * 60); // 1y lock => penalty

    assert.isTrue(
      lockedTreasuryGain > unlockedTreasuryGain,
      "locked sell routes fee + penalty; unlocked routes fee only"
    );
    // The extra the treasury received on the locked sell is the penalty (~10% of
    // net proceeds), which must dwarf the fixed fee difference (there is none).
    assert.isTrue(
      lockedTreasuryGain - unlockedTreasuryGain > 0n,
      "penalty forfeited to the protocol"
    );
  });
});

describe("attention_fi revenue share", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const ACC_SCALE = new anchor.BN("1000000000000");
  const SHARE_PRICE = 1000; // lamports per whole token
  const DEPOSIT = 1 * LAMPORTS_PER_SOL;

  let treasury: PublicKey;
  const holder2 = Keypair.generate();
  const mintKp = Keypair.generate();
  const [revenuePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("revenue"), mintKp.publicKey.toBuffer()],
    program.programId
  );
  const vault = ata(revenuePda, mintKp.publicKey);
  const stake1 = PublicKey.findProgramAddressSync(
    [Buffer.from("revstake"), mintKp.publicKey.toBuffer(), wallet.toBuffer()],
    program.programId
  )[0];
  const stake2 = PublicKey.findProgramAddressSync(
    [Buffer.from("revstake"), mintKp.publicKey.toBuffer(), holder2.publicKey.toBuffer()],
    program.programId
  )[0];

  function pending(stake: { stakedAmount: any; rewardDebt: any }, acc: any): bigint {
    const accrued = stake.stakedAmount.mul(acc).div(ACC_SCALE);
    return BigInt(accrued.sub(stake.rewardDebt).toString());
  }

  before(async () => {
    let global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      treasury = Keypair.generate().publicKey;
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      global = await program.account.global.fetch(globalPda);
    }
    treasury = global.treasury;

    // Fund holder2 so it can buy shares and pay for its stake account.
    const sig = await provider.connection.requestAirdrop(
      holder2.publicKey,
      2 * LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(sig, "confirmed");
  });

  it("launches a revenue-share pool", async () => {
    await program.methods
      .launchRevenue({ emerging: {} }, new anchor.BN(SHARE_PRICE), META)
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        creator: wallet,
        global: globalPda,
        mint: mintKp.publicKey,
        revenue: revenuePda,
        vault,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        ...metadataAccounts(mintKp.publicKey),
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();

    const rev = await program.account.revenueShare.fetch(revenuePda);
    assert.strictEqual(rev.sharePrice.toString(), SHARE_PRICE.toString());
    assert.strictEqual(rev.totalStaked.toString(), "0");
  });

  it("sells shares to two holders (3:1) and splits a deposit pro-rata", async () => {
    // holder1 (wallet) buys 3 whole tokens, holder2 buys 1.
    await program.methods
      .buyRevenue(new anchor.BN(3_000_000))
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        buyer: wallet,
        global: globalPda,
        treasury,
        revenue: revenuePda,
        mint: mintKp.publicKey,
        position: stake1,
        systemProgram: SystemProgram.programId,
        ...metadataAccounts(mintKp.publicKey),
        traderStats: null,
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mintKp.publicKey, program.programId),
      })
      .rpc();

    await program.methods
      .buyRevenue(new anchor.BN(1_000_000))
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        buyer: holder2.publicKey,
        global: globalPda,
        treasury,
        revenue: revenuePda,
        mint: mintKp.publicKey,
        position: stake2,
        systemProgram: SystemProgram.programId,
        traderStats: null,
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mintKp.publicKey, program.programId),
      })
      .signers([holder2])
      .rpc();

    let rev = await program.account.revenueShare.fetch(revenuePda);
    assert.strictEqual(rev.totalStaked.toString(), "4000000", "4 shares staked");

    // Deposit 1 SOL of revenue.
    await program.methods
      .depositRevenue(new anchor.BN(DEPOSIT))
      .accountsStrict({
        depositor: wallet,
        revenue: revenuePda,
        mint: mintKp.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    rev = await program.account.revenueShare.fetch(revenuePda);
    const acc = rev.accRevenuePerShare;
    const p1 = pending(await program.account.revenueStake.fetch(stake1), acc);
    const p2 = pending(await program.account.revenueStake.fetch(stake2), acc);

    assert.strictEqual(p1, (BigInt(DEPOSIT) * 3n) / 4n, "holder1 gets 3/4");
    assert.strictEqual(p2, BigInt(DEPOSIT) / 4n, "holder2 gets 1/4");
    assert.strictEqual(p1 + p2, BigInt(DEPOSIT), "no revenue lost");
  });

  it("lets a holder claim their accrued revenue", async () => {
    const revBefore = await program.account.revenueShare.fetch(revenuePda);
    const expected = BigInt(DEPOSIT) / 4n;

    await program.methods
      .claimRevenue()
      .accountsStrict({
        holder: holder2.publicKey,
        revenue: revenuePda,
        mint: mintKp.publicKey,
        position: stake2,
        owner: holder2.publicKey,
      })
      .signers([holder2])
      .rpc();

    const revAfter = await program.account.revenueShare.fetch(revenuePda);
    const drained =
      BigInt(revBefore.revenueReserves.toString()) -
      BigInt(revAfter.revenueReserves.toString());
    assert.strictEqual(drained, expected, "reserves drop by holder2's 1/4 share");

    const stake = await program.account.revenueStake.fetch(stake2);
    assert.strictEqual(stake.unclaimed.toString(), "0", "position settled after claim");
  });
});

describe("attention_fi verification NFT (SAS-gated)", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );

  // Preloaded attestation accounts (see tests/fixtures/sas.json, written by the
  // test harness before the validator starts).
  const fixtures = JSON.parse(
    fs.readFileSync("tests/fixtures/sas.json", "utf-8")
  );
  const subject = new PublicKey(fixtures.subject);
  const subject2 = new PublicKey(fixtures.subject2);
  const attValid = new PublicKey(fixtures.attValid);
  const attInvalid = new PublicKey(fixtures.attInvalid);
  const handle: string = fixtures.handle;

  function verifyPda(s: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("verify"), s.toBuffer()],
      program.programId
    )[0];
  }

  before(async () => {
    // The attestation's signer is the wallet (id.json), so global.authority
    // must be the wallet for the signer check to pass.
    const global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury: Keypair.generate().publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    }
  });

  it("mints a soulbound credential from a valid SAS attestation", async () => {
    const asset = Keypair.generate();
    await program.methods
      .verifyHandle(handle, "https://attention.fi/v/vitalik.json")
      .accountsStrict({
        payer: wallet,
        global: globalPda,
        issuerConfig: null,
        subject,
        attestation: attValid,
        verification: verifyPda(subject),
        asset: asset.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([asset])
      .rpc();

    const v = await program.account.verification.fetch(verifyPda(subject));
    assert.strictEqual(v.handle, handle);
    assert.strictEqual(v.subject.toBase58(), subject.toBase58());
    assert.strictEqual(v.asset.toBase58(), asset.publicKey.toBase58());

    const assetAccount = await provider.connection.getAccountInfo(asset.publicKey);
    assert.strictEqual(
      assetAccount!.owner.toBase58(),
      MPL_CORE_PROGRAM_ID.toBase58(),
      "asset owned by MPL Core"
    );
  });

  it("rejects an attestation signed by a non-issuer", async () => {
    const asset = Keypair.generate();
    let threw = false;
    try {
      await program.methods
        .verifyHandle(handle, "https://x/y.json")
        .accountsStrict({
          payer: wallet,
          global: globalPda,
          issuerConfig: null,
          subject: subject2,
          attestation: attInvalid,
          verification: verifyPda(subject2),
          asset: asset.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([asset])
        .rpc();
    } catch (err) {
      threw = true;
    }
    assert.isTrue(threw, "attestation not signed by the protocol issuer is rejected");
  });
});

describe("attention_fi perk & genesis NFTs", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const [perkAuthority] = PublicKey.findProgramAddressSync(
    [Buffer.from("perkauth")],
    program.programId
  );

  before(async () => {
    const global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury: Keypair.generate().publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    }
  });

  // The protocol can still mint a perk directly. What changed is that it can no
  // longer raise one: level_up is signed by the holder and gated on their own
  // activity, so the authority has no more standing over someone else's perk
  // than any other wallet. The successful climb is covered end to end in
  // "attention_fi earned perks".
  it("mints an upgradeable perk NFT, which the authority can no longer level up", async () => {
    const recipient = Keypair.generate().publicKey;
    const asset = Keypair.generate();
    const [perkPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("perk"), asset.publicKey.toBuffer()],
      program.programId
    );

    await program.methods
      .mintPerk("https://attention.fi/perk.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        authority: wallet,
        global: globalPda,
        recipient,
        perkAuthority,
        perk: perkPda,
        asset: asset.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([asset])
      .rpc();

    let perk = await program.account.perkNft.fetch(perkPda);
    assert.strictEqual(perk.level, 1);
    assert.strictEqual(perk.discountBps, 1000, "level 1 => 10% off the fee");

    try {
      await program.methods
        .levelUp()
        .accountsStrict({
          featureGate: featureGatePda(program.programId),
          owner: wallet,
          stats: PublicKey.findProgramAddressSync(
            [Buffer.from("trader"), wallet.toBuffer()],
            program.programId
          )[0],
          perkAuthority,
          perk: perkPda,
          asset: asset.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      assert.fail("the authority levelled up a perk it doesn't hold");
    } catch (e) {
      // `owner` is bound to perk.owner, which is the recipient — a throwaway
      // key here. The authority's signature buys it nothing.
      assert.match(String(e), /Unauthorized|ConstraintAddress|AccountNotInitialized/);
    }

    perk = await program.account.perkNft.fetch(perkPda);
    assert.strictEqual(perk.level, 1, "still level 1 — nobody could raise it");

    // Confirm the Core asset itself is real and Core-owned.
    const acc = await provider.connection.getAccountInfo(asset.publicKey);
    assert.strictEqual(acc!.owner.toBase58(), MPL_CORE_PROGRAM_ID.toBase58());
  });

  /**
   * A real launched token to hang genesis NFTs off.
   *
   * `mint_genesis` is creator-gated through the subject's bonding curve, so a
   * bare keypair is no longer a usable subject — the curve has to exist and the
   * signer has to be its creator. These tests used a pubkey nobody had launched.
   */
  async function launchSubject(): Promise<PublicKey> {
    const kp = Keypair.generate();
    const [curve] = PublicKey.findProgramAddressSync(
      [Buffer.from("curve"), kp.publicKey.toBuffer()],
      program.programId
    );
    await program.methods
      .launchToken({ emerging: {} }, META)
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint: kp.publicKey,
        curve,
        vault: ata(curve, kp.publicKey),
        ...metadataAccounts(kp.publicKey),
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([kp])
      .rpc();
    return kp.publicKey;
  }

  it("mints a transferable fee-share genesis NFT for a token", async () => {
    const recipient = Keypair.generate().publicKey;
    const subjectMint = await launchSubject();
    const asset = Keypair.generate();
    const [genesisPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("genesis"), asset.publicKey.toBuffer()],
      program.programId
    );
    const [poolPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("genpool"), subjectMint.toBuffer()],
      program.programId
    );

    await program.methods
      .mintGenesis(500, "https://attention.fi/genesis.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        authority: wallet,
        global: globalPda,
        recipient,
        subjectMint,
        curve: PublicKey.findProgramAddressSync(
          [Buffer.from("curve"), subjectMint.toBuffer()],
          program.programId
        )[0],
        genesis: genesisPda,
        pool: poolPda,
        asset: asset.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([asset])
      .rpc();

    const g = await program.account.genesisNft.fetch(genesisPda);
    assert.strictEqual(g.shareBps, 500, "5% fee share");
    assert.strictEqual(g.subjectMint.toBase58(), subjectMint.toBase58());
    assert.strictEqual(g.owner.toBase58(), recipient.toBase58());

    const acc = await provider.connection.getAccountInfo(asset.publicKey);
    assert.strictEqual(acc!.owner.toBase58(), MPL_CORE_PROGRAM_ID.toBase58());
  });

  it("routes a token's fees to two genesis holders pro-rata (3:1)", async () => {
    const subjectMint = await launchSubject();
    const [poolPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("genpool"), subjectMint.toBuffer()],
      program.programId
    );

    // holder1: 750 bps, holder2: 250 bps (3:1).
    const holder1 = wallet;
    const holder2 = Keypair.generate();
    const sig = await provider.connection.requestAirdrop(holder2.publicKey, LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig, "confirmed");

    async function mint(
      recipient: PublicKey,
      shareBps: number
    ): Promise<{ genesis: PublicKey; asset: PublicKey }> {
      const asset = Keypair.generate();
      const [genesisPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("genesis"), asset.publicKey.toBuffer()],
        program.programId
      );
      await program.methods
        .mintGenesis(shareBps, "https://attention.fi/g.json")
        .accountsStrict({
          featureGate: featureGatePda(program.programId),
          authority: wallet,
          global: globalPda,
          recipient,
          subjectMint,
          curve: PublicKey.findProgramAddressSync(
            [Buffer.from("curve"), subjectMint.toBuffer()],
            program.programId
          )[0],
          genesis: genesisPda,
          pool: poolPda,
          asset: asset.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([asset])
        .rpc();
      return { genesis: genesisPda, asset: asset.publicKey };
    }

    const { genesis: g1 } = await mint(holder1, 750);
    const { genesis: g2, asset: g2Asset } = await mint(holder2.publicKey, 250);

    // Deposit 1 SOL of fees for this token.
    const deposit = LAMPORTS_PER_SOL;
    await program.methods
      .depositGenesisFee(new anchor.BN(deposit))
      .accountsStrict({
        depositor: wallet,
        pool: poolPda,
        subjectMint,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    // holder2 claims its 1/4.
    const reservesBefore = (await program.account.genesisPool.fetch(poolPda)).reserves;
    await program.methods
      .claimGenesisFee()
      .accountsStrict({
        holder: holder2.publicKey,
        pool: poolPda,
        genesis: g2,
        asset: g2Asset,
      })
      .signers([holder2])
      .rpc();
    const reservesAfter = (await program.account.genesisPool.fetch(poolPda)).reserves;

    const claimed =
      BigInt(reservesBefore.toString()) - BigInt(reservesAfter.toString());
    assert.strictEqual(claimed, BigInt(deposit) / 4n, "holder2 gets 250/1000 = 1/4");

    // holder1's outstanding share is the other 3/4.
    const g1acc = await program.account.genesisNft.fetch(g1);
    const pool = await program.account.genesisPool.fetch(poolPda);
    const acc = BigInt(pool.accPerShare.toString());
    const SCALE = BigInt("1000000000000");
    const p1 = (750n * acc) / SCALE - BigInt(g1acc.rewardDebt.toString());
    assert.strictEqual(p1, (BigInt(deposit) * 3n) / 4n, "holder1 owed 3/4");
  });
});

describe("attention_fi NFT-as-asset auction", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );

  // MPL Core AssetV1 layout: [key(1 byte)][owner(32 bytes)]...
  function coreOwner(data: Buffer): PublicKey {
    return new PublicKey(data.subarray(1, 33));
  }

  let treasury: PublicKey;

  before(async () => {
    let global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury: Keypair.generate().publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      global = await program.account.global.fetch(globalPda);
    }
    treasury = global.treasury;
  });

  it("escrows a 1-of-1 NFT and transfers it to the buyer on purchase", async () => {
    const asset = Keypair.generate();
    const [auctionPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("nftauction"), asset.publicKey.toBuffer()],
      program.programId
    );
    const startPrice = new anchor.BN(2 * LAMPORTS_PER_SOL);
    const floorPrice = new anchor.BN(0.5 * LAMPORTS_PER_SOL);

    await program.methods
      .startNftAuction(startPrice, floorPrice, new anchor.BN(3600), "AttentionFi 1/1", "https://attention.fi/art.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        creator: wallet,
        global: globalPda,
        auction: auctionPda,
        asset: asset.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([asset])
      .rpc();

    // While escrowed, the auction PDA owns the NFT.
    let assetAcc = await provider.connection.getAccountInfo(asset.publicKey);
    assert.strictEqual(coreOwner(assetAcc!.data).toBase58(), auctionPda.toBase58());

    // A distinct, funded buyer purchases at the current (ceiling) price.
    const buyer = Keypair.generate();
    const sig = await provider.connection.requestAirdrop(buyer.publicKey, 3 * LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig, "confirmed");

    await program.methods
      // `max_total` bounds price + the NFT market fee, not the price alone —
      // a cap that excluded the fee left the buyer authorising less than the
      // transaction actually spends.
      .buyNft(startPrice.add(startPrice.muln(NFT_FEE_BPS).divn(10_000)))
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        buyer: buyer.publicKey,
        global: globalPda,
        treasury,
        creator: wallet,
        auction: auctionPda,
        asset: asset.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        feeConfig: feeConfigPda(program.programId),
        guardians: guardiansPda(program.programId),
        // A standalone 1-of-1, so there is no collection to forward to Core.
        collection: null,
      })
      .signers([buyer])
      .rpc();

    // Ownership transferred to the buyer; auction marked complete.
    assetAcc = await provider.connection.getAccountInfo(asset.publicKey);
    assert.strictEqual(
      coreOwner(assetAcc!.data).toBase58(),
      buyer.publicKey.toBase58(),
      "NFT transferred to buyer"
    );
    const auction = await program.account.nftAuction.fetch(auctionPda);
    assert.strictEqual(auction.complete, true);
  });
});

describe("attention_fi perk fee discount", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const [perkAuthority] = PublicKey.findProgramAddressSync(
    [Buffer.from("perkauth")],
    program.programId
  );

  let treasury: PublicKey;
  const perkAsset = Keypair.generate();
  const [perkPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("perk"), perkAsset.publicKey.toBuffer()],
    program.programId
  );
  const mintKp = Keypair.generate();
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), mintKp.publicKey.toBuffer()],
    program.programId
  );
  const vault = ata(curvePda, mintKp.publicKey);
  const buyerAta = ata(wallet, mintKp.publicKey);

  before(async () => {
    let global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury: Keypair.generate().publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      global = await program.account.global.fetch(globalPda);
    }
    treasury = global.treasury;

    // Mint a level-1 perk (1% discount) to the buyer.
    await program.methods
      .mintPerk("https://attention.fi/perk.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        authority: wallet,
        global: globalPda,
        recipient: wallet,
        perkAuthority,
        perk: perkPda,
        asset: perkAsset.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([perkAsset])
      .rpc();

    // Launch a bonding token to trade on.
    await program.methods
      .launchToken({ emerging: {} }, META)
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint: mintKp.publicKey,
        curve: curvePda,
        vault,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        ...metadataAccounts(mintKp.publicKey),
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();
  });

  async function buy(perk: PublicKey | null): Promise<number> {
    const before = await provider.connection.getBalance(treasury);
    await program.methods
      .buy(new anchor.BN(LAMPORTS_PER_SOL), new anchor.BN(0))
      .accountsStrict({
        buyer: wallet,
        global: globalPda,
        treasury,
        curve: curvePda,
        mint: mintKp.publicKey,
        vault,
        buyerTokenAccount: buyerAta,
        perk,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        genesisPool: genesisPoolPda(mintKp.publicKey, program.programId),
        curveFees: curveFeesPda(mintKp.publicKey, program.programId),
        traderStats: null,
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mintKp.publicKey, program.programId),
      })
      .rpc();
    return (await provider.connection.getBalance(treasury)) - before;
  }

  it("discounts the fee for a perk holder without waiving it", async () => {
    const feeNoPerk = await buy(null);
    const feeWithPerk = await buy(perkPda);

    // 1% fee on 1 SOL = 0.01, of which the protocol keeps half (creator gets the rest).
    assert.strictEqual(feeNoPerk, 0.005 * LAMPORTS_PER_SOL, "protocol half of the 1% fee");

    // A level-1 perk takes 10% off the fee: 100 bps becomes 90, so the protocol
    // half of 0.9% on 1 SOL is 0.0045 SOL.
    assert.strictEqual(feeWithPerk, 0.0045 * LAMPORTS_PER_SOL, "10% off, not free");

    // This assertion previously read `feeWithPerk === 0` and passed, which is
    // how the bug survived: a flat 100 bps discount against a 100 bps fee
    // waived it entirely, and the test recorded that as the intent. Creators
    // and the treasury earned nothing on any perk holder's trade.
    assert.ok(feeWithPerk > 0, "a perk must never zero the fee");
    assert.ok(feeWithPerk < feeNoPerk, "but it must still be cheaper");
  });
});

describe("attention_fi AMM graduation", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  let treasury: PublicKey;

  const mintKp = Keypair.generate();
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), mintKp.publicKey.toBuffer()],
    program.programId
  );
  const [poolPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("amm"), mintKp.publicKey.toBuffer()],
    program.programId
  );
  const curveVault = ata(curvePda, mintKp.publicKey);
  const poolVault = ata(poolPda, mintKp.publicKey);
  const walletAta = ata(wallet, mintKp.publicKey);

  async function tokenAmount(account: PublicKey): Promise<bigint> {
    return BigInt((await provider.connection.getTokenAccountBalance(account)).value.amount);
  }

  before(async () => {
    let global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury: Keypair.generate().publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      global = await program.account.global.fetch(globalPda);
    }
    treasury = global.treasury;
  });

  it("graduates a completed curve into a native AMM pool", async () => {
    // Top10 tier so a 90-SOL buy leaves healthy reserves for the pool.
    await program.methods
      .launchToken({ top10: {} }, META)
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint: mintKp.publicKey,
        curve: curvePda,
        vault: curveVault,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        ...metadataAccounts(mintKp.publicKey),
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();

    // One 90-SOL buy crosses the 85-SOL graduation threshold.
    await program.methods
      .buy(new anchor.BN(90 * LAMPORTS_PER_SOL), new anchor.BN(0))
      .accountsStrict({
        buyer: wallet,
        global: globalPda,
        treasury,
        curve: curvePda,
        mint: mintKp.publicKey,
        vault: curveVault,
        buyerTokenAccount: walletAta,
        perk: null,
        traderStats: null,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        genesisPool: genesisPoolPda(mintKp.publicKey, program.programId),
        curveFees: curveFeesPda(mintKp.publicKey, program.programId),
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mintKp.publicKey, program.programId),
      })
      .rpc();

    const curve = await program.account.bondingCurve.fetch(curvePda);
    assert.strictEqual(curve.complete, true, "curve graduated");
    const solRes = curve.realSolReserves.toString();
    const tokRes = curve.realTokenReserves.toString();

    await program.methods
      .graduate()
      .accountsStrict({
        payer: wallet,
        global: globalPda,
        curve: curvePda,
        mint: mintKp.publicKey,
        curveVault,
        pool: poolPda,
        poolVault,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        guardians: guardiansPda(program.programId),
      })
      .rpc();

    const pool = await program.account.ammPool.fetch(poolPda);
    assert.strictEqual(pool.solReserves.toString(), solRes, "SOL migrated to pool");
    assert.strictEqual(pool.tokenReserves.toString(), tokRes, "tokens migrated to pool");
    assert.strictEqual((await tokenAmount(poolVault)).toString(), tokRes, "pool vault funded");

    const curveAfter = await program.account.bondingCurve.fetch(curvePda);
    assert.strictEqual(curveAfter.realSolReserves.toString(), "0", "curve SOL drained");
    assert.strictEqual(curveAfter.realTokenReserves.toString(), "0", "curve tokens drained");
  });

  it("swaps on the graduated pool (buy then sell)", async () => {
    const before = await program.account.ammPool.fetch(poolPda);

    // Buy: 1 SOL -> tokens.
    await program.methods
      .swap(new anchor.BN(LAMPORTS_PER_SOL), new anchor.BN(0), true)
      .accountsStrict({
        trader: wallet,
        global: globalPda,
        pool: poolPda,
        treasury,
        curve: curvePda,
        mint: mintKp.publicKey,
        poolVault,
        traderTokenAccount: walletAta,
        perk: null,
        traderStats: null,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        genesisPool: genesisPoolPda(mintKp.publicKey, program.programId),
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mintKp.publicKey, program.programId),
      })
      .rpc();

    const afterBuy = await program.account.ammPool.fetch(poolPda);
    assert.strictEqual(
      afterBuy.solReserves.sub(before.solReserves).toString(),
      (LAMPORTS_PER_SOL - LAMPORTS_PER_SOL / 100).toString(),
      "pool gained the buy net of the 1% fee — the fee leaves the pool now, " +
        "split between the creator and the treasury, so a graduated token's " +
        "creator keeps earning"
    );
    assert.isTrue(afterBuy.tokenReserves.lt(before.tokenReserves), "pool released tokens");

    // Sell: return some tokens -> SOL.
    const held = await tokenAmount(walletAta);
    await program.methods
      .swap(new anchor.BN((held / 4n).toString()), new anchor.BN(0), false)
      .accountsStrict({
        trader: wallet,
        global: globalPda,
        pool: poolPda,
        treasury,
        curve: curvePda,
        mint: mintKp.publicKey,
        poolVault,
        traderTokenAccount: walletAta,
        perk: null,
        traderStats: null,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        genesisPool: genesisPoolPda(mintKp.publicKey, program.programId),
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mintKp.publicKey, program.programId),
      })
      .rpc();

    const afterSell = await program.account.ammPool.fetch(poolPda);
    assert.isTrue(afterSell.tokenReserves.gt(afterBuy.tokenReserves), "pool took tokens back");
    assert.isTrue(afterSell.solReserves.lt(afterBuy.solReserves), "pool paid out SOL");
  });
});

describe("attention_fi creator fees (SAS-gated claim)", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const fx = JSON.parse(fs.readFileSync("tests/fixtures/sas.json", "utf8"));
  const attWallet = new PublicKey(fx.attWallet);

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const [verifyPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("verify"), wallet.toBuffer()],
    program.programId
  );
  let treasury: PublicKey;

  const mintKp = Keypair.generate();
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), mintKp.publicKey.toBuffer()],
    program.programId
  );
  const vault = ata(curvePda, mintKp.publicKey);
  const walletAta = ata(wallet, mintKp.publicKey);

  before(async () => {
    let global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury: Keypair.generate().publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      global = await program.account.global.fetch(globalPda);
    }
    treasury = global.treasury;

    // Verify the wallet's handle (once) so it can claim creator fees.
    const existing = await program.account.verification.fetchNullable(verifyPda);
    if (!existing) {
      const asset = Keypair.generate();
      await program.methods
        .verifyHandle(fx.handle, "https://attention.fi/v.json")
        .accountsStrict({
          payer: wallet,
          global: globalPda,
          issuerConfig: null,
          subject: wallet,
          attestation: attWallet,
          verification: verifyPda,
          asset: asset.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([asset])
        .rpc();
    }
  });

  it("accrues creator fees and pays them to the verified creator", async () => {
    // Launch a token whose creator is the (verified) wallet.
    await program.methods
      .launchToken({ emerging: {} }, META)
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint: mintKp.publicKey,
        curve: curvePda,
        vault,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        ...metadataAccounts(mintKp.publicKey),
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();

    // Buy 4 SOL: 1% fee = 0.04, split 50/50 => 0.02 SOL accrues to the creator.
    await program.methods
      .buy(new anchor.BN(4 * LAMPORTS_PER_SOL), new anchor.BN(0))
      .accountsStrict({
        buyer: wallet,
        global: globalPda,
        treasury,
        curve: curvePda,
        mint: mintKp.publicKey,
        vault,
        buyerTokenAccount: walletAta,
        perk: null,
        traderStats: null,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        genesisPool: genesisPoolPda(mintKp.publicKey, program.programId),
        curveFees: curveFeesPda(mintKp.publicKey, program.programId),
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mintKp.publicKey, program.programId),
      })
      .rpc();

    const curve = await program.account.bondingCurve.fetch(curvePda);
    assert.strictEqual(curve.creatorFees.toString(), "20000000", "0.02 SOL accrued");

    const before = await provider.connection.getBalance(wallet);
    await program.methods
      .claimCreatorFee()
      .accountsStrict({
        creator: wallet,
        mint: mintKp.publicKey,
        curve: curvePda,
        verification: verifyPda,
        marketingTreasury: PublicKey.findProgramAddressSync(
          [Buffer.from("mktreasury"), mintKp.publicKey.toBuffer()],
          program.programId
        )[0],
      })
      .rpc();
    const after = await provider.connection.getBalance(wallet);

    const claimed = await program.account.bondingCurve.fetch(curvePda);
    assert.strictEqual(claimed.creatorFees.toString(), "0", "creator fees drained on claim");
    assert.isTrue(after > before, "verified creator received the fees (net of gas)");
  });
});

describe("attention_fi genesis group", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );

  // Group terms: 4 units at 5% of the creator's fee stream each, 0.5 SOL a
  // unit, two to a wallet.
  const TOTAL_UNITS = 4;
  const SHARE_BPS = 500;
  const PRICE = LAMPORTS_PER_SOL / 2;
  const PER_WALLET_CAP = 2;
  // What a buy actually debits: the price plus the market fee charged on top.
  // `max_total` bounds the sum, so quoting the price alone is refused.
  const TOTAL = PRICE + (PRICE * NFT_FEE_BPS) / 10_000;

  const mintKp = Keypair.generate();
  const collectionKp = Keypair.generate();
  const subjectMint = mintKp.publicKey;
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), subjectMint.toBuffer()],
    program.programId
  );
  const [groupPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("gengroup"), subjectMint.toBuffer()],
    program.programId
  );
  const [poolPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("genpool"), subjectMint.toBuffer()],
    program.programId
  );
  const [feeConfigPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("feeconfig")],
    program.programId
  );

  let treasury: PublicKey;
  // Units minted into the group, in mint order.
  const units: PublicKey[] = [];
  const buyer = Keypair.generate();
  const secondBuyer = Keypair.generate();

  const genesisPda = (asset: PublicKey) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("genesis"), asset.toBuffer()],
      program.programId
    )[0];
  const allocationPda = (who: PublicKey) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("genalloc"), subjectMint.toBuffer(), who.toBuffer()],
      program.programId
    )[0];

  // Sent as the buyer's own transaction rather than through `.rpc()`, which
  // would make the provider wallet the fee payer — and that wallet is the
  // creator here, so its balance would move by the price *and* the fee, and the
  // proceeds assertion below could not tell the two apart.
  async function buyUnit(who: Keypair, asset: PublicKey): Promise<void> {
    const tx = await program.methods
      .buyGenesisUnit(new anchor.BN(TOTAL))
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        buyer: who.publicKey,
        global: globalPda,
        feeConfig: feeConfigPda,
        treasury,
        creator: wallet,
        subjectMint,
        group: groupPda,
        collection: collectionKp.publicKey,
        asset,
        genesis: genesisPda(asset),
        pool: poolPda,
        allocation: allocationPda(who.publicKey),
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        guardians: guardiansPda(program.programId),
      })
      .transaction();
    await anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [who], {
      commitment: "confirmed",
    });
  }

  before(async () => {
    const existing = await program.account.global.fetchNullable(globalPda);
    if (existing) {
      treasury = existing.treasury;
    } else {
      treasury = Keypair.generate().publicKey;
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda,
          treasury,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    }

    // The group is gated on the subject token's curve, so it needs a real launch.
    await program.methods
      .launchToken(
        { emerging: {} },
        { name: "Genesis Subject", symbol: "GEN", uri: "https://attention.fi/t.json" },
      )
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint: subjectMint,
        curve: curvePda,
        vault: ata(curvePda, subjectMint),
        metadata: PublicKey.findProgramAddressSync(
          [
            Buffer.from("metadata"),
            TOKEN_METADATA_PROGRAM_ID.toBuffer(),
            subjectMint.toBuffer(),
          ],
          TOKEN_METADATA_PROGRAM_ID,
        )[0],
        tokenMetadataProgram: TOKEN_METADATA_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();

    await program.methods
      .createCollection("Genesis Run", "https://attention.fi/run.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        payer: wallet,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([collectionKp])
      .rpc();

    for (const who of [buyer, secondBuyer]) {
      const sig = await provider.connection.requestAirdrop(
        who.publicKey,
        3 * LAMPORTS_PER_SOL
      );
      await provider.connection.confirmTransaction(sig, "confirmed");
    }
  });

  it("lists a group and escrows the collection's update authority", async () => {
    await program.methods
      .listGenesisGroup(
        TOTAL_UNITS,
        SHARE_BPS,
        new anchor.BN(PRICE),
        PER_WALLET_CAP
      )
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        creator: wallet,
        subjectMint,
        curve: curvePda,
        group: groupPda,
        pool: poolPda,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const group = await program.account.genesisGroup.fetch(groupPda);
    assert.strictEqual(group.totalUnits, TOTAL_UNITS);
    assert.strictEqual(group.shareBps, SHARE_BPS);
    assert.strictEqual(group.price.toString(), PRICE.toString());
    assert.strictEqual(group.perWalletCap, PER_WALLET_CAP);
    assert.strictEqual(group.mintedUnits, 0);
    assert.strictEqual(group.soldUnits, 0);
    assert.strictEqual(
      group.collection.toBase58(),
      collectionKp.publicKey.toBase58()
    );

    // The collection's update authority now sits at the group PDA — that is what
    // makes `totalUnits` binding, since only `mintGenesisBatch` can add to it.
    const acc = await provider.connection.getAccountInfo(
      collectionKp.publicKey
    );
    assert.strictEqual(
      new PublicKey(acc!.data.subarray(1, 33)).toBase58(),
      groupPda.toBase58(),
      "collection authority escrowed under the group"
    );

    // Nothing is committed against the fee stream until a unit actually sells.
    const pool = await program.account.genesisPool.fetch(poolPda);
    assert.strictEqual(pool.totalShareBps.toString(), "0");
  });

  it("mints units into the group, and refuses to overfill it", async () => {
    const batch = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
    await program.methods
      .mintGenesisBatch("https://attention.fi/unit.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        creator: wallet,
        subjectMint,
        group: groupPda,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts(
        batch.map((kp) => ({
          pubkey: kp.publicKey,
          isSigner: true,
          isWritable: true,
        }))
      )
      .preInstructions([
        anchor.web3.ComputeBudgetProgram.setComputeUnitLimit({
          units: 600_000,
        }),
      ])
      .signers(batch)
      .rpc();
    units.push(...batch.map((kp) => kp.publicKey));

    const group = await program.account.genesisGroup.fetch(groupPda);
    assert.strictEqual(group.mintedUnits, 3, "three of four units minted");

    for (const unit of units) {
      const acc = await provider.connection.getAccountInfo(unit);
      assert.strictEqual(acc!.owner.toBase58(), MPL_CORE_PROGRAM_ID.toBase58());
    }

    // Only one unit is left, so a two-unit batch must be rejected whole.
    const overfill = [Keypair.generate(), Keypair.generate()];
    let threw = false;
    try {
      await program.methods
        .mintGenesisBatch("https://attention.fi/unit.json")
        .accountsStrict({
          featureGate: featureGatePda(program.programId),
          creator: wallet,
          subjectMint,
          group: groupPda,
          collection: collectionKp.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .remainingAccounts(
          overfill.map((kp) => ({
            pubkey: kp.publicKey,
            isSigner: true,
            isWritable: true,
          }))
        )
        .signers(overfill)
        .rpc();
    } catch (err) {
      threw = true;
      assert.include(String(err), "GenesisGroupFull");
    }
    assert.isTrue(threw, "a batch past the declared total is rejected");
    assert.strictEqual(
      (await program.account.genesisGroup.fetch(groupPda)).mintedUnits,
      3,
      "the rejected batch minted nothing"
    );
  });

  it("sells units at the listed price and enforces the per-wallet cap", async () => {
    const creatorBefore = await provider.connection.getBalance(wallet);
    const treasuryBefore = await provider.connection.getBalance(treasury);

    await buyUnit(buyer, units[0]);

    const genesis = await program.account.genesisNft.fetch(
      genesisPda(units[0])
    );
    assert.strictEqual(genesis.owner.toBase58(), buyer.publicKey.toBase58());
    assert.strictEqual(genesis.shareBps, SHARE_BPS);
    assert.strictEqual(genesis.subjectMint.toBase58(), subjectMint.toBase58());

    const creatorAfter = await provider.connection.getBalance(wallet);
    const treasuryAfter = await provider.connection.getBalance(treasury);
    assert.strictEqual(
      creatorAfter - creatorBefore,
      PRICE,
      "creator paid the listed price"
    );
    assert.strictEqual(
      treasuryAfter - treasuryBefore,
      TOTAL - PRICE,
      "charged the NFT market's fee, not the curve's trading fee"
    );

    // The unit is the buyer's now, not the escrow's.
    const unitAcc = await provider.connection.getAccountInfo(units[0]);
    assert.strictEqual(
      new PublicKey(unitAcc!.data.subarray(1, 33)).toBase58(),
      buyer.publicKey.toBase58(),
      "unit transferred to the buyer"
    );

    // Only sold units dilute the stream.
    let pool = await program.account.genesisPool.fetch(poolPda);
    assert.strictEqual(pool.totalShareBps.toString(), SHARE_BPS.toString());

    await buyUnit(buyer, units[1]);
    const allocation = await program.account.genesisAllocation.fetch(
      allocationPda(buyer.publicKey)
    );
    assert.strictEqual(
      allocation.units,
      2,
      "both purchases counted against the cap"
    );

    let threw = false;
    try {
      await buyUnit(buyer, units[2]);
    } catch (err) {
      threw = true;
      assert.include(String(err), "WalletCapReached");
    }
    assert.isTrue(threw, "a third unit for the same wallet is refused");

    // A different wallet can still take the remaining minted unit.
    await buyUnit(secondBuyer, units[2]);

    const group = await program.account.genesisGroup.fetch(groupPda);
    assert.strictEqual(group.soldUnits, 3, "every minted unit sold");
    pool = await program.account.genesisPool.fetch(poolPda);
    assert.strictEqual(
      pool.totalShareBps.toString(),
      (3 * SHARE_BPS).toString(),
      "15% of the fee stream committed across three holders"
    );

    // The fourth unit was declared but never minted, so there is nothing to sell.
    const unmintedAsset = Keypair.generate().publicKey;
    threw = false;
    try {
      await buyUnit(secondBuyer, unmintedAsset);
    } catch (err) {
      threw = true;
      assert.include(String(err), "SoldOut");
    }
    assert.isTrue(threw, "a unit that was never minted cannot be bought");
  });
});

// Regression for the pre-audit fuzz finding: listing checks the 100% cap but
// reserves nothing, so a one-off `mint_genesis` between grouped sales could eat
// the group's headroom and its remaining units would push the committed stream
// past 100%. `buy_genesis_unit` must now refuse the unit that would overflow.
describe("attention_fi genesis group — share cap across both paths", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const [feeConfigPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("feeconfig")],
    program.programId
  );

  // 3 units × 30% = 90% of the stream, inside the cap when listed.
  const TOTAL_UNITS = 3;
  const SHARE_BPS = 3_000;
  const PRICE = LAMPORTS_PER_SOL / 10;
  const TOTAL = PRICE + (PRICE * NFT_FEE_BPS) / 10_000;
  // Exactly the headroom left after one grouped sale: 3,000 + 7,000 = 100%.
  const ONE_OFF_BPS = 7_000;

  // Its own creator, so this suite spends none of the shared wallet's launch quota.
  const creator = Keypair.generate();
  const buyer = Keypair.generate();
  const mintKp = Keypair.generate();
  const collectionKp = Keypair.generate();
  const subjectMint = mintKp.publicKey;
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), subjectMint.toBuffer()],
    program.programId
  );
  const [groupPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("gengroup"), subjectMint.toBuffer()],
    program.programId
  );
  const poolPda = genesisPoolPda(subjectMint, program.programId);
  const genesisPda = (asset: PublicKey) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("genesis"), asset.toBuffer()],
      program.programId
    )[0];
  const allocationPda = (who: PublicKey) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("genalloc"), subjectMint.toBuffer(), who.toBuffer()],
      program.programId
    )[0];

  // Setup lands at "processed" by default, but the buyer's own transaction
  // simulates against "confirmed" state, so each step waits for that first.
  let treasury: PublicKey;
  const units: PublicKey[] = [];
  const totalShare = async () =>
    (await program.account.genesisPool.fetch(poolPda)).totalShareBps.toNumber();

  async function buyUnit(asset: PublicKey): Promise<void> {
    const tx = await program.methods
      .buyGenesisUnit(new anchor.BN(TOTAL))
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        buyer: buyer.publicKey,
        global: globalPda,
        feeConfig: feeConfigPda,
        treasury,
        creator: creator.publicKey,
        subjectMint,
        group: groupPda,
        collection: collectionKp.publicKey,
        asset,
        genesis: genesisPda(asset),
        pool: poolPda,
        allocation: allocationPda(buyer.publicKey),
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        guardians: guardiansPda(program.programId),
      })
      .transaction();
    await anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [buyer], {
      commitment: "confirmed",
    });
  }

  before(async () => {
    const existing = await program.account.global.fetchNullable(globalPda);
    if (existing) {
      treasury = existing.treasury;
    } else {
      treasury = Keypair.generate().publicKey;
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda,
          treasury,
          systemProgram: SystemProgram.programId,
        })
        .rpc({ commitment: "confirmed" });
    }

    for (const who of [creator, buyer]) {
      const sig = await provider.connection.requestAirdrop(
        who.publicKey,
        5 * LAMPORTS_PER_SOL
      );
      await provider.connection.confirmTransaction(sig, "confirmed");
    }

    await program.methods
      .launchToken(
        { newEntrant: {} },
        { name: "Cap Subject", symbol: "CAP", uri: "https://attention.fi/cap.json" }
      )
      .accountsStrict({
        creator: creator.publicKey,
        global: globalPda,
        mint: subjectMint,
        curve: curvePda,
        vault: ata(curvePda, subjectMint),
        metadata: PublicKey.findProgramAddressSync(
          [
            Buffer.from("metadata"),
            TOKEN_METADATA_PROGRAM_ID.toBuffer(),
            subjectMint.toBuffer(),
          ],
          TOKEN_METADATA_PROGRAM_ID
        )[0],
        tokenMetadataProgram: TOKEN_METADATA_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(creator.publicKey, program.programId),
      })
      .signers([creator, mintKp])
      .rpc({ commitment: "confirmed" });

    await program.methods
      .createCollection("Cap Run", "https://attention.fi/cap-run.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        payer: creator.publicKey,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator, collectionKp])
      .rpc({ commitment: "confirmed" });

    await program.methods
      .listGenesisGroup(TOTAL_UNITS, SHARE_BPS, new anchor.BN(PRICE), TOTAL_UNITS)
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        creator: creator.publicKey,
        subjectMint,
        curve: curvePda,
        group: groupPda,
        pool: poolPda,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc({ commitment: "confirmed" });

    const batch = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
    await program.methods
      .mintGenesisBatch("https://attention.fi/cap-unit.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        creator: creator.publicKey,
        subjectMint,
        group: groupPda,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts(
        batch.map((kp) => ({ pubkey: kp.publicKey, isSigner: true, isWritable: true }))
      )
      .preInstructions([
        anchor.web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }),
      ])
      .signers([creator, ...batch])
      .rpc({ commitment: "confirmed" });
    units.push(...batch.map((kp) => kp.publicKey));
  });

  it("refuses a grouped unit once a one-off mint has taken its headroom", async () => {
    await buyUnit(units[0]);
    assert.strictEqual(await totalShare(), SHARE_BPS, "first grouped sale commits 30%");

    // The one-off mint is checked only against what has sold, so it fits.
    const oneOff = Keypair.generate();
    await program.methods
      .mintGenesis(ONE_OFF_BPS, "https://attention.fi/cap-oneoff.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        authority: creator.publicKey,
        global: globalPda,
        recipient: creator.publicKey,
        subjectMint,
        curve: curvePda,
        genesis: genesisPda(oneOff.publicKey),
        pool: poolPda,
        asset: oneOff.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator, oneOff])
      .rpc({ commitment: "confirmed" });
    assert.strictEqual(await totalShare(), 10_000, "the stream is now fully committed");

    // Before the fix this sold and left the pool at 130%.
    const before = await provider.connection.getBalance(buyer.publicKey);
    let threw = false;
    try {
      await buyUnit(units[1]);
    } catch (err) {
      threw = true;
      assert.include(String(err), "ShareOversubscribed");
    }
    assert.isTrue(threw, "a unit past 100% of the stream is refused");
    assert.strictEqual(await totalShare(), 10_000, "never committed past 100%");
    assert.strictEqual(
      await provider.connection.getBalance(buyer.publicKey),
      before,
      "a refused unit costs the buyer nothing"
    );
    const unit = await provider.connection.getAccountInfo(units[1]);
    assert.strictEqual(
      new PublicKey(unit!.data.subarray(1, 33)).toBase58(),
      groupPda.toBase58(),
      "the refused unit stays in the group's escrow"
    );
  });
});

describe("attention_fi protocol config", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const [feeConfigPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("feeconfig")],
    program.programId
  );

  let treasury: PublicKey;
  // Restored after the retune so the other suites see the shipped economics.
  let originalFeeBps: number;

  const mintKp = Keypair.generate();
  const subjectMint = mintKp.publicKey;
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), subjectMint.toBuffer()],
    program.programId
  );
  const vault = ata(curvePda, subjectMint);
  const buyerAta = ata(wallet, subjectMint);

  async function buy(lamports: number): Promise<void> {
    await program.methods
      .buy(new anchor.BN(lamports), new anchor.BN(0))
      .accountsStrict({
        buyer: wallet,
        global: globalPda,
        treasury,
        curve: curvePda,
        mint: subjectMint,
        vault,
        buyerTokenAccount: buyerAta,
        perk: null,
        traderStats: null,
        genesisPool: genesisPoolPda(subjectMint, program.programId),
        curveFees: curveFeesPda(subjectMint, program.programId),
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(subjectMint, program.programId),
      })
      .rpc();
  }

  before(async () => {
    const existing = await program.account.global.fetchNullable(globalPda);
    if (existing) {
      treasury = existing.treasury;
    } else {
      treasury = Keypair.generate().publicKey;
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda,
          treasury,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    }
    originalFeeBps = (await program.account.global.fetch(globalPda)).feeBps;

    await program.methods
      .launchToken(
        { emerging: {} },
        { name: "Config Subject", symbol: "CFG", uri: "https://attention.fi/c.json" }
      )
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint: subjectMint,
        curve: curvePda,
        vault,
        metadata: PublicKey.findProgramAddressSync(
          [
            Buffer.from("metadata"),
            TOKEN_METADATA_PROGRAM_ID.toBuffer(),
            subjectMint.toBuffer(),
          ],
          TOKEN_METADATA_PROGRAM_ID
        )[0],
        tokenMetadataProgram: TOKEN_METADATA_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();
  });

  after(async () => {
    await program.methods
      .updateConfig(originalFeeBps, null, null, null)
      .accountsStrict({ authority: wallet, global: globalPda })
      .rpc();
  });

  it("retunes the trading fee, and the next trade is charged the new rate", async () => {
    // The whole point: this used to take a redeploy.
    const SPEND = LAMPORTS_PER_SOL;
    const before = await provider.connection.getBalance(treasury);
    await buy(SPEND);
    const atOldRate = (await provider.connection.getBalance(treasury)) - before;
    // 1% fee, half to the treasury and half accrued to the creator.
    assert.strictEqual(atOldRate, (SPEND * originalFeeBps) / 10_000 / 2);

    await program.methods
      .updateConfig(300, null, null, null)
      .accountsStrict({ authority: wallet, global: globalPda })
      .rpc();

    const global = await program.account.global.fetch(globalPda);
    assert.strictEqual(global.feeBps, 300, "fee retuned in place");
    assert.strictEqual(
      global.creatorFeeShareBps,
      5000,
      "an omitted argument leaves its value alone"
    );

    const mid = await provider.connection.getBalance(treasury);
    await buy(SPEND);
    const atNewRate = (await provider.connection.getBalance(treasury)) - mid;
    assert.strictEqual(
      atNewRate,
      (SPEND * 300) / 10_000 / 2,
      "the very next trade pays the new rate"
    );
  });

  it("refuses a fee past the ceiling and a caller who isn't the authority", async () => {
    let threw = false;
    try {
      await program.methods
        .updateConfig(10_000, null, null, null)
        .accountsStrict({ authority: wallet, global: globalPda })
        .rpc();
    } catch (err) {
      threw = true;
      assert.include(String(err), "InvalidConfig");
    }
    assert.isTrue(threw, "bps/percent confusion is caught, not applied");

    const stranger = Keypair.generate();
    const sig = await provider.connection.requestAirdrop(
      stranger.publicKey,
      LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(sig, "confirmed");

    threw = false;
    try {
      const tx = await program.methods
        .updateConfig(0, null, null, null)
        .accountsStrict({ authority: stranger.publicKey, global: globalPda })
        .transaction();
      await anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [stranger], {
        commitment: "confirmed",
      });
    } catch (err) {
      threw = true;
      assert.include(String(err), "Unauthorized");
    }
    assert.isTrue(threw, "only the protocol authority may retune it");
  });

  it("prices the NFT market separately from the curve", async () => {
    await program.methods
      .setFeeConfig(400, new anchor.BN(LAMPORTS_PER_SOL / 50))
      .accountsStrict({
        authority: wallet,
        global: globalPda,
        feeConfig: feeConfigPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    let fees = await program.account.feeConfig.fetch(feeConfigPda);
    assert.strictEqual(fees.nftFeeBps, 400);
    assert.strictEqual(fees.promoLamportsPerDay.toString(), String(LAMPORTS_PER_SOL / 50));

    // Retuning the trading fee leaves the market's fee where it was — the two
    // numbers were only ever the same by accident of storage.
    await program.methods
      .updateConfig(100, null, null, null)
      .accountsStrict({ authority: wallet, global: globalPda })
      .rpc();
    fees = await program.account.feeConfig.fetch(feeConfigPda);
    assert.strictEqual(fees.nftFeeBps, 400, "NFT fee untouched by a trading retune");
    assert.strictEqual(
      (await program.account.global.fetch(globalPda)).feeBps,
      100,
      "and the trading fee moved on its own"
    );

    // Omitted arguments keep the stored value rather than resetting it.
    await program.methods
      .setFeeConfig(null, null)
      .accountsStrict({
        authority: wallet,
        global: globalPda,
        feeConfig: feeConfigPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    fees = await program.account.feeConfig.fetch(feeConfigPda);
    assert.strictEqual(fees.nftFeeBps, 400, "an omitted fee is not a reset to default");

    let threw = false;
    try {
      await program.methods
        .setFeeConfig(2_000, null)
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    } catch (err) {
      threw = true;
      assert.include(String(err), "InvalidConfig");
    }
    assert.isTrue(threw, "the market fee is bounded by the same ceiling");

    // Leave the NFT market on its shipped schedule for the other suites.
    await program.methods
      .setFeeConfig(250, new anchor.BN(LAMPORTS_PER_SOL / 100))
      .accountsStrict({
        authority: wallet,
        global: globalPda,
        feeConfig: feeConfigPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  });
});

describe("attention_fi genesis group — reclaim and close", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const [feeConfigPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("feeconfig")],
    program.programId
  );

  const PRICE = LAMPORTS_PER_SOL / 4;
  const SHARE_BPS = 400;
  const NFT_FEE_BPS = 250;
  const TOTAL = PRICE + (PRICE * NFT_FEE_BPS) / 10_000;

  const mintKp = Keypair.generate();
  const collectionKp = Keypair.generate();
  const subjectMint = mintKp.publicKey;
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), subjectMint.toBuffer()],
    program.programId
  );
  const [groupPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("gengroup"), subjectMint.toBuffer()],
    program.programId
  );
  const [poolPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("genpool"), subjectMint.toBuffer()],
    program.programId
  );

  let treasury: PublicKey;
  const units: PublicKey[] = [];
  const buyer = Keypair.generate();

  /** The escrow's view of an asset: who owns it right now. */
  async function ownerOf(asset: PublicKey): Promise<string> {
    const info = await provider.connection.getAccountInfo(asset);
    return new PublicKey(info!.data.subarray(1, 33)).toBase58();
  }

  before(async () => {
    const existing = await program.account.global.fetchNullable(globalPda);
    if (existing) {
      treasury = existing.treasury;
    } else {
      treasury = Keypair.generate().publicKey;
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda,
          treasury,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    }

    await program.methods
      .launchToken(
        { emerging: {} },
        { name: "Reclaim Subject", symbol: "RCL", uri: "https://attention.fi/r.json" }
      )
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint: subjectMint,
        curve: curvePda,
        vault: ata(curvePda, subjectMint),
        metadata: PublicKey.findProgramAddressSync(
          [
            Buffer.from("metadata"),
            TOKEN_METADATA_PROGRAM_ID.toBuffer(),
            subjectMint.toBuffer(),
          ],
          TOKEN_METADATA_PROGRAM_ID
        )[0],
        tokenMetadataProgram: TOKEN_METADATA_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();

    await program.methods
      .createCollection("Reclaim Run", "https://attention.fi/run.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        payer: wallet,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([collectionKp])
      .rpc();

    // 3 units, one to a wallet; one will sell and two will be taken back.
    await program.methods
      .listGenesisGroup(3, SHARE_BPS, new anchor.BN(PRICE), 1)
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        creator: wallet,
        subjectMint,
        curve: curvePda,
        group: groupPda,
        pool: poolPda,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const batch = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
    await program.methods
      .mintGenesisBatch("https://attention.fi/unit.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        creator: wallet,
        subjectMint,
        group: groupPda,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts(
        batch.map((kp) => ({ pubkey: kp.publicKey, isSigner: true, isWritable: true }))
      )
      .preInstructions([
        anchor.web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }),
      ])
      .signers(batch)
      .rpc();
    units.push(...batch.map((kp) => kp.publicKey));

    const sig = await provider.connection.requestAirdrop(
      buyer.publicKey,
      2 * LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(sig, "confirmed");

    // One unit finds a buyer; the other two do not.
    const tx = await program.methods
      .buyGenesisUnit(new anchor.BN(TOTAL))
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        buyer: buyer.publicKey,
        global: globalPda,
        feeConfig: feeConfigPda,
        treasury,
        creator: wallet,
        subjectMint,
        group: groupPda,
        collection: collectionKp.publicKey,
        asset: units[0],
        genesis: PublicKey.findProgramAddressSync(
          [Buffer.from("genesis"), units[0].toBuffer()],
          program.programId
        )[0],
        pool: poolPda,
        allocation: PublicKey.findProgramAddressSync(
          [Buffer.from("genalloc"), subjectMint.toBuffer(), buyer.publicKey.toBuffer()],
          program.programId
        )[0],
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        guardians: guardiansPda(program.programId),
      })
      .transaction();
    await anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [buyer], {
      commitment: "confirmed",
    });
  });

  it("refuses to close while units are still escrowed", async () => {
    let threw = false;
    try {
      await program.methods
        .closeGenesisGroup()
        .accountsStrict({
          creator: wallet,
          subjectMint,
          group: groupPda,
          collection: collectionKp.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    } catch (err) {
      threw = true;
      assert.include(String(err), "GenesisUnitsInEscrow");
    }
    assert.isTrue(
      threw,
      "closing with units inside would strand them under a PDA that no longer exists"
    );
  });

  it("returns unsold units to the creator, and refuses to take a sold one", async () => {
    // The sold unit belongs to its buyer — the count says two are reclaimable,
    // but naming the sold asset must still fail.
    let threw = false;
    try {
      await program.methods
        .reclaimGenesisUnits()
        .accountsStrict({
          creator: wallet,
          subjectMint,
          group: groupPda,
          collection: collectionKp.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .remainingAccounts([{ pubkey: units[0], isSigner: false, isWritable: true }])
        .rpc();
    } catch (err) {
      threw = true;
      assert.include(String(err), "AssetNotInGroup");
    }
    assert.isTrue(threw, "a sold unit is not the creator's to take back");

    await program.methods
      .reclaimGenesisUnits()
      .accountsStrict({
        creator: wallet,
        subjectMint,
        group: groupPda,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts([
        { pubkey: units[1], isSigner: false, isWritable: true },
        { pubkey: units[2], isSigner: false, isWritable: true },
      ])
      .rpc();

    assert.strictEqual(await ownerOf(units[1]), wallet.toBase58(), "unit came home");
    assert.strictEqual(await ownerOf(units[2]), wallet.toBase58(), "and so did the other");
    assert.strictEqual(
      await ownerOf(units[0]),
      buyer.publicKey.toBase58(),
      "the sold one stayed with its buyer"
    );

    const group = await program.account.genesisGroup.fetch(groupPda);
    assert.strictEqual(group.mintedUnits, 1, "only the sold unit still counts as minted");
    assert.strictEqual(group.soldUnits, 1);

    // Nothing left in escrow, so there is nothing left to take.
    let empty = false;
    try {
      await program.methods
        .reclaimGenesisUnits()
        .accountsStrict({
          creator: wallet,
          subjectMint,
          group: groupPda,
          collection: collectionKp.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .remainingAccounts([{ pubkey: units[1], isSigner: false, isWritable: true }])
        .rpc();
    } catch (err) {
      empty = true;
      assert.include(String(err), "NoUnitsToReclaim");
    }
    assert.isTrue(empty, "an empty escrow reports itself rather than transferring");
  });

  it("closes the group, hands the collection back, and stops the run", async () => {
    const rentBefore = await provider.connection.getBalance(wallet);

    await program.methods
      .closeGenesisGroup()
      .accountsStrict({
        creator: wallet,
        subjectMint,
        group: groupPda,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    assert.isNull(
      await program.account.genesisGroup.fetchNullable(groupPda),
      "the group account is gone, so there is nothing left to buy from"
    );
    assert.isTrue(
      (await provider.connection.getBalance(wallet)) > rentBefore,
      "its rent came back (net of the fee)"
    );

    // The collection answers to its creator again.
    const collectionAcc = await provider.connection.getAccountInfo(collectionKp.publicKey);
    assert.strictEqual(
      new PublicKey(collectionAcc!.data.subarray(1, 33)).toBase58(),
      wallet.toBase58(),
      "update authority returned to the creator"
    );

    // The sold unit keeps its claim on the fee stream.
    const genesis = await program.account.genesisNft.fetch(
      PublicKey.findProgramAddressSync(
        [Buffer.from("genesis"), units[0].toBuffer()],
        program.programId
      )[0]
    );
    assert.strictEqual(genesis.shareBps, SHARE_BPS, "a closed run doesn't revoke what it sold");
    const pool = await program.account.genesisPool.fetch(poolPda);
    assert.strictEqual(pool.totalShareBps.toString(), String(SHARE_BPS));
  });
});

/**
 * Regression cover for the security review.
 *
 * Each case is written against the specific way the program used to be wrong,
 * so a future change that reintroduces the hole fails here rather than in
 * production.
 */
describe("attention_fi security fixes", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const [feeConfigPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("feeconfig")],
    program.programId
  );

  const mintKp = Keypair.generate();
  const subjectMint = mintKp.publicKey;
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), subjectMint.toBuffer()],
    program.programId
  );
  const poolPda = genesisPoolPda(subjectMint, program.programId);

  const holderA = Keypair.generate();
  const holderB = Keypair.generate();
  let treasury: PublicKey;
  let assetA: PublicKey;
  let genesisA: PublicKey;

  /** A raw mpl-core `TransferV1`, so the test can move an asset the way any
   *  wallet or marketplace would — outside this program entirely. */
  function transferV1(asset: PublicKey, owner: PublicKey, newOwner: PublicKey) {
    const none = MPL_CORE_PROGRAM_ID; // mpl-core's sentinel for an absent optional account
    return new anchor.web3.TransactionInstruction({
      programId: MPL_CORE_PROGRAM_ID,
      keys: [
        { pubkey: asset, isSigner: false, isWritable: true },
        { pubkey: none, isSigner: false, isWritable: false }, // collection: none
        { pubkey: owner, isSigner: true, isWritable: true }, // payer
        { pubkey: none, isSigner: false, isWritable: false }, // authority: defaults to payer
        { pubkey: newOwner, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: none, isSigner: false, isWritable: false }, // log wrapper: none
      ],
      data: Buffer.from([14, 0]), // TransferV1, compression_proof: None
    });
  }

  before(async () => {
    const existing = await program.account.global.fetchNullable(globalPda);
    if (existing) {
      treasury = existing.treasury;
    } else {
      treasury = Keypair.generate().publicKey;
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda,
          treasury,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    }

    for (const who of [holderA, holderB]) {
      const sig = await provider.connection.requestAirdrop(who.publicKey, LAMPORTS_PER_SOL);
      await provider.connection.confirmTransaction(sig, "confirmed");
    }

    await program.methods
      .launchToken(
        { emerging: {} },
        { name: "Sec Fixes", symbol: "SEC", uri: "https://attention.fi/s.json" }
      )
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint: subjectMint,
        curve: curvePda,
        vault: ata(curvePda, subjectMint),
        metadata: PublicKey.findProgramAddressSync(
          [
            Buffer.from("metadata"),
            TOKEN_METADATA_PROGRAM_ID.toBuffer(),
            subjectMint.toBuffer(),
          ],
          TOKEN_METADATA_PROGRAM_ID
        )[0],
        tokenMetadataProgram: TOKEN_METADATA_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();

    // One fee-share NFT to holder A, then a deposit so there is something to claim.
    const asset = Keypair.generate();
    assetA = asset.publicKey;
    [genesisA] = PublicKey.findProgramAddressSync(
      [Buffer.from("genesis"), assetA.toBuffer()],
      program.programId
    );
    await program.methods
      .mintGenesis(1_000, "https://attention.fi/g.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        authority: wallet,
        global: globalPda,
        recipient: holderA.publicKey,
        subjectMint,
        curve: curvePda,
        genesis: genesisA,
        pool: poolPda,
        asset: assetA,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([asset])
      .rpc();

    await program.methods
      .depositGenesisFee(new anchor.BN(LAMPORTS_PER_SOL / 10))
      .accountsStrict({
        depositor: wallet,
        pool: poolPda,
        subjectMint,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  });

  it("moves the fee claim with the NFT when it changes hands", async () => {
    // A plain mpl-core transfer, outside this program — exactly what a
    // secondary sale is. The claim used to stay behind with the seller.
    const tx = new anchor.web3.Transaction().add(
      transferV1(assetA, holderA.publicKey, holderB.publicKey)
    );
    await anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [holderA], {
      commitment: "confirmed",
    });

    const claim = (who: Keypair) =>
      program.methods
        .claimGenesisFee()
        .accountsStrict({
          holder: who.publicKey,
          pool: poolPda,
          genesis: genesisA,
          asset: assetA,
        })
        .signers([who])
        .rpc();

    let threw = false;
    try {
      await claim(holderA);
    } catch (err) {
      threw = true;
      assert.include(String(err), "Unauthorized");
    }
    assert.isTrue(threw, "the seller no longer owns it and must not keep drawing on it");

    const before = await provider.connection.getBalance(holderB.publicKey);
    await claim(holderB);
    assert.isTrue(
      (await provider.connection.getBalance(holderB.publicKey)) > before,
      "the new owner receives the stream that came with the NFT"
    );

    // The cached field follows the truth rather than standing in for it.
    const genesis = await program.account.genesisNft.fetch(genesisA);
    assert.strictEqual(genesis.owner.toBase58(), holderB.publicKey.toBase58());
  });

  it("won't let a creator dilute holders past the whole fee stream", async () => {
    // 1,000 bps are already committed to holder B's NFT. The creator may issue
    // up to 9,000 more and not a basis point beyond — the rug this closes was
    // minting to themselves until the buyers' share rounded to nothing.
    const attempt = (shareBps: number) => {
      const asset = Keypair.generate();
      return program.methods
        .mintGenesis(shareBps, "https://attention.fi/g.json")
        .accountsStrict({
          featureGate: featureGatePda(program.programId),
          authority: wallet,
          global: globalPda,
          recipient: wallet,
          subjectMint,
          curve: curvePda,
          genesis: PublicKey.findProgramAddressSync(
            [Buffer.from("genesis"), asset.publicKey.toBuffer()],
            program.programId
          )[0],
          pool: poolPda,
          asset: asset.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([asset])
        .rpc();
    };

    let threw = false;
    try {
      await attempt(9_001);
    } catch (err) {
      threw = true;
      assert.include(String(err), "ShareOversubscribed");
    }
    assert.isTrue(threw, "a creator cannot commit more than they have");

    await attempt(9_000);
    const pool = await program.account.genesisPool.fetch(poolPda);
    assert.strictEqual(pool.totalShareBps.toString(), "10000", "exactly the whole stream");
  });

  it("pays genesis holders on a trade — the pool is no longer omittable", async () => {
    // The account is required now, so a trade cannot route the holders' slice
    // back to the creator by simply leaving it out.
    const before = await program.account.genesisPool.fetch(poolPda);
    await program.methods
      .buy(new anchor.BN(LAMPORTS_PER_SOL), new anchor.BN(0))
      .accountsStrict({
        buyer: wallet,
        global: globalPda,
        treasury,
        curve: curvePda,
        mint: subjectMint,
        vault: ata(curvePda, subjectMint),
        buyerTokenAccount: ata(wallet, subjectMint),
        perk: null,
        traderStats: null,
        genesisPool: poolPda,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(subjectMint, program.programId),
        curveFees: curveFeesPda(subjectMint, program.programId),
      })
      .rpc();

    const after = await program.account.genesisPool.fetch(poolPda);
    assert.isTrue(
      BigInt(after.reserves.toString()) > BigInt(before.reserves.toString()),
      "the holders' slice reached the pool instead of the creator's balance"
    );
  });

  it("bounds a promotion by what the payer authorised", async () => {
    // The listing itself doesn't matter here — the cost guard is checked before
    // anything is charged, and a ceiling of zero can never be satisfied.
    let threw = false;
    try {
      await program.methods
        .promoteListing(1, new anchor.BN(0))
        .accountsPartial({
          payer: wallet,
          treasury,
          subject: subjectMint,
          nftAuction: null,
          collectionAuction: null,
        })
        .rpc();
    } catch (err) {
      threw = true;
      // Either guard is fine: the point is that an unbounded charge is gone.
      assert.isTrue(
        String(err).includes("CostAboveMax") || String(err).includes("Unauthorized"),
        `unexpected failure: ${String(err).slice(0, 200)}`
      );
    }
    assert.isTrue(threw, "a promotion with no headroom cannot be charged");
  });

  it("refuses a placement price with no ceiling", async () => {
    let threw = false;
    try {
      await program.methods
        .setFeeConfig(null, new anchor.BN(String(11 * LAMPORTS_PER_SOL)))
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    } catch (err) {
      threw = true;
      assert.include(String(err), "InvalidConfig");
    }
    assert.isTrue(threw, "an unbounded daily price is what made a pending promotion unsafe");
  });
});

/**
 * Perks you earn rather than perks you're given.
 *
 * PERK_LEVEL_ACTIVITY_LAMPORTS described this ladder from the beginning and
 * nothing referenced it: claim_perk needed an admin-issued PerkGrant and
 * level_up needed the authority's signature. These cases drive the whole path
 * with a wallet that has no relationship to the protocol authority at all.
 */
describe("attention_fi earned perks", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const [feeConfigPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("feeconfig")],
    program.programId
  );

  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), mint.toBuffer()],
    program.programId
  );
  const genesisPool = genesisPoolPda(mint, program.programId);

  // Deliberately not the provider wallet: the point is that a wallet with no
  // privileges can climb the ladder alone.
  const trader = Keypair.generate();
  const [statsPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("trader"), trader.publicKey.toBuffer()],
    program.programId
  );
  const [perkAuthPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("perkauth")],
    program.programId
  );

  let treasury: PublicKey;
  let perkAsset: PublicKey;
  let perkPda: PublicKey;

  /** Buy `sol` SOL of the token as `trader`, crediting their activity. */
  async function buy(sol: number, withStats = true) {
    const tx = await program.methods
      .buy(new anchor.BN(sol * LAMPORTS_PER_SOL), new anchor.BN(0))
      .accountsPartial({
        buyer: trader.publicKey,
        treasury,
        curve: curvePda,
        mint,
        vault: ata(curvePda, mint),
        buyerTokenAccount: ata(trader.publicKey, mint),
        perk: null,
        genesisPool,
        traderStats: withStats ? statsPda : null,
      })
      .transaction();
    await anchor.web3.sendAndConfirmTransaction(
      provider.connection,
      tx,
      [trader],
      {
        commitment: "confirmed",
      }
    );
  }

  const score = async () => {
    const s = await program.account.traderStats.fetch(statsPda);
    return s.volumeLamports.toNumber() + s.depositsLamports.toNumber() * 2;
  };

  before(async () => {
    const existing = await program.account.global.fetchNullable(globalPda);
    if (existing) {
      treasury = existing.treasury;
    } else {
      treasury = Keypair.generate().publicKey;
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda,
          treasury,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    }

    const sig = await provider.connection.requestAirdrop(
      trader.publicKey,
      50 * LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(sig, "confirmed");

    await program.methods
      .launchToken(
        { emerging: {} },
        { name: "Earned", symbol: "EARN", uri: "https://attention.fi/e.json" }
      )
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint,
        curve: curvePda,
        vault: ata(curvePda, mint),
        metadata: PublicKey.findProgramAddressSync(
          [
            Buffer.from("metadata"),
            TOKEN_METADATA_PROGRAM_ID.toBuffer(),
            mint.toBuffer(),
          ],
          TOKEN_METADATA_PROGRAM_ID
        )[0],
        tokenMetadataProgram: TOKEN_METADATA_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();
  });

  it("lets a trader open their own activity record", async () => {
    const tx = await program.methods
      .openTraderStats()
      .accountsPartial({ owner: trader.publicKey, stats: statsPda })
      .transaction();
    await anchor.web3.sendAndConfirmTransaction(
      provider.connection,
      tx,
      [trader],
      {
        commitment: "confirmed",
      }
    );

    const stats = await program.account.traderStats.fetch(statsPda);
    assert.equal(stats.owner.toBase58(), trader.publicKey.toBase58());
    assert.equal(stats.volumeLamports.toNumber(), 0, "starts from zero");
  });

  it("refuses a perk before the first threshold is cleared", async () => {
    await buy(0.5);
    assert.isBelow(
      await score(),
      LAMPORTS_PER_SOL,
      "half a SOL is short of rung 1"
    );

    const asset = Keypair.generate();
    try {
      const tx = await program.methods
        .claimEarnedPerk("https://attention.fi/p.json")
        .accountsPartial({
          recipient: trader.publicKey,
          stats: statsPda,
          perkAuthority: perkAuthPda,
          asset: asset.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
        })
        .transaction();
      await anchor.web3.sendAndConfirmTransaction(
        provider.connection,
        tx,
        [trader, asset],
        {
          commitment: "confirmed",
        }
      );
      assert.fail("claimed a perk without the activity for it");
    } catch (e) {
      assert.include(String(e), "InsufficientActivity");
    }
  });

  it("mints a perk on the trader's own volume, with no grant and no authority", async () => {
    await buy(1);
    assert.isAtLeast(await score(), LAMPORTS_PER_SOL);

    const asset = Keypair.generate();
    perkAsset = asset.publicKey;
    [perkPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("perk"), perkAsset.toBuffer()],
      program.programId
    );

    const tx = await program.methods
      .claimEarnedPerk("https://attention.fi/p.json")
      .accountsPartial({
        recipient: trader.publicKey,
        stats: statsPda,
        perkAuthority: perkAuthPda,
        perk: perkPda,
        asset: perkAsset,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
      })
      .transaction();
    await anchor.web3.sendAndConfirmTransaction(
      provider.connection,
      tx,
      [trader, asset],
      {
        commitment: "confirmed",
      }
    );

    const perk = await program.account.perkNft.fetch(perkPda);
    assert.equal(perk.owner.toBase58(), trader.publicKey.toBase58());
    assert.equal(perk.level, 1, "level 1 is what ~1.5 SOL of volume earns");
    assert.equal(perk.discountBps, 1000);
  });

  it("refuses a level-up until the next rung's activity is there", async () => {
    assert.isBelow(await score(), 5 * LAMPORTS_PER_SOL, "level 2 needs 5 SOL");
    try {
      const tx = await program.methods
        .levelUp()
        .accountsPartial({
          owner: trader.publicKey,
          stats: statsPda,
          perkAuthority: perkAuthPda,
          perk: perkPda,
          asset: perkAsset,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
        })
        .transaction();
      await anchor.web3.sendAndConfirmTransaction(
        provider.connection,
        tx,
        [trader],
        {
          commitment: "confirmed",
        }
      );
      assert.fail("levelled up without the activity for it");
    } catch (e) {
      assert.include(String(e), "InsufficientActivity");
    }
  });

  it("levels up once the trading is there — no authority signature anywhere", async () => {
    await buy(4);
    assert.isAtLeast(await score(), 5 * LAMPORTS_PER_SOL);

    const tx = await program.methods
      .levelUp()
      .accountsPartial({
        owner: trader.publicKey,
        stats: statsPda,
        perkAuthority: perkAuthPda,
        perk: perkPda,
        asset: perkAsset,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
      })
      .transaction();
    await anchor.web3.sendAndConfirmTransaction(
      provider.connection,
      tx,
      [trader],
      {
        commitment: "confirmed",
      }
    );

    const perk = await program.account.perkNft.fetch(perkPda);
    assert.equal(perk.level, 2);
    assert.equal(perk.discountBps, 2000, "20% off the fee at level 2");
  });

  it("will not let one wallet level up another's perk", async () => {
    // The provider wallet is the protocol authority, which used to be exactly
    // who could do this. It now has no more standing than anyone else.
    try {
      await program.methods
        .levelUp()
        .accountsPartial({
          owner: wallet,
          stats: statsPda,
          perkAuthority: perkAuthPda,
          perk: perkPda,
          asset: perkAsset,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
        })
        .rpc();
      assert.fail("the authority levelled up somebody else's perk");
    } catch (e) {
      // Fails on the seeds (the authority's own stats PDA) or on the owner
      // constraint — either way it does not go through.
      assert.match(
        String(e),
        /ConstraintSeeds|Unauthorized|AccountNotInitialized/
      );
    }
  });

  it("keeps trading working for a client that never passes the account", async () => {
    const before = await score();
    await buy(0.25, false);
    assert.equal(await score(), before, "no accrual, but the trade landed");
  });
});

/**
 * The emergency stop.
 *
 * The pre-launch checklist calls this CRITICAL, citing Pump's May 2024 exploit
 * — a former employee who kept migration access. What these cases pin down is
 * the asymmetry that makes it worth having: one guardian can stop the protocol
 * in a single transaction, and no one guardian can start it again.
 */
describe("attention_fi emergency pause", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const guardians = guardiansPda(program.programId);

  // Three guardians, two needed to resume. None of them is the authority.
  const g1 = Keypair.generate();
  const g2 = Keypair.generate();
  const g3 = Keypair.generate();
  const outsider = Keypair.generate();

  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), mint.toBuffer()],
    program.programId
  );
  let treasury: PublicKey;

  const state = () => program.account.guardians.fetch(guardians);

  function buyIx(sol: number) {
    return program.methods
      .buy(new anchor.BN(sol * LAMPORTS_PER_SOL), new anchor.BN(0))
      .accountsPartial({
        buyer: wallet,
        treasury,
        curve: curvePda,
        mint,
        vault: ata(curvePda, mint),
        buyerTokenAccount: ata(wallet, mint),
        perk: null,
        traderStats: null,
        genesisPool: genesisPoolPda(mint, program.programId),
        curveFees: curveFeesPda(mint, program.programId),
        guardians,
      });
  }

  // Every step here waits for "confirmed". The guardian and stranger transactions
  // go through sendAndConfirmTransaction, which simulates against confirmed
  // state; a preceding .rpc() returns at the provider's default "processed",
  // so without this a guardian could act before the set or pause it depends on
  // was visible to it, and the test saw the wrong error.
  async function signedBy(kp: Keypair, build: () => any) {
    const tx = await build().transaction();
    return anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [kp], {
      commitment: "confirmed",
    });
  }

  before(async () => {
    const existing = await program.account.global.fetchNullable(globalPda);
    if (existing) {
      treasury = existing.treasury;
    } else {
      treasury = Keypair.generate().publicKey;
      await program.methods
        .initialize()
        .accountsPartial({ authority: wallet, treasury })
        .rpc({ commitment: "confirmed" });
    }
    for (const who of [g1, g2, g3, outsider]) {
      const sig = await provider.connection.requestAirdrop(who.publicKey, LAMPORTS_PER_SOL);
      await provider.connection.confirmTransaction(sig, "confirmed");
    }
    await program.methods
      .launchToken({ emerging: {} }, { name: "Pause", symbol: "PAUS", uri: "" })
      .accountsPartial({
        creator: wallet,
        mint,
        curve: curvePda,
        vault: ata(curvePda, mint),
        ...metadataAccounts(mint),
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([mintKp])
      .rpc({ commitment: "confirmed" });
  });

  it("trades normally before any guardian set exists", async () => {
    // The account is empty at this point, which must read as "not paused"
    // rather than as an error — otherwise deploying would brick every trade
    // until set_guardians ran.
    const info = await provider.connection.getAccountInfo(guardians);
    assert.isNull(info, "no guardian set installed yet");
    await buyIx(1).rpc({ commitment: "confirmed" });
  });

  it("installs a 2-of-3 set, and refuses a set that could never resume", async () => {
    try {
      await program.methods
        .setGuardians([g1.publicKey, g2.publicKey], 3)
        .accountsPartial({ authority: wallet, guardians })
        .rpc({ commitment: "confirmed" });
      assert.fail("accepted a threshold above the member count");
    } catch (e) {
      assert.include(String(e), "InvalidGuardianSet");
    }

    try {
      await program.methods
        .setGuardians([g1.publicKey, g1.publicKey, g2.publicKey], 2)
        .accountsPartial({ authority: wallet, guardians })
        .rpc({ commitment: "confirmed" });
      assert.fail("accepted a duplicated guardian");
    } catch (e) {
      assert.include(String(e), "InvalidGuardianSet");
    }

    await program.methods
      .setGuardians([g1.publicKey, g2.publicKey, g3.publicKey], 2)
      .accountsPartial({ authority: wallet, guardians })
      .rpc({ commitment: "confirmed" });

    const s = await state();
    assert.equal(s.count, 3);
    assert.equal(s.threshold, 2);
    assert.isFalse(s.paused, "installing a set doesn't halt anything");
  });

  it("lets one guardian stop the protocol, and refuses a stranger", async () => {
    try {
      await signedBy(outsider, () =>
        program.methods.pause().accountsPartial({ guardian: outsider.publicKey, guardians })
      );
      assert.fail("a non-guardian paused the protocol");
    } catch (e) {
      assert.include(String(e), "NotGuardian");
    }

    // One signature, one transaction. An exploit doesn't wait for a quorum.
    await signedBy(g1, () =>
      program.methods.pause().accountsPartial({ guardian: g1.publicKey, guardians })
    );
    assert.isTrue((await state()).paused);
  });

  it("refuses trades, swaps and migrations while paused", async () => {
    try {
      await buyIx(1).rpc({ commitment: "confirmed" });
      assert.fail("bought while paused");
    } catch (e) {
      assert.include(String(e), "ProtocolPaused");
    }
  });

  it("still lets a creator claim what they were already owed", async () => {
    // Deliberate: a pause stops new risk, it does not trap money the ledger
    // already says is owed. Freezing withdrawals turns an incident into a run.
    const curve = await program.account.bondingCurve.fetch(curvePda);
    assert.isTrue(curve.creatorFees.gtn(0), "the earlier buy accrued creator fees");
    const ix = await program.methods
      .claimCreatorFee()
      .accountsPartial({ creator: wallet, mint, curve: curvePda })
      .instruction();
    assert.isTrue(
      ix.keys.every((k: any) => !k.pubkey.equals(guardians)),
      "claim_creator_fee is not gated on the pause"
    );
  });

  it("will not resume on one guardian, however many times they ask", async () => {
    await signedBy(g1, () =>
      program.methods.resume().accountsPartial({ guardian: g1.publicKey, guardians })
    );
    assert.isTrue((await state()).paused, "one approval is not two");

    // Re-approving must not carry the vote on its own.
    await signedBy(g1, () =>
      program.methods.resume().accountsPartial({ guardian: g1.publicKey, guardians })
    );
    const s = await state();
    assert.isTrue(s.paused, "the same guardian twice is still one approval");
    assert.equal(s.resumeCount, 1);
  });

  it("resumes on the second guardian, and trading works again", async () => {
    await signedBy(g2, () =>
      program.methods.resume().accountsPartial({ guardian: g2.publicKey, guardians })
    );
    const s = await state();
    assert.isFalse(s.paused);
    assert.equal(s.resumeCount, 0, "approvals are cleared once spent");
    await buyIx(0.5).rpc({ commitment: "confirmed" });
  });

  it("clears stale approvals when a fresh pause is pulled", async () => {
    await signedBy(g1, () =>
      program.methods.resume().accountsPartial({ guardian: g1.publicKey, guardians })
    ).then(
      () => assert.fail("resumed while not paused"),
      (e) => assert.include(String(e), "NotPaused")
    );

    await signedBy(g1, () =>
      program.methods.pause().accountsPartial({ guardian: g1.publicKey, guardians })
    );
    assert.equal((await state()).resumeCount, 0);

    // And pausing again is refused, so one guardian can't cancel a resume vote
    // in progress by spamming pause.
    await signedBy(g3, () =>
      program.methods.pause().accountsPartial({ guardian: g3.publicKey, guardians })
    ).then(
      () => assert.fail("paused while already paused"),
      (e) => assert.include(String(e), "ProtocolPaused")
    );

    await signedBy(g2, () =>
      program.methods.resume().accountsPartial({ guardian: g2.publicKey, guardians })
    );
    await signedBy(g3, () =>
      program.methods.resume().accountsPartial({ guardian: g3.publicKey, guardians })
    );
    assert.isFalse((await state()).paused, "any two of the three can resume");
  });

  it("does not let the protocol authority pause or resume by itself", async () => {
    // The authority chooses the guardians; it is not one. An authority key that
    // could also stop or start the protocol would make the threshold
    // decorative, which is the whole finding this closes.
    try {
      await program.methods
        .pause()
        .accountsPartial({ guardian: wallet, guardians })
        .rpc({ commitment: "confirmed" });
      assert.fail("the authority paused without being a guardian");
    } catch (e) {
      assert.include(String(e), "NotGuardian");
    }
  });
});

/**
 * Launch rate limiting.
 *
 * The checklist's reasoning: "Without limits, bots will launch hundreds of fake
 * narrative tokens to pollute the feed." The feed is the product, so this isn't
 * housekeeping. What these cases pin is the part that's easy to get wrong — the
 * window slides rather than resetting, so a burst across a boundary is refused.
 */
describe("attention_fi launch rate limit", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const policy = launchPolicyPda(program.programId);

  // A dedicated creator, so this describe's quota is its own.
  const creator = Keypair.generate();
  const quota = launchQuotaPda(creator.publicKey, program.programId);

  async function launch(): Promise<string> {
    const kp = Keypair.generate();
    const [curve] = PublicKey.findProgramAddressSync(
      [Buffer.from("curve"), kp.publicKey.toBuffer()],
      program.programId
    );
    const tx = await program.methods
      .launchToken({ newEntrant: {} }, META)
      .accountsPartial({
        creator: creator.publicKey,
        mint: kp.publicKey,
        curve,
        vault: ata(curve, kp.publicKey),
        ...metadataAccounts(kp.publicKey),
        rent: SYSVAR_RENT_PUBKEY,
      })
      .transaction();
    return anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [creator, kp], {
      commitment: "confirmed",
    });
  }

  before(async () => {
    const existing = await program.account.global.fetchNullable(globalPda);
    if (!existing) {
      await program.methods
        .initialize()
        .accountsPartial({ authority: wallet, treasury: Keypair.generate().publicKey })
        .rpc({ commitment: "confirmed" });
    }
    const sig = await provider.connection.requestAirdrop(
      creator.publicKey,
      20 * LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(sig, "confirmed");
  });

  it("enforces the policy in force, three per day", async () => {
    // The suite runs under a deliberately permissive policy (see the root
    // hook), so this describe installs the real one first. The *default* — 3
    // per 24h with no policy account at all — is covered by the host tests in
    // launch_quota.rs, which is where an absent account can actually be
    // simulated.
    await program.methods
      .setLaunchPolicy(3, new anchor.BN(86_400))
      .accountsPartial({ authority: wallet, policy })
      .rpc({ commitment: "confirmed" });

    await launch();
    await launch();
    await launch();
    const q = await program.account.launchQuota.fetch(quota);
    assert.equal(
      q.stamps.filter((s: anchor.BN) => !s.isZero()).length,
      3,
      "three launches recorded"
    );
  });

  it("refuses the fourth launch inside the window", async () => {
    try {
      await launch();
      assert.fail("launched past the cap");
    } catch (e) {
      assert.include(String(e), "LaunchRateLimited");
    }
  });

  it("counts every mechanism against one quota", async () => {
    // A per-instruction limit is four times the limit to anyone willing to call
    // a different one, so a Dutch auction must hit the same wall.
    const kp = Keypair.generate();
    const [auction] = PublicKey.findProgramAddressSync(
      [Buffer.from("auction"), kp.publicKey.toBuffer()],
      program.programId
    );
    try {
      const tx = await program.methods
        .startAuction(
          { emerging: {} },
          new anchor.BN(LAMPORTS_PER_SOL),
          new anchor.BN(LAMPORTS_PER_SOL / 2),
          new anchor.BN(3600),
          META
        )
        .accountsPartial({
          creator: creator.publicKey,
          mint: kp.publicKey,
          auction,
          vault: ata(auction, kp.publicKey),
          ...metadataAccounts(kp.publicKey),
          rent: SYSVAR_RENT_PUBKEY,
        })
        .transaction();
      await anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [creator, kp], {
        commitment: "confirmed",
      });
      assert.fail("a different mechanism dodged the quota");
    } catch (e) {
      assert.include(String(e), "LaunchRateLimited");
    }
  });

  it("lets the authority retune the limit, and refuses an unenforceable one", async () => {
    try {
      await program.methods
        .setLaunchPolicy(200, new anchor.BN(86_400))
        .accountsPartial({ authority: wallet, policy })
        .rpc({ commitment: "confirmed" });
      assert.fail("accepted a cap larger than the ring can remember");
    } catch (e) {
      assert.include(String(e), "InvalidLaunchPolicy");
    }

    // Widen the cap; the blocked creator can launch again immediately.
    await program.methods
      .setLaunchPolicy(5, new anchor.BN(86_400))
      .accountsPartial({ authority: wallet, policy })
      .rpc({ commitment: "confirmed" });
    const p = await program.account.launchPolicy.fetch(policy);
    assert.equal(p.maxLaunches, 5);

    await launch();
    const q = await program.account.launchQuota.fetch(quota);
    assert.equal(q.stamps.filter((s: anchor.BN) => !s.isZero()).length, 4);
  });

  after(async () => {
    // Leave the suite as it was found: a strict policy escaping this describe
    // would break whatever runs next, and mocha's ordering is not a promise.
    await program.methods
      .setLaunchPolicy(8, new anchor.BN(1))
      .accountsPartial({ authority: wallet, policy })
      .rpc({ commitment: "confirmed" });
  });

  it("will not let a non-authority set the policy", async () => {
    const stranger = Keypair.generate();
    const sig = await provider.connection.requestAirdrop(stranger.publicKey, LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig, "confirmed");
    try {
      const tx = await program.methods
        .setLaunchPolicy(8, new anchor.BN(86_400))
        .accountsPartial({ authority: stranger.publicKey, policy })
        .transaction();
      await anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [stranger], {
        commitment: "confirmed",
      });
      assert.fail("a stranger retuned the launch policy");
    } catch (e) {
      assert.match(String(e), /Unauthorized|ConstraintAddress/);
    }
  });
});

/**
 * Disowning a token.
 *
 * The strategy brief's biggest non-obvious risk: a token reaches a real market
 * cap for someone who then posts "I didn't launch this, don't buy it". What
 * these cases pin is the asymmetry — the door closes, the room stays unlocked.
 */
describe("attention_fi disavowal", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), mint.toBuffer()],
    program.programId
  );
  const [disavowal] = PublicKey.findProgramAddressSync(
    [Buffer.from("disavow"), mint.toBuffer()],
    program.programId
  );
  let treasury: PublicKey;

  const buyIx = (sol: number) =>
    program.methods
      .buy(new anchor.BN(sol * LAMPORTS_PER_SOL), new anchor.BN(0))
      .accountsPartial({
        buyer: wallet,
        treasury,
        curve: curvePda,
        mint,
        vault: ata(curvePda, mint),
        buyerTokenAccount: ata(wallet, mint),
        perk: null,
        traderStats: null,
        genesisPool: genesisPoolPda(mint, program.programId),
        curveFees: curveFeesPda(mint, program.programId),
      });

  before(async () => {
    const g = await program.account.global.fetchNullable(globalPda);
    treasury = g ? g.treasury : Keypair.generate().publicKey;
    if (!g) {
      await program.methods
        .initialize()
        .accountsPartial({ authority: wallet, treasury })
        .rpc();
    }
    await program.methods
      .launchToken({ emerging: {} }, { name: "Disowned", symbol: "DIS", uri: "" })
      .accountsPartial({
        creator: wallet,
        mint,
        curve: curvePda,
        vault: ata(curvePda, mint),
        ...metadataAccounts(mint),
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([mintKp])
      .rpc();
    await buyIx(2).rpc();
  });

  it("trades normally before anyone objects", async () => {
    const info = await provider.connection.getAccountInfo(disavowal);
    assert.isNull(info, "no disavowal recorded");
    await buyIx(0.5).rpc();
  });

  it("lets a guardian disown it without the authority's key", async () => {
    // Guardians exist to act on foul play fast. A quorum here would mean the
    // flag lands a day after the screenshots.
    const guardians = guardiansPda(program.programId);
    const state = await program.account.guardians.fetchNullable(guardians);
    assert.isNotNull(state, "the pause describe installs a guardian set");

    await program.methods
      .disavowToken({ disowned: {} })
      .accountsPartial({ signer: wallet, mint, disavowal })
      .rpc();

    const d = await program.account.tokenDisavowal.fetch(disavowal);
    assert.equal(d.mint.toBase58(), mint.toBase58());
    assert.deepEqual(d.reason, { disowned: {} });
  });

  it("refuses new money into a disowned token", async () => {
    try {
      await buyIx(0.5).rpc();
      assert.fail("bought a disowned token");
    } catch (e) {
      assert.include(String(e), "TokenDisavowed");
    }
  });

  it("still lets holders sell out of it", async () => {
    // The whole point. Freezing exits would make holders pay for somebody
    // else's misrepresentation, which is the opposite of protecting them.
    const before = await provider.connection.getBalance(wallet);
    const balance = await provider.connection.getTokenAccountBalance(ata(wallet, mint));
    const held = BigInt(balance.value.amount);
    assert.isTrue(held > 0n, "holding something to sell");

    await program.methods
      .sell(new anchor.BN((held / 2n).toString()), new anchor.BN(0))
      .accountsPartial({
        seller: wallet,
        treasury,
        curve: curvePda,
        mint,
        vault: ata(curvePda, mint),
        sellerTokenAccount: ata(wallet, mint),
        perk: null,
        traderStats: null,
        genesisPool: genesisPoolPda(mint, program.programId),
        curveFees: curveFeesPda(mint, program.programId),
      })
      .rpc();

    assert.isAbove(
      await provider.connection.getBalance(wallet),
      before,
      "the seller got paid"
    );
  });

  it("refuses a stranger, in both directions", async () => {
    const stranger = Keypair.generate();
    const sig = await provider.connection.requestAirdrop(
      stranger.publicKey,
      LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(sig, "confirmed");

    const other = Keypair.generate().publicKey;
    const [otherDisavowal] = PublicKey.findProgramAddressSync(
      [Buffer.from("disavow"), other.toBuffer()],
      program.programId
    );
    for (const [label, build] of [
      [
        "disavow",
        () =>
          program.methods
            .disavowToken({ abuse: {} })
            .accountsPartial({ signer: stranger.publicKey, mint: other, disavowal: otherDisavowal }),
      ],
      [
        "restore",
        () =>
          program.methods
            .restoreToken()
            .accountsPartial({ authority: stranger.publicKey, mint, disavowal }),
      ],
    ] as [string, () => any][]) {
      try {
        const tx = await build().transaction();
        await anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [stranger], {
          commitment: "confirmed",
        });
        assert.fail(`a stranger could ${label}`);
      } catch (e) {
        assert.match(String(e), /Unauthorized|ConstraintAddress/);
      }
    }
  });

  it("restores cleanly, leaving no permanent accusation behind", async () => {
    await program.methods
      .restoreToken()
      .accountsPartial({ authority: wallet, mint, disavowal })
      .rpc();

    // Closed, not flagged-false: a lingering record would read as an
    // accusation that was merely withdrawn.
    assert.isNull(
      await provider.connection.getAccountInfo(disavowal),
      "the record is gone entirely"
    );
    await buyIx(0.5).rpc();
  });
});

/**
 * A collection sale has to deliver the cards, not just authority over them.
 *
 * This is the test that was missing when the bug shipped. A Core asset has an
 * `owner` and, separately, an `UpdateAuthority` that may point at a collection.
 * Selling the collection reassigns the latter; for a while the code assumed
 * that carried the former with it. It does not — buyers received authority
 * over a deck whose cards were still in the seller's wallet, free to be sold
 * again individually. Asserting on the auction PDA alone would still pass
 * against that bug, so every assertion here reads the member assets' `owner`
 * byte range straight from the chain.
 */
describe("attention_fi collection sale moves the cards", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.AttentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const collectionKp = Keypair.generate();
  const memberKps = [Keypair.generate(), Keypair.generate()];
  const buyer = Keypair.generate();

  const START = 0.4 * LAMPORTS_PER_SOL;
  const FLOOR = 0.1 * LAMPORTS_PER_SOL;

  function collectionAuctionPda(collection: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("colauction"), collection.toBuffer()],
      program.programId
    )[0];
  }

  /** The `owner` field of a Core asset: key(1) then 32 bytes. */
  async function ownerOf(asset: PublicKey): Promise<string> {
    const info = await provider.connection.getAccountInfo(asset);
    assert.ok(info, "asset account should exist");
    return new PublicKey(info!.data.subarray(1, 33)).toBase58();
  }

  /** Members as remaining accounts, in the order the program will move them. */
  function memberAccounts() {
    return memberKps.map((kp) => ({
      pubkey: kp.publicKey,
      isSigner: false,
      isWritable: true,
    }));
  }

  before(async () => {
    const sig = await provider.connection.requestAirdrop(
      buyer.publicKey,
      5 * LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(sig, "confirmed");

    await program.methods
      .createCollection("Deck", "https://attention.fi/deck.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        payer: wallet,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([collectionKp])
      .rpc();

    for (const [i, kp] of memberKps.entries()) {
      await program.methods
        .mintNft(`Card ${i + 1}`, "https://attention.fi/card.json")
        .accountsPartial({
          payer: wallet,
          recipient: wallet,
          asset: kp.publicKey,
          collection: collectionKp.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([kp])
        .rpc();
    }
  });

  it("escrows every card when the collection is listed", async () => {
    for (const kp of memberKps) {
      assert.equal(
        await ownerOf(kp.publicKey),
        wallet.toBase58(),
        "the seller owns the cards before listing"
      );
    }

    await program.methods
      .listCollectionAuction(
        new anchor.BN(START),
        new anchor.BN(FLOOR),
        new anchor.BN(3600)
      )
      .accountsPartial({
        creator: wallet,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts(memberAccounts())
      .preInstructions([
        anchor.web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 }),
      ])
      .rpc();

    const escrow = collectionAuctionPda(collectionKp.publicKey).toBase58();
    for (const kp of memberKps) {
      assert.equal(
        await ownerOf(kp.publicKey),
        escrow,
        "the escrow holds the cards while listed, so the seller cannot sell them twice"
      );
    }
  });

  it("refuses a listing that does not carry every member", async () => {
    // The count is checked against the collection's own current_size, so a
    // caller cannot escrow half a deck and advertise a whole one.
    const otherCollection = Keypair.generate();
    const lonelyCard = Keypair.generate();
    await program.methods
      .createCollection("Partial", "https://attention.fi/partial.json")
      .accountsStrict({
        featureGate: featureGatePda(program.programId),
        payer: wallet,
        collection: otherCollection.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([otherCollection])
      .rpc();
    for (const kp of [lonelyCard, Keypair.generate()]) {
      await program.methods
        .mintNft("Card", "https://attention.fi/card.json")
        .accountsPartial({
          payer: wallet,
          recipient: wallet,
          asset: kp.publicKey,
          collection: otherCollection.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([kp])
        .rpc();
    }

    try {
      await program.methods
        .listCollectionAuction(
          new anchor.BN(START),
          new anchor.BN(FLOOR),
          new anchor.BN(3600)
        )
        .accountsPartial({
          creator: wallet,
          collection: otherCollection.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        // One of two — deliberately short.
        .remainingAccounts([
          { pubkey: lonelyCard.publicKey, isSigner: false, isWritable: true },
        ])
        .rpc();
      assert.fail("a partial deck should not be listable");
    } catch (e: any) {
      assert.include(
        e.toString(),
        "CollectionMembersMismatch",
        "the count must be checked against the collection's real size"
      );
    }
  });

  it("hands the cards to the buyer, not just the collection", async () => {
    const global = PublicKey.findProgramAddressSync(
      [Buffer.from("global")],
      program.programId
    )[0];
    const treasury = (await program.account.global.fetch(global)).treasury;

    await program.methods
      .buyCollection(new anchor.BN(START * 2))
      .accountsPartial({
        buyer: buyer.publicKey,
        treasury,
        creator: wallet,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        guardians: guardiansPda(program.programId),
        feeConfig: feeConfigPda(program.programId),
      })
      .remainingAccounts(memberAccounts())
      .preInstructions([
        anchor.web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 }),
      ])
      .signers([buyer])
      .rpc();

    // The assertion the old code would fail. Authority moving is not enough.
    for (const kp of memberKps) {
      assert.equal(
        await ownerOf(kp.publicKey),
        buyer.publicKey.toBase58(),
        "the buyer owns the cards outright, not merely authority over them"
      );
    }

    const collectionInfo = await provider.connection.getAccountInfo(
      collectionKp.publicKey
    );
    assert.equal(
      new PublicKey(collectionInfo!.data.subarray(1, 33)).toBase58(),
      buyer.publicKey.toBase58(),
      "and the collection's update authority as well"
    );

    const auction = await program.account.collectionAuction.fetch(
      collectionAuctionPda(collectionKp.publicKey)
    );
    assert.isTrue(auction.complete, "the listing is closed");
  });

  it("lets the buyer list again what they just bought", async () => {
    // The first sale used to be the last one possible. The auction PDA was
    // opened with `init` and nothing ever closed it, so the seeds — derived
    // from the collection — were spent permanently: whoever bought a deck
    // owned something they could never sell on, and a delisted collection
    // could never be relisted either.
    await program.methods
      .listCollectionAuction(
        new anchor.BN(START),
        new anchor.BN(FLOOR),
        new anchor.BN(3600)
      )
      .accountsPartial({
        creator: buyer.publicKey,
        collection: collectionKp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts(memberAccounts())
      .preInstructions([
        anchor.web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 }),
      ])
      .signers([buyer])
      .rpc();

    const relisted = await program.account.collectionAuction.fetch(
      collectionAuctionPda(collectionKp.publicKey)
    );
    assert.equal(
      relisted.creator.toBase58(),
      buyer.publicKey.toBase58(),
      "the new listing belongs to the buyer, not the wallet that sold to them"
    );
    assert.isFalse(
      relisted.complete,
      "and is live rather than inheriting the settled flag of the listing before it"
    );

    const escrow = collectionAuctionPda(collectionKp.publicKey).toBase58();
    for (const kp of memberKps) {
      assert.equal(
        await ownerOf(kp.publicKey),
        escrow,
        "the cards are escrowed again under the new listing"
      );
    }
  });

  it("refuses to relist while a listing is still live", async () => {
    // Reuse is only safe once the previous listing is settled. Without the
    // guard, relisting would reset price and clock under a live auction and
    // strand whatever the escrow still held.
    try {
      await program.methods
        .listCollectionAuction(
          new anchor.BN(START),
          new anchor.BN(FLOOR),
          new anchor.BN(3600)
        )
        .accountsPartial({
          creator: buyer.publicKey,
          collection: collectionKp.publicKey,
          mplCoreProgram: MPL_CORE_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .remainingAccounts(memberAccounts())
        .preInstructions([
          anchor.web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 }),
        ])
        .signers([buyer])
        .rpc();
      assert.fail("a live listing should not be overwritable");
    } catch (e: any) {
      assert.include(
        e.toString(),
        "AlreadyListed",
        "the guard must fire before anything is moved"
      );
    }
  });
});

// The on-chain scope switch. A disabled feature refuses new entries and leaves
// exits open; the kept loop (launch on the bonding curve, buy) never reads it.
describe("attention_fi feature gate", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const gate = featureGatePda(program.programId);

  // Mirrors features.rs.
  const FEATURE_DUTCH = 1 << 0;
  const FEATURE_CONVICTION = 1 << 1;
  const FEATURE_REVENUE = 1 << 2;
  const FEATURE_NFT = 1 << 3;
  const FEATURE_PERKS = 1 << 4;
  const FEATURE_MARKETING = 1 << 5;
  const ALL =
    FEATURE_DUTCH |
    FEATURE_CONVICTION |
    FEATURE_REVENUE |
    FEATURE_NFT |
    FEATURE_PERKS |
    FEATURE_MARKETING;

  const confirmed = { commitment: "confirmed" as const };
  const setGate = (disabled: number) =>
    program.methods
      .setFeatureGate(disabled)
      .accountsPartial({ authority: wallet, global: globalPda, featureGate: gate })
      .rpc(confirmed);

  const createCollection = (kp: Keypair) =>
    program.methods
      .createCollection("Gate Run", "https://attention.fi/gate.json")
      .accountsStrict({
        featureGate: gate,
        payer: wallet,
        collection: kp.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([kp])
      .rpc(confirmed);

  before(async () => {
    const existing = await program.account.global.fetchNullable(globalPda);
    if (!existing) {
      await program.methods
        .initialize()
        .accountsPartial({ authority: wallet, treasury: Keypair.generate().publicKey })
        .rpc(confirmed);
    }
  });

  // Every later run, and the rest of this one, expects the program ungated.
  after(async () => {
    await setGate(0);
  });

  it("is only set by the authority, and only with bits the program defines", async () => {
    const stranger = Keypair.generate();
    const sig = await provider.connection.requestAirdrop(stranger.publicKey, LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig, "confirmed");
    try {
      const tx = await program.methods
        .setFeatureGate(FEATURE_NFT)
        .accountsPartial({ authority: stranger.publicKey, global: globalPda, featureGate: gate })
        .transaction();
      await anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [stranger], confirmed);
      assert.fail("a stranger set the gate");
    } catch (e) {
      assert.include(String(e), "Unauthorized");
    }

    try {
      await setGate(1 << 6);
      assert.fail("accepted a bit the program doesn't define");
    } catch (e) {
      assert.include(String(e), "InvalidFeatureMask");
    }
  });

  it("refuses new entries into a disabled feature and leaves its exits open", async () => {
    // Made while NFTs are enabled, so there's something to exit from.
    const before = Keypair.generate();
    await createCollection(before);

    await setGate(FEATURE_NFT);
    assert.strictEqual(
      (await program.account.featureGate.fetch(gate, "confirmed")).disabled,
      FEATURE_NFT
    );

    try {
      await createCollection(Keypair.generate());
      assert.fail("created a collection with NFTs switched off");
    } catch (e) {
      assert.include(String(e), "FeatureDisabled");
    }

    // The exit: burning what already exists still works.
    await program.methods
      .burnCollection()
      .accountsStrict({
        authority: wallet,
        collection: before.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc(confirmed);
    // Core doesn't close a burned collection: it leaves a one-byte tombstone
    // (Key::Uninitialized) so the address can't be reused.
    const burned = await provider.connection.getAccountInfo(before.publicKey, "confirmed");
    assert.isTrue(
      burned === null || (burned.data.length === 1 && burned.data[0] === 0),
      "the collection was burned while NFTs were off"
    );

    // Switching it back on restores entries.
    await setGate(0);
    await createCollection(Keypair.generate());
  });

  it("never touches the kept loop: launch and buy work with every feature off", async () => {
    await setGate(ALL);

    // Its own creator, so this spends none of the shared wallet's launch quota.
    const creator = Keypair.generate();
    const sig = await provider.connection.requestAirdrop(creator.publicKey, 5 * LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig, "confirmed");

    const mintKp = Keypair.generate();
    const mint = mintKp.publicKey;
    const [curvePda] = PublicKey.findProgramAddressSync(
      [Buffer.from("curve"), mint.toBuffer()],
      program.programId
    );
    const treasury = (await program.account.global.fetch(globalPda)).treasury;

    await program.methods
      .launchToken({ newEntrant: {} }, { name: "Gate Loop", symbol: "LOOP", uri: "" })
      .accountsPartial({
        creator: creator.publicKey,
        mint,
        curve: curvePda,
        vault: ata(curvePda, mint),
        metadata: PublicKey.findProgramAddressSync(
          [Buffer.from("metadata"), TOKEN_METADATA_PROGRAM_ID.toBuffer(), mint.toBuffer()],
          TOKEN_METADATA_PROGRAM_ID
        )[0],
        tokenMetadataProgram: TOKEN_METADATA_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(creator.publicKey, program.programId),
      })
      .signers([creator, mintKp])
      .rpc(confirmed);

    await program.methods
      .buy(new anchor.BN(LAMPORTS_PER_SOL / 10), new anchor.BN(0))
      .accountsPartial({
        buyer: wallet,
        treasury,
        curve: curvePda,
        mint,
        vault: ata(curvePda, mint),
        buyerTokenAccount: ata(wallet, mint),
        perk: null,
        traderStats: null,
        genesisPool: genesisPoolPda(mint, program.programId),
        curveFees: curveFeesPda(mint, program.programId),
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mint, program.programId),
      })
      .rpc(confirmed);

    const curve = await program.account.bondingCurve.fetch(curvePda, "confirmed");
    assert.isTrue(curve.realSolReserves.gtn(0), "the buy landed with every feature off");
  });
});

// launch_token takes its tier from the caller, so only the protocol authority
// may pick a seeded one; everyone else gets the flat start. A seeded price for
// anyone else has to come from launch_from_feed, where the oracle sets it.
describe("attention_fi launch tier", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;
  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const confirmed = { commitment: "confirmed" as const };
  const creator = Keypair.generate();

  const launch = (tier: object) => {
    const mintKp = Keypair.generate();
    const mint = mintKp.publicKey;
    const [curvePda] = PublicKey.findProgramAddressSync(
      [Buffer.from("curve"), mint.toBuffer()],
      program.programId
    );
    return {
      curvePda,
      send: () =>
        program.methods
          .launchToken(tier as never, { name: "Tier", symbol: "TIER", uri: "" })
          .accountsPartial({
            creator: creator.publicKey,
            mint,
            curve: curvePda,
            vault: ata(curvePda, mint),
            metadata: PublicKey.findProgramAddressSync(
              [Buffer.from("metadata"), TOKEN_METADATA_PROGRAM_ID.toBuffer(), mint.toBuffer()],
              TOKEN_METADATA_PROGRAM_ID
            )[0],
            tokenMetadataProgram: TOKEN_METADATA_PROGRAM_ID,
            rent: SYSVAR_RENT_PUBKEY,
            launchPolicy: launchPolicyPda(program.programId),
            launchQuota: launchQuotaPda(creator.publicKey, program.programId),
          })
          .signers([creator, mintKp])
          .rpc(confirmed),
    };
  };

  before(async () => {
    const existing = await program.account.global.fetchNullable(globalPda);
    if (!existing) {
      await program.methods
        .initialize()
        .accountsPartial({ authority: wallet, treasury: Keypair.generate().publicKey })
        .rpc(confirmed);
    }
    const sig = await provider.connection.requestAirdrop(creator.publicKey, 5 * LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig, "confirmed");
  });

  it("refuses a creator who picks their own seeded tier", async () => {
    for (const tier of [{ emerging: {} }, { top100: {} }, { top10: {} }]) {
      try {
        await launch(tier).send();
        assert.fail(`launched at ${Object.keys(tier)[0]} without the oracle`);
      } catch (e) {
        assert.include(String(e), "TierRequiresOracle");
      }
    }
  });

  it("gives that creator the flat start", async () => {
    const { curvePda, send } = launch({ newEntrant: {} });
    await send();
    const curve = await program.account.bondingCurve.fetch(curvePda, "confirmed");
    assert.strictEqual(curve.tier, 0, "NewEntrant");
  });
});

// "Attention tokens for startup distribution": a startup's creator fees fill a
// marketing treasury that can only pay verified creators for approved campaigns.
describe("attention_fi marketing treasury", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;
  const confirmed = { commitment: "confirmed" as const };
  const FEATURE_MARKETING = 1 << 5;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const fx = JSON.parse(fs.readFileSync("tests/fixtures/sas.json", "utf8"));
  // The fixture's verified subject signs here as the creator taking campaigns;
  // localnet.sh writes its keypair next to the attestation it was issued.
  const creatorKp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync("target/localnet/subject.json", "utf8")))
  );
  const creator = creatorKp.publicKey;
  const verifyPda = (s: PublicKey) =>
    PublicKey.findProgramAddressSync([Buffer.from("verify"), s.toBuffer()], program.programId)[0];

  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), mint.toBuffer()],
    program.programId
  );
  const [treasuryPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("mktreasury"), mint.toBuffer()],
    program.programId
  );
  const campaignPda = (id: number) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("campaign"), mint.toBuffer(), new anchor.BN(id).toArrayLike(Buffer, "le", 8)],
      program.programId
    )[0];
  const brief = Array.from({ length: 32 }, (_, i) => i);
  const inADay = () => new anchor.BN(Math.floor(Date.now() / 1000) + 86_400);
  const balance = (k: PublicKey) => provider.connection.getBalance(k, "confirmed");

  async function verify(subject: PublicKey, attestation: PublicKey, handle: string) {
    if (await program.account.verification.fetchNullable(verifyPda(subject))) return;
    const asset = Keypair.generate();
    await program.methods
      .verifyHandle(handle, "https://attention.fi/v.json")
      .accountsStrict({
        payer: wallet,
        global: globalPda,
        issuerConfig: null,
        subject,
        attestation,
        verification: verifyPda(subject),
        asset: asset.publicKey,
        mplCoreProgram: MPL_CORE_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([asset])
      .rpc(confirmed);
  }

  const createCampaign = (budget: number) =>
    program.methods
      .createCampaign(new anchor.BN(budget), brief, inADay())
      .accountsPartial({ startup: wallet, mint, treasury: treasuryPda })
      .rpc(confirmed);

  const setGate = (disabled: number) =>
    program.methods
      .setFeatureGate(disabled)
      .accountsPartial({ authority: wallet, global: globalPda })
      .rpc(confirmed);

  before(async () => {
    if (!(await program.account.global.fetchNullable(globalPda))) {
      await program.methods
        .initialize()
        .accountsPartial({ authority: wallet, treasury: Keypair.generate().publicKey })
        .rpc(confirmed);
    }
    // The startup (the wallet) and the creator both hold verified X handles.
    await verify(wallet, new PublicKey(fx.attWallet), fx.handle);
    await verify(creator, new PublicKey(fx.attValid), fx.handle);

    const treasury = (await program.account.global.fetch(globalPda)).treasury;
    await program.methods
      .launchToken({ newEntrant: {} }, { name: "Startup", symbol: "SUP", uri: "" })
      .accountsPartial({
        creator: wallet,
        mint,
        curve: curvePda,
        vault: ata(curvePda, mint),
        metadata: PublicKey.findProgramAddressSync(
          [Buffer.from("metadata"), TOKEN_METADATA_PROGRAM_ID.toBuffer(), mint.toBuffer()],
          TOKEN_METADATA_PROGRAM_ID
        )[0],
        tokenMetadataProgram: TOKEN_METADATA_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc(confirmed);

    // Trading is what fills the budget: 5 SOL of buys accrues creator fees.
    await program.methods
      .buy(new anchor.BN(5 * LAMPORTS_PER_SOL), new anchor.BN(0))
      .accountsPartial({
        buyer: wallet,
        treasury,
        curve: curvePda,
        mint,
        vault: ata(curvePda, mint),
        buyerTokenAccount: ata(wallet, mint),
        perk: null,
        traderStats: null,
        genesisPool: genesisPoolPda(mint, program.programId),
        curveFees: curveFeesPda(mint, program.programId),
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mint, program.programId),
      })
      .rpc(confirmed);
  });

  after(async () => {
    await setGate(0);
  });

  it("routes creator fees into the treasury and stops the founder claiming them", async () => {
    await program.methods
      .openMarketingTreasury()
      .accountsPartial({ creator: wallet, mint, curve: curvePda, verification: verifyPda(wallet) })
      .rpc(confirmed);

    try {
      await program.methods
        .claimCreatorFee()
        .accountsPartial({
          creator: wallet,
          mint,
          curve: curvePda,
          verification: verifyPda(wallet),
        })
        .rpc(confirmed);
      assert.fail("the founder claimed fees a marketing treasury owns");
    } catch (e) {
      assert.include(String(e), "FeesGoToTreasury");
    }

    const owed = (await program.account.bondingCurve.fetch(curvePda, "confirmed")).creatorFees;
    assert.isTrue(owed.gtn(0), "the buy accrued creator fees");
    const before = await balance(treasuryPda);
    // Permissionless: a stranger's crank can only move fees to where they belong.
    const stranger = Keypair.generate();
    const sig = await provider.connection.requestAirdrop(stranger.publicKey, LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig, "confirmed");
    const tx = await program.methods
      .sweepToTreasury()
      .accountsPartial({ mint, curve: curvePda, treasury: treasuryPda })
      .transaction();
    await anchor.web3.sendAndConfirmTransaction(provider.connection, tx, [stranger], confirmed);

    assert.strictEqual((await balance(treasuryPda)) - before, owed.toNumber());
    assert.isTrue(
      (await program.account.bondingCurve.fetch(curvePda, "confirmed")).creatorFees.eqn(0)
    );
    const t = await program.account.marketingTreasury.fetch(treasuryPda, "confirmed");
    assert.strictEqual(t.totalReceived.toString(), owed.toString());
    assert.strictEqual(t.startup.toBase58(), wallet.toBase58());
  });

  it("funds a campaign and pays the verified creator on approval", async () => {
    const t = await program.account.marketingTreasury.fetch(treasuryPda, "confirmed");
    const received = t.totalReceived.toNumber();
    const budget = Math.floor(received / 4);

    try {
      await createCampaign(received * 10);
      assert.fail("committed more than the treasury holds");
    } catch (e) {
      assert.include(String(e), "InsufficientTreasury");
    }

    const before = await balance(treasuryPda);
    await createCampaign(budget);
    assert.strictEqual(before - (await balance(treasuryPda)), budget, "budget left the treasury");

    // The startup can't take its own campaign.
    try {
      await program.methods
        .acceptCampaign()
        .accountsPartial({
          creator: wallet,
          verification: verifyPda(wallet),
          campaign: campaignPda(0),
        })
        .rpc(confirmed);
      assert.fail("the startup accepted its own campaign");
    } catch (e) {
      assert.include(String(e), "InvalidCampaign");
    }

    await program.methods
      .acceptCampaign()
      .accountsPartial({ creator, verification: verifyPda(creator), campaign: campaignPda(0) })
      .signers([creatorKp])
      .rpc(confirmed);

    // Mid-campaign, the startup can't pull the budget back.
    try {
      await program.methods
        .refundCampaign()
        .accountsPartial({ caller: wallet, treasury: treasuryPda, campaign: campaignPda(0) })
        .rpc(confirmed);
      assert.fail("refunded a campaign a creator had accepted");
    } catch (e) {
      assert.include(String(e), "CampaignNotRefundable");
    }

    const creatorBefore = await balance(creator);
    await program.methods
      .approvePayout()
      .accountsPartial({ startup: wallet, treasury: treasuryPda, campaign: campaignPda(0), creator })
      .rpc(confirmed);
    assert.strictEqual((await balance(creator)) - creatorBefore, budget, "creator was paid");

    const c = await program.account.campaign.fetch(campaignPda(0), "confirmed");
    assert.deepEqual(c.state, { paid: {} });
    assert.strictEqual(
      (await program.account.marketingTreasury.fetch(treasuryPda, "confirmed")).totalPaid.toNumber(),
      budget
    );

    try {
      await program.methods
        .approvePayout()
        .accountsPartial({ startup: wallet, treasury: treasuryPda, campaign: campaignPda(0), creator })
        .rpc(confirmed);
      assert.fail("paid the same campaign twice");
    } catch (e) {
      assert.include(String(e), "CampaignNotAccepted");
    }
  });

  it("lets the startup cancel an untaken campaign, back into the treasury", async () => {
    const budget = LAMPORTS_PER_SOL / 1000;
    await createCampaign(budget);
    const before = await balance(treasuryPda);
    await program.methods
      .refundCampaign()
      .accountsPartial({ caller: wallet, treasury: treasuryPda, campaign: campaignPda(1) })
      .rpc(confirmed);
    assert.strictEqual((await balance(treasuryPda)) - before, budget, "returned to the treasury");
    const c = await program.account.campaign.fetch(campaignPda(1), "confirmed");
    assert.deepEqual(c.state, { refunded: {} });
  });

  it("with marketing switched off, refuses new campaigns but still pays out", async () => {
    const budget = LAMPORTS_PER_SOL / 1000;
    await createCampaign(budget);
    await program.methods
      .acceptCampaign()
      .accountsPartial({ creator, verification: verifyPda(creator), campaign: campaignPda(2) })
      .signers([creatorKp])
      .rpc(confirmed);

    await setGate(FEATURE_MARKETING);
    try {
      await createCampaign(budget);
      assert.fail("created a campaign with marketing switched off");
    } catch (e) {
      assert.include(String(e), "FeatureDisabled");
    }

    const creatorBefore = await balance(creator);
    await program.methods
      .approvePayout()
      .accountsPartial({ startup: wallet, treasury: treasuryPda, campaign: campaignPda(2), creator })
      .rpc(confirmed);
    assert.strictEqual((await balance(creator)) - creatorBefore, budget, "earned work still pays");
  });
});

describe("attention_fi Meteora fee scheduler", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  let treasury: PublicKey;

  // 30% at launch, minus 9 points every hour for 3 hours -> 3%. The test runs
  // well inside the first hour, so every trade here pays the 30% cliff.
  const ONE_PCT = 10_000_000; // fee numerator over 1e9
  const schedule = {
    cliffFeeNumerator: new anchor.BN(30 * ONE_PCT),
    numberOfPeriod: 3,
    periodFrequency: new anchor.BN(3600),
    reductionFactor: new anchor.BN(9 * ONE_PCT),
    feeSchedulerMode: 0,
  };

  function curveAccounts(mint: PublicKey) {
    const [curve] = PublicKey.findProgramAddressSync(
      [Buffer.from("curve"), mint.toBuffer()],
      program.programId
    );
    return { curve, vault: ata(curve, mint), curveFees: curveFeesPda(mint, program.programId) };
  }

  async function launch(mintKp: anchor.web3.Keypair) {
    const { curve, vault } = curveAccounts(mintKp.publicKey);
    await program.methods
      .launchToken({ emerging: {} }, META)
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint: mintKp.publicKey,
        curve,
        vault,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        ...metadataAccounts(mintKp.publicKey),
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();
  }

  function setSchedule(mint: PublicKey, authority: PublicKey) {
    const { curve, curveFees } = curveAccounts(mint);
    return program.methods.setFeeSchedule(schedule).accountsStrict({
      authority,
      global: globalPda,
      curve,
      mint,
      curveFees,
      systemProgram: SystemProgram.programId,
    });
  }

  async function buy(mint: PublicKey, lamports: number) {
    const { curve, vault, curveFees } = curveAccounts(mint);
    await program.methods
      .buy(new anchor.BN(lamports), new anchor.BN(0))
      .accountsStrict({
        buyer: wallet,
        global: globalPda,
        treasury,
        curve,
        mint,
        vault,
        buyerTokenAccount: ata(wallet, mint),
        perk: null,
        traderStats: null,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        genesisPool: genesisPoolPda(mint, program.programId),
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mint, program.programId),
        curveFees,
      })
      .rpc();
  }

  before(async () => {
    let global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury: Keypair.generate().publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      global = await program.account.global.fetch(globalPda);
    }
    treasury = global.treasury;
  });

  it("charges the opening fee on a curve with a schedule", async () => {
    const mintKp = Keypair.generate();
    await launch(mintKp);
    await setSchedule(mintKp.publicKey, wallet).rpc();

    const cfg = await program.account.curveFees.fetch(
      curveAccounts(mintKp.publicKey).curveFees
    );
    assert.isTrue(cfg.hasSchedule);
    assert.strictEqual(cfg.schedule.cliffFeeNumerator.toString(), String(30 * ONE_PCT));

    const treasuryBefore = await provider.connection.getBalance(treasury);
    await buy(mintKp.publicKey, LAMPORTS_PER_SOL);

    // 30% of 1 SOL = 0.3 SOL fee; 0.7 SOL moves the curve. Fee split 50/50.
    const curve = await program.account.bondingCurve.fetch(
      curveAccounts(mintKp.publicKey).curve
    );
    assert.strictEqual(curve.realSolReserves.toString(), "700000000");
    assert.strictEqual(curve.creatorFees.toString(), "150000000");
    assert.strictEqual(
      (await provider.connection.getBalance(treasury)) - treasuryBefore,
      150_000_000
    );
  });

  it("refuses a schedule once the curve has traded", async () => {
    const mintKp = Keypair.generate();
    await launch(mintKp);
    await buy(mintKp.publicKey, LAMPORTS_PER_SOL / 10);
    try {
      await setSchedule(mintKp.publicKey, wallet).rpc();
      assert.fail("schedule set after trading started");
    } catch (e: any) {
      assert.include(String(e), "TradingAlreadyStarted");
    }
  });

  it("refuses a schedule from someone who isn't the launcher or the authority", async () => {
    const mintKp = Keypair.generate();
    await launch(mintKp);
    const stranger = Keypair.generate();
    const sig = await provider.connection.requestAirdrop(stranger.publicKey, LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig, "confirmed");
    try {
      await setSchedule(mintKp.publicKey, stranger.publicKey).signers([stranger]).rpc();
      assert.fail("stranger set a fee schedule");
    } catch (e: any) {
      assert.include(String(e), "Unauthorized");
    }
  });

  it("refuses a schedule above the 50% cap", async () => {
    const mintKp = Keypair.generate();
    await launch(mintKp);
    const { curve, curveFees } = curveAccounts(mintKp.publicKey);
    try {
      await program.methods
        .setFeeSchedule({ ...schedule, cliffFeeNumerator: new anchor.BN(51 * ONE_PCT) })
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          curve,
          mint: mintKp.publicKey,
          curveFees,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      assert.fail("51% cliff accepted");
    } catch (e: any) {
      assert.include(String(e), "InvalidFeeSchedule");
    }
  });
});

// Meteora Dynamic Fee Sharing lives at the same address on mainnet and devnet.
// A plain localnet doesn't have it, so this suite runs only when the validator
// was started with it, e.g.:
//   solana-test-validator --url m \
//     --clone-upgradeable-program dfsdo2UqvwfN8DuUVrMRNfQe11VaiNoKcMqLHVvDPzh
describe("attention_fi Meteora Dynamic Fee Sharing", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.attentionFi as Program<AttentionFi>;
  const wallet = provider.wallet.publicKey;

  const DFS = new PublicKey("dfsdo2UqvwfN8DuUVrMRNfQe11VaiNoKcMqLHVvDPzh");
  const DFS_FEE_VAULT_AUTHORITY = new PublicKey(
    "EYqHRdtepv1KKUkPAYMBYpSfiGfNd8sa55ZtswodTfBS"
  );
  const NATIVE_MINT = new PublicKey("So11111111111111111111111111111111111111112");
  const CLAIM_FEE_IX = Buffer.from([169, 32, 79, 137, 136, 232, 70, 137]);

  const [globalPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    program.programId
  );
  const [eventAuthority] = PublicKey.findProgramAddressSync(
    [Buffer.from("__event_authority")],
    DFS
  );
  let treasury: PublicKey;

  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const [curvePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("curve"), mint.toBuffer()],
    program.programId
  );
  const vault = ata(curvePda, mint);
  const curveFees = curveFeesPda(mint, program.programId);
  const curveFeesWsol = ata(curveFees, NATIVE_MINT);
  const [feeVault] = PublicKey.findProgramAddressSync(
    [Buffer.from("fee_vault"), curveFees.toBuffer(), NATIVE_MINT.toBuffer()],
    DFS
  );
  const [tokenVault] = PublicKey.findProgramAddressSync(
    [Buffer.from("token_vault"), feeVault.toBuffer()],
    DFS
  );

  async function wsolBalance(account: PublicKey): Promise<bigint> {
    const bal = await provider.connection.getTokenAccountBalance(account);
    return BigInt(bal.value.amount);
  }

  before(async function () {
    const dfs = await provider.connection.getAccountInfo(DFS);
    if (!dfs?.executable) {
      this.skip();
    }
    let global = await program.account.global.fetchNullable(globalPda);
    if (!global) {
      await program.methods
        .initialize()
        .accountsStrict({
          authority: wallet,
          global: globalPda,
          feeConfig: feeConfigPda(program.programId),
          treasury: Keypair.generate().publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      global = await program.account.global.fetch(globalPda);
    }
    treasury = global.treasury;

    await program.methods
      .launchToken({ emerging: {} }, META)
      .accountsStrict({
        creator: wallet,
        global: globalPda,
        mint,
        curve: curvePda,
        vault,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
        ...metadataAccounts(mintKp.publicKey),
        launchPolicy: launchPolicyPda(program.programId),
        launchQuota: launchQuotaPda(wallet, program.programId),
      })
      .signers([mintKp])
      .rpc();
  });

  it("creates a Meteora fee vault split between the X account and the launcher", async () => {
    await program.methods
      .enableFeeSharing("@Vitalik")
      .accountsStrict({
        authority: wallet,
        global: globalPda,
        curve: curvePda,
        mint,
        curveFees,
        curveFeesWsol,
        nativeMint: NATIVE_MINT,
        dfsFeeVault: feeVault,
        dfsTokenVault: tokenVault,
        dfsFeeVaultAuthority: DFS_FEE_VAULT_AUTHORITY,
        dfsEventAuthority: eventAuthority,
        dfsProgram: DFS,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .rpc();

    const cfg = await program.account.curveFees.fetch(curveFees);
    assert.isTrue(cfg.feeSharingEnabled);
    assert.strictEqual(cfg.subjectHandle, "vitalik");
    assert.strictEqual(cfg.feeVault.toBase58(), feeVault.toBase58());
    assert.isNotNull(await provider.connection.getAccountInfo(feeVault));
  });

  it("sends the creator's cut to the curve fees account; treasury is paid as before", async () => {
    const treasuryBefore = await provider.connection.getBalance(treasury);
    await program.methods
      .buy(new anchor.BN(2 * LAMPORTS_PER_SOL), new anchor.BN(0))
      .accountsStrict({
        buyer: wallet,
        global: globalPda,
        treasury,
        curve: curvePda,
        mint,
        vault,
        buyerTokenAccount: ata(wallet, mint),
        perk: null,
        traderStats: null,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        genesisPool: genesisPoolPda(mint, program.programId),
        guardians: guardiansPda(program.programId),
        disavowal: disavowalPda(mint, program.programId),
        curveFees,
      })
      .rpc();

    // 1% of 2 SOL = 0.02 SOL. The protocol's half goes to treasury as before;
    // the creator's half waits on the curve fees account for the fee vault.
    const cfg = await program.account.curveFees.fetch(curveFees);
    assert.strictEqual(cfg.pendingFees.toString(), "10000000");
    const curve = await program.account.bondingCurve.fetch(curvePda);
    assert.strictEqual(curve.creatorFees.toString(), "0");
    assert.strictEqual(
      (await provider.connection.getBalance(treasury)) - treasuryBefore,
      10_000_000
    );
  });

  it("sweeps accrued fees into the Meteora fee vault as wSOL", async () => {
    await program.methods
      .sweepFees()
      .accountsStrict({
        cranker: wallet,
        mint,
        curveFees,
        curveFeesWsol,
        nativeMint: NATIVE_MINT,
        dfsFeeVault: feeVault,
        dfsTokenVault: tokenVault,
        dfsEventAuthority: eventAuthority,
        dfsProgram: DFS,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    const cfg = await program.account.curveFees.fetch(curveFees);
    assert.strictEqual(cfg.pendingFees.toString(), "0");
    assert.strictEqual(cfg.totalSwept.toString(), "10000000");
    assert.strictEqual(await wsolBalance(tokenVault), 10_000_000n);
  });

  it("lets the launcher claim their 20% of the creator cut straight from Meteora", async () => {
    const walletWsol = ata(wallet, NATIVE_MINT);
    const createAta = new anchor.web3.TransactionInstruction({
      programId: ASSOCIATED_TOKEN_PROGRAM_ID,
      keys: [
        { pubkey: wallet, isSigner: true, isWritable: true },
        { pubkey: walletWsol, isSigner: false, isWritable: true },
        { pubkey: wallet, isSigner: false, isWritable: false },
        { pubkey: NATIVE_MINT, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: Buffer.from([1]), // CreateIdempotent
    });
    const claim = new anchor.web3.TransactionInstruction({
      programId: DFS,
      keys: [
        { pubkey: feeVault, isSigner: false, isWritable: true },
        { pubkey: DFS_FEE_VAULT_AUTHORITY, isSigner: false, isWritable: false },
        { pubkey: tokenVault, isSigner: false, isWritable: true },
        { pubkey: NATIVE_MINT, isSigner: false, isWritable: false },
        { pubkey: walletWsol, isSigner: false, isWritable: true },
        { pubkey: wallet, isSigner: true, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: eventAuthority, isSigner: false, isWritable: false },
        { pubkey: DFS, isSigner: false, isWritable: false },
      ],
      data: Buffer.concat([CLAIM_FEE_IX, Buffer.from([1])]), // launcher index
    });
    const before = (await provider.connection.getAccountInfo(walletWsol))
      ? await wsolBalance(walletWsol)
      : 0n;
    await provider.sendAndConfirm(new anchor.web3.Transaction().add(createAta, claim));
    const gained = (await wsolBalance(walletWsol)) - before;
    // 2_000 / 10_000 of 0.01 SOL, give or take DFS's fixed-point rounding.
    assert.isTrue(gained <= 2_000_000n && gained >= 1_999_990n, `launcher got ${gained}`);
  });

  it("pays the X account's 80% of the creator cut to the wallet that verified the handle", async function () {
    const [verifyPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("verify"), wallet.toBuffer()],
      program.programId
    );
    const verification = await program.account.verification.fetchNullable(verifyPda);
    if (!verification || verification.handle.toLowerCase() !== "vitalik") {
      this.skip(); // the SAS-gated suites above verify this wallet as @vitalik
    }
    const walletWsol = ata(wallet, NATIVE_MINT);
    const before = await wsolBalance(walletWsol);
    await program.methods
      .claimSubjectFee()
      .accountsStrict({
        subject: wallet,
        verification: verifyPda,
        mint,
        curveFees,
        curveFeesWsol,
        subjectWsol: walletWsol,
        nativeMint: NATIVE_MINT,
        dfsFeeVault: feeVault,
        dfsTokenVault: tokenVault,
        dfsFeeVaultAuthority: DFS_FEE_VAULT_AUTHORITY,
        dfsEventAuthority: eventAuthority,
        dfsProgram: DFS,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .rpc();
    const gained = (await wsolBalance(walletWsol)) - before;
    assert.isTrue(gained <= 8_000_000n && gained >= 7_999_990n, `subject got ${gained}`);
    const cfg = await program.account.curveFees.fetch(curveFees);
    assert.strictEqual(cfg.subjectClaimed.toString(), gained.toString());
  });
});
