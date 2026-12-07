/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/q_perps.json`.
 */
export type QPerps = {
  "address": "4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK",
  "metadata": {
    "name": "qPerps",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Q-Perps: post-quantum SOL-PERP exchange (WOTS-gated withdrawals, keyless PDAs, no admin)"
  },
  "instructions": [
    {
      "name": "accrue",
      "docs": [
        "Permissionless crank: brings the borrow indexes up to date."
      ],
      "discriminator": [
        23,
        76,
        128,
        149,
        229,
        247,
        72,
        228
      ],
      "accounts": [
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "assetMarket",
          "writable": true
        },
        {
          "name": "poolVault",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "burnTicker",
      "docs": [
        "Permissionless: burns all $TICKER held by the program's burn vault.",
        "",
        "TODO(buyback route): USDC fees accumulate in `buyback_vault`. The swap USDC -> $TICKER into `burn_vault`",
        "is added after the token launches (StonkFun pool / Jupiter route is unknown today). It must be a",
        "permissionless instruction with an on-chain price bound (e.g. Pyth-free TWAP or max slippage vs. the pool",
        "price), never an admin key."
      ],
      "discriminator": [
        150,
        218,
        90,
        171,
        68,
        26,
        182,
        194
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tickerMint",
          "writable": true
        },
        {
          "name": "burnVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  114,
                  110,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tickerTokenProgram"
        }
      ],
      "args": []
    },
    {
      "name": "closePosition",
      "docs": [
        "Closes a position at the Pyth price. Always allowed (no DEX check, works while frozen); the price must be",
        "published at or after the open."
      ],
      "discriminator": [
        123,
        134,
        81,
        0,
        49,
        68,
        98,
        98
      ],
      "accounts": [
        {
          "name": "tradingKey",
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "account",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "account.firstPkHash",
                "account": "traderAccount"
              }
            ]
          },
          "relations": [
            "position"
          ]
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "account"
              },
              {
                "kind": "account",
                "path": "position.seq",
                "account": "position"
              }
            ]
          }
        },
        {
          "name": "payer",
          "writable": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "assetMarket",
          "writable": true
        },
        {
          "name": "oracle"
        },
        {
          "name": "collateralVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "poolVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "buybackVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  121,
                  98,
                  97,
                  99,
                  107,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tickerAccount",
          "optional": true
        },
        {
          "name": "tickerMint",
          "optional": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "closeSigBuffer",
      "docs": [
        "Returns the rent of an unused buffer to its authority."
      ],
      "discriminator": [
        38,
        186,
        20,
        99,
        172,
        172,
        25,
        194
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "sigBuffer"
          ]
        },
        {
          "name": "sigBuffer",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "commitPoolWithdraw",
      "discriminator": [
        247,
        112,
        168,
        160,
        209,
        254,
        14,
        181
      ],
      "accounts": [
        {
          "name": "poolOwner",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  111,
                  119,
                  110,
                  101,
                  114
                ]
              }
            ]
          }
        },
        {
          "name": "sigBuffer",
          "writable": true
        },
        {
          "name": "authority",
          "writable": true,
          "relations": [
            "sigBuffer"
          ]
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        },
        {
          "name": "recipient",
          "type": "pubkey"
        },
        {
          "name": "expiry",
          "type": "i64"
        },
        {
          "name": "nextPkHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "commitWithdraw",
      "docs": [
        "Step 1: verifies the WOTS signature over the withdraw intent, burns the key (rotates to `next_pk_hash`,",
        "nonce + 1) and records the pending withdrawal. Anyone may submit it (relayer friendly): the signature is",
        "the authorization."
      ],
      "discriminator": [
        163,
        85,
        71,
        153,
        136,
        193,
        175,
        191
      ],
      "accounts": [
        {
          "name": "account",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "account.firstPkHash",
                "account": "traderAccount"
              }
            ]
          }
        },
        {
          "name": "sigBuffer",
          "writable": true
        },
        {
          "name": "authority",
          "writable": true,
          "relations": [
            "sigBuffer"
          ]
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        },
        {
          "name": "recipient",
          "type": "pubkey"
        },
        {
          "name": "expiry",
          "type": "i64"
        },
        {
          "name": "nextPkHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "createAccount",
      "docs": [
        "Creates a keyless trader account bound to the first WOTS public key hash."
      ],
      "discriminator": [
        99,
        20,
        130,
        119,
        196,
        235,
        131,
        149
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "account",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116
                ]
              },
              {
                "kind": "arg",
                "path": "firstPkHash"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "firstPkHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "deposit",
      "docs": [
        "Deposit USDC from any wallet into a trader account."
      ],
      "discriminator": [
        242,
        35,
        198,
        137,
        82,
        225,
        242,
        182
      ],
      "accounts": [
        {
          "name": "depositor",
          "signer": true
        },
        {
          "name": "from",
          "writable": true
        },
        {
          "name": "account",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "account.firstPkHash",
                "account": "traderAccount"
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "collateralVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "depositPool",
      "docs": [
        "Adds liquidity to the pool from any wallet. Only the team pool owner can take liquidity out (WOTS)."
      ],
      "discriminator": [
        187,
        244,
        122,
        76,
        155,
        46,
        239,
        194
      ],
      "accounts": [
        {
          "name": "depositor",
          "signer": true
        },
        {
          "name": "from",
          "writable": true
        },
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "assetSol",
          "writable": true
        },
        {
          "name": "assetBtc",
          "writable": true
        },
        {
          "name": "assetEth",
          "writable": true
        },
        {
          "name": "poolVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "executePoolWithdraw",
      "docs": [
        "Pays the committed pool withdrawal. The pool must still cover the 50%-per-side OI cap afterwards."
      ],
      "discriminator": [
        96,
        176,
        250,
        114,
        170,
        225,
        69,
        182
      ],
      "accounts": [
        {
          "name": "poolOwner",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  111,
                  119,
                  110,
                  101,
                  114
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "assetSol",
          "writable": true
        },
        {
          "name": "assetBtc",
          "writable": true
        },
        {
          "name": "assetEth",
          "writable": true
        },
        {
          "name": "poolVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "recipient",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "executeWithdraw",
      "docs": [
        "Step 2: transfers exactly the committed amount to the committed recipient. Permissionless."
      ],
      "discriminator": [
        255,
        93,
        15,
        141,
        187,
        94,
        246,
        162
      ],
      "accounts": [
        {
          "name": "account",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "account.firstPkHash",
                "account": "traderAccount"
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "collateralVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "recipient",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "initAsset",
      "docs": [
        "Creates the market for one asset (0 SOL, 1 BTC, 2 ETH). Deployer only, so a market goes live only when the team",
        "opens it (launch: SOL); feed id and oracle account come from the `ASSETS` table in code."
      ],
      "discriminator": [
        133,
        1,
        51,
        41,
        37,
        45,
        8,
        38
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "assetMarket",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "asset",
          "type": "u8"
        }
      ]
    },
    {
      "name": "initSigBuffer",
      "docs": [
        "Creates an empty signature buffer for `wots_owner` (a TraderAccount or the PoolOwner)."
      ],
      "discriminator": [
        240,
        179,
        125,
        58,
        2,
        113,
        19,
        131
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "wotsOwner"
        },
        {
          "name": "sigBuffer",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  105,
                  103,
                  98,
                  117,
                  102
                ]
              },
              {
                "kind": "account",
                "path": "wotsOwner"
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initialize",
      "docs": [
        "One-time setup by the program upgrade authority (nobody can front-run the deploy). Creates the market,",
        "the three USDC vaults and the WOTS-gated pool owner.",
        "`max_account_size_usd` and `max_profit_bps` are the launch limits (open positions of one account sum to at most",
        "this size, a position wins at",
        "most this share of its size), `live_assets` how many assets trade (1 = SOL), `max_price_age` the oldest Pyth price",
        "accepted (seconds); fixed for the life of the market."
      ],
      "discriminator": [
        175,
        175,
        109,
        31,
        13,
        152,
        155,
        237
      ],
      "accounts": [
        {
          "name": "deployer",
          "writable": true,
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "poolOwner",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  111,
                  119,
                  110,
                  101,
                  114
                ]
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "oracle"
        },
        {
          "name": "collateralVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "poolVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "buybackVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  121,
                  98,
                  97,
                  99,
                  107,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "program",
          "address": "4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK"
        },
        {
          "name": "programData"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "poolOwnerPkHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "maxAccountSizeUsd",
          "type": "u64"
        },
        {
          "name": "maxProfitBps",
          "type": "u64"
        },
        {
          "name": "liveAssets",
          "type": "u8"
        },
        {
          "name": "maxPriceAge",
          "type": "i64"
        }
      ]
    },
    {
      "name": "liquidate",
      "docs": [
        "Permissionless: liquidates a position whose equity (collateral + PnL - borrow fee) is below 10% of size.",
        "The whole collateral goes to the pool; the position rent goes back to whoever paid it."
      ],
      "discriminator": [
        223,
        179,
        226,
        125,
        48,
        46,
        39,
        74
      ],
      "accounts": [
        {
          "name": "liquidator",
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "account",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "account.firstPkHash",
                "account": "traderAccount"
              }
            ]
          },
          "relations": [
            "position"
          ]
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "account"
              },
              {
                "kind": "account",
                "path": "position.seq",
                "account": "position"
              }
            ]
          }
        },
        {
          "name": "payer",
          "writable": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "assetMarket",
          "writable": true
        },
        {
          "name": "oracle"
        },
        {
          "name": "collateralVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "poolVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "openPosition",
      "docs": [
        "Opens an isolated-margin position. `side`: 0 long, 1 short. `size_usd` and `collateral` in USDC units."
      ],
      "discriminator": [
        135,
        128,
        47,
        77,
        15,
        152,
        240,
        49
      ],
      "accounts": [
        {
          "name": "tradingKey",
          "docs": [
            "The bound trading key. Pays the position rent (refunded on close)."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "account",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "account.firstPkHash",
                "account": "traderAccount"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "account"
              },
              {
                "kind": "account",
                "path": "account.positionSeq",
                "account": "traderAccount"
              }
            ]
          }
        },
        {
          "name": "assetMarket",
          "writable": true
        },
        {
          "name": "oracle"
        },
        {
          "name": "dexPool"
        },
        {
          "name": "collateralVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "poolVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "buybackVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  121,
                  98,
                  97,
                  99,
                  107,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tickerAccount",
          "docs": [
            "Optional: trading key's $TICKER account, for the holder fee exemption."
          ],
          "optional": true
        },
        {
          "name": "tickerMint",
          "optional": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "asset",
          "type": "u8"
        },
        {
          "name": "side",
          "type": "u8"
        },
        {
          "name": "sizeUsd",
          "type": "u64"
        },
        {
          "name": "collateral",
          "type": "u64"
        }
      ]
    },
    {
      "name": "setCloseOnly",
      "docs": [
        "Team switch for close-only mode, signed by the pool owner WOTS key (one key per switch, like a withdrawal).",
        "On: no new positions, so open interest only shrinks and the whole pool becomes withdrawable once positions close."
      ],
      "discriminator": [
        87,
        221,
        97,
        12,
        60,
        223,
        31,
        223
      ],
      "accounts": [
        {
          "name": "poolOwner",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108,
                  95,
                  111,
                  119,
                  110,
                  101,
                  114
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "sigBuffer",
          "writable": true
        },
        {
          "name": "authority",
          "writable": true,
          "relations": [
            "sigBuffer"
          ]
        }
      ],
      "args": [
        {
          "name": "enabled",
          "type": "bool"
        },
        {
          "name": "expiry",
          "type": "i64"
        },
        {
          "name": "nextPkHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "setToken",
      "docs": [
        "Sets the $TICKER mint once. After this it can never change. Creates the program-owned burn vault."
      ],
      "discriminator": [
        22,
        161,
        71,
        245,
        113,
        41,
        215,
        234
      ],
      "accounts": [
        {
          "name": "deployer",
          "writable": true,
          "signer": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tickerMint"
        },
        {
          "name": "burnVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  114,
                  110,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tickerTokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "setTradingKey",
      "docs": [
        "Binds, replaces or disables (`Pubkey::default()`) the trading key and its limits. WOTS-signed, single step.",
        "Also unfreezes trading and resets today's loss counter."
      ],
      "discriminator": [
        194,
        141,
        145,
        47,
        116,
        188,
        187,
        179
      ],
      "accounts": [
        {
          "name": "account",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "account.firstPkHash",
                "account": "traderAccount"
              }
            ]
          }
        },
        {
          "name": "sigBuffer",
          "writable": true
        },
        {
          "name": "authority",
          "writable": true,
          "relations": [
            "sigBuffer"
          ]
        }
      ],
      "args": [
        {
          "name": "tradingKey",
          "type": "pubkey"
        },
        {
          "name": "maxPositionSize",
          "type": "u64"
        },
        {
          "name": "dailyLossLimit",
          "type": "u64"
        },
        {
          "name": "expiry",
          "type": "i64"
        },
        {
          "name": "nextPkHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "writeSigBuffer",
      "docs": [
        "Writes one chunk of the 2144-byte signature at `offset`."
      ],
      "discriminator": [
        35,
        19,
        153,
        105,
        198,
        13,
        237,
        179
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "sigBuffer"
          ]
        },
        {
          "name": "sigBuffer",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "offset",
          "type": "u16"
        },
        {
          "name": "data",
          "type": "bytes"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "assetMarket",
      "discriminator": [
        88,
        51,
        64,
        116,
        186,
        116,
        219,
        228
      ]
    },
    {
      "name": "market",
      "discriminator": [
        219,
        190,
        213,
        55,
        0,
        227,
        198,
        154
      ]
    },
    {
      "name": "poolOwner",
      "discriminator": [
        172,
        191,
        153,
        17,
        213,
        188,
        184,
        185
      ]
    },
    {
      "name": "position",
      "discriminator": [
        170,
        188,
        143,
        228,
        122,
        64,
        247,
        208
      ]
    },
    {
      "name": "sigBuffer",
      "discriminator": [
        116,
        109,
        119,
        252,
        248,
        185,
        163,
        247
      ]
    },
    {
      "name": "traderAccount",
      "discriminator": [
        111,
        222,
        42,
        107,
        177,
        76,
        38,
        149
      ]
    }
  ],
  "events": [
    {
      "name": "accountCreated",
      "discriminator": [
        70,
        39,
        6,
        173,
        118,
        198,
        190,
        91
      ]
    },
    {
      "name": "closeOnlySet",
      "discriminator": [
        73,
        109,
        220,
        7,
        39,
        123,
        200,
        68
      ]
    },
    {
      "name": "deposited",
      "discriminator": [
        111,
        141,
        26,
        45,
        161,
        35,
        100,
        57
      ]
    },
    {
      "name": "keyBurned",
      "discriminator": [
        223,
        227,
        21,
        253,
        184,
        196,
        148,
        205
      ]
    },
    {
      "name": "positionClosed",
      "discriminator": [
        157,
        163,
        227,
        228,
        13,
        97,
        138,
        121
      ]
    },
    {
      "name": "positionLiquidated",
      "discriminator": [
        40,
        107,
        90,
        214,
        96,
        30,
        61,
        128
      ]
    },
    {
      "name": "positionOpened",
      "discriminator": [
        237,
        175,
        243,
        230,
        147,
        117,
        101,
        121
      ]
    },
    {
      "name": "tickerBurned",
      "discriminator": [
        180,
        37,
        54,
        152,
        178,
        169,
        156,
        105
      ]
    },
    {
      "name": "tradingKeySet",
      "discriminator": [
        209,
        58,
        44,
        99,
        38,
        83,
        123,
        79
      ]
    },
    {
      "name": "withdrawCommitted",
      "discriminator": [
        92,
        205,
        163,
        220,
        213,
        206,
        167,
        54
      ]
    },
    {
      "name": "withdrawExecuted",
      "discriminator": [
        132,
        197,
        103,
        54,
        18,
        141,
        117,
        0
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorized",
      "msg": "Only the deployer can call this"
    },
    {
      "code": 6001,
      "name": "tickerAlreadySet",
      "msg": "Ticker mint is already set and frozen forever"
    },
    {
      "code": 6002,
      "name": "zeroAmount",
      "msg": "Amount must be greater than zero"
    },
    {
      "code": 6003,
      "name": "mathOverflow",
      "msg": "Math overflow"
    },
    {
      "code": 6004,
      "name": "bufferOutOfBounds",
      "msg": "WOTS signature buffer: write out of bounds"
    },
    {
      "code": 6005,
      "name": "bufferMismatch",
      "msg": "WOTS signature buffer belongs to another account"
    },
    {
      "code": 6006,
      "name": "invalidSignature",
      "msg": "WOTS signature does not match the account key"
    },
    {
      "code": 6007,
      "name": "intentExpired",
      "msg": "Intent expired"
    },
    {
      "code": 6008,
      "name": "expiryTooFar",
      "msg": "Intent expiry is too far in the future"
    },
    {
      "code": 6009,
      "name": "noPendingWithdrawal",
      "msg": "No pending withdrawal"
    },
    {
      "code": 6010,
      "name": "recipientMismatch",
      "msg": "Recipient does not match the signed intent"
    },
    {
      "code": 6011,
      "name": "insufficientCollateral",
      "msg": "Insufficient free collateral"
    },
    {
      "code": 6012,
      "name": "notTradingKey",
      "msg": "Signer is not the bound trading key"
    },
    {
      "code": 6013,
      "name": "tradingFrozen",
      "msg": "Trading is frozen: daily loss limit hit, re-enable with a WOTS signature"
    },
    {
      "code": 6014,
      "name": "positionTooSmall",
      "msg": "Position too small"
    },
    {
      "code": 6015,
      "name": "leverageTooHigh",
      "msg": "Leverage above 5x: collateral must be at least 20% of size"
    },
    {
      "code": 6016,
      "name": "positionTooLarge",
      "msg": "Open positions of this account would exceed the market limit"
    },
    {
      "code": 6017,
      "name": "openInterestCap",
      "msg": "Open interest cap for this side reached (50% of the pool)"
    },
    {
      "code": 6018,
      "name": "userPositionLimit",
      "msg": "Position larger than the trading key limit"
    },
    {
      "code": 6019,
      "name": "invalidSide",
      "msg": "Invalid side"
    },
    {
      "code": 6020,
      "name": "invalidAsset",
      "msg": "Unknown market"
    },
    {
      "code": 6021,
      "name": "invalidOracle",
      "msg": "Oracle account is not this market's Pyth price account"
    },
    {
      "code": 6022,
      "name": "oracleNotVerified",
      "msg": "Oracle price update is not fully verified"
    },
    {
      "code": 6023,
      "name": "oracleFeedMismatch",
      "msg": "Oracle feed id mismatch"
    },
    {
      "code": 6024,
      "name": "stalePrice",
      "msg": "Oracle price is stale"
    },
    {
      "code": 6025,
      "name": "priceUncertain",
      "msg": "Oracle confidence interval too wide"
    },
    {
      "code": 6026,
      "name": "invalidPrice",
      "msg": "Oracle price is not positive"
    },
    {
      "code": 6027,
      "name": "invalidDexPool",
      "msg": "Invalid DEX pool account"
    },
    {
      "code": 6028,
      "name": "dexPriceDeviation",
      "msg": "Pyth and DEX prices differ by more than 1%: new positions are paused until they converge"
    },
    {
      "code": 6029,
      "name": "notLiquidatable",
      "msg": "Position is not liquidatable"
    },
    {
      "code": 6030,
      "name": "invalidFeeExemption",
      "msg": "Fee exemption accounts are invalid"
    },
    {
      "code": 6031,
      "name": "poolReserved",
      "msg": "Pool withdrawal would leave the pool unable to cover open interest"
    },
    {
      "code": 6032,
      "name": "tickerNotSet",
      "msg": "Ticker mint is not set"
    },
    {
      "code": 6033,
      "name": "closeOnly",
      "msg": "Market is close-only: new positions are paused, closing works"
    },
    {
      "code": 6034,
      "name": "priceBeforeOpen",
      "msg": "Closing needs a Pyth price published after the position opened: refresh the oracle and retry"
    },
    {
      "code": 6035,
      "name": "invalidLimits",
      "msg": "Launch limits must be positive"
    }
  ],
  "types": [
    {
      "name": "accountCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "account",
            "type": "pubkey"
          },
          {
            "name": "firstPkHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "assetMarket",
      "docs": [
        "One perp market (SOL, BTC or ETH) on the shared pool. PDA `[\"asset\", [id]]`, created once per id by the deployer",
        "with the feed and oracle account fixed in code (`ASSETS`), so creating it grants no power over prices."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "id",
            "type": "u8"
          },
          {
            "name": "feedId",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "oracle",
            "docs": [
              "Pyth push-oracle PriceUpdateV2 account (shard 0) for this feed."
            ],
            "type": "pubkey"
          },
          {
            "name": "longOi",
            "docs": [
              "Open interest of this asset per side, USD (6 decimals). Drives this asset's borrow rate."
            ],
            "type": "u64"
          },
          {
            "name": "shortOi",
            "type": "u64"
          },
          {
            "name": "cumBorrowLong",
            "docs": [
              "Cumulative borrow-fee index per side (RATE_PRECISION = 100% of size)."
            ],
            "type": "u128"
          },
          {
            "name": "cumBorrowShort",
            "type": "u128"
          },
          {
            "name": "lastBorrowUpdate",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "closeOnlySet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "enabled",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "deposited",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "account",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "keyBurned",
      "docs": [
        "An expired intent was committed: its one-time key is retired (rotated), nothing else happened."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "market",
      "docs": [
        "Global market: the shared USDC pool, vaults and fees for every asset. Singleton PDA `[\"market\"]`. It is also the",
        "token authority of every vault. Per-asset state (oracle, OI, borrow index) lives in `AssetMarket`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "deployer",
            "docs": [
              "Key that ran `initialize` (the upgrade authority at deploy time). Its only power: `set_token`, once."
            ],
            "type": "pubkey"
          },
          {
            "name": "usdcMint",
            "type": "pubkey"
          },
          {
            "name": "oracle",
            "docs": [
              "Pyth PriceUpdateV2 account for SOL/USD (the sponsored push-feed account)."
            ],
            "type": "pubkey"
          },
          {
            "name": "tickerMint",
            "docs": [
              "$TICKER mint. Default until `set_token`; then frozen forever."
            ],
            "type": "pubkey"
          },
          {
            "name": "tickerSet",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBumps",
            "docs": [
              "Bumps of the collateral, pool and buyback vaults."
            ],
            "type": {
              "array": [
                "u8",
                3
              ]
            }
          },
          {
            "name": "longOi",
            "docs": [
              "Total open interest per side across all assets, USD (6 decimals). The 50%-of-pool cap applies to this sum."
            ],
            "type": "u64"
          },
          {
            "name": "shortOi",
            "type": "u64"
          },
          {
            "name": "legacyCumBorrowLong",
            "docs": [
              "v1 (SOL-only) borrow indexes. Unused since multi-asset: each `AssetMarket` keeps its own. Kept so the",
              "account layout of the live market does not change."
            ],
            "type": "u128"
          },
          {
            "name": "legacyCumBorrowShort",
            "type": "u128"
          },
          {
            "name": "closeOnly",
            "docs": [
              "Close-only switch, in the slot of the v1 `last_borrow_update` (same layout). `CLOSE_ONLY_ON` (1): new positions",
              "are refused, closing, liquidations and withdrawals keep working. Any other value: open. Set only by the team",
              "WOTS key (`set_close_only`)."
            ],
            "type": "i64"
          },
          {
            "name": "collateralLiability",
            "docs": [
              "USDC owed to traders (free collateral + collateral locked in positions). Equals the collateral vault balance."
            ],
            "type": "u64"
          },
          {
            "name": "totalFeesBuyback",
            "type": "u64"
          },
          {
            "name": "totalFeesPool",
            "type": "u64"
          },
          {
            "name": "totalBurned",
            "type": "u64"
          },
          {
            "name": "maxAccountSizeUsd",
            "docs": [
              "Most one account can hold open across all its positions (both sides), USD (6 decimals). Set once at",
              "`initialize`, nothing can change it."
            ],
            "type": "u64"
          },
          {
            "name": "maxProfitBps",
            "docs": [
              "Most a position can win, in bps of its size (10_000 = profit at most 100% of size). Set once at `initialize`."
            ],
            "type": "u64"
          },
          {
            "name": "liveAssets",
            "docs": [
              "Assets open for trading: ids below this (1 = SOL only). The other asset accounts exist for pool accounting."
            ],
            "type": "u8"
          },
          {
            "name": "maxPriceAge",
            "docs": [
              "Oldest Pyth price accepted, seconds. Set once at `initialize`."
            ],
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "pendingWithdraw",
      "docs": [
        "Committed but not yet executed withdrawal."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "active",
            "type": "bool"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "recipient",
            "docs": [
              "USDC token account that receives the funds."
            ],
            "type": "pubkey"
          },
          {
            "name": "expiry",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "poolOwner",
      "docs": [
        "The team's pool liquidity owner. Singleton PDA `[\"pool_owner\"]`, gated by WOTS only."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "key",
            "type": {
              "defined": {
                "name": "wotsKey"
              }
            }
          },
          {
            "name": "pending",
            "type": {
              "defined": {
                "name": "pendingWithdraw"
              }
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "position",
      "docs": [
        "Isolated-margin position. PDA `[\"position\", account, seq]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "account",
            "type": "pubkey"
          },
          {
            "name": "seq",
            "type": "u64"
          },
          {
            "name": "side",
            "type": "u8"
          },
          {
            "name": "sizeUsd",
            "docs": [
              "Notional, USD (6 decimals)."
            ],
            "type": "u64"
          },
          {
            "name": "collateral",
            "docs": [
              "Locked collateral, USDC."
            ],
            "type": "u64"
          },
          {
            "name": "entryPrice",
            "docs": [
              "Entry price, USD per unit of the asset (6 decimals)."
            ],
            "type": "u64"
          },
          {
            "name": "entryBorrowIndex",
            "type": "u128"
          },
          {
            "name": "openedAt",
            "type": "i64"
          },
          {
            "name": "payer",
            "docs": [
              "Who paid the rent; gets it back on close or liquidation."
            ],
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "asset",
            "docs": [
              "`AssetMarket` id: 0 SOL, 1 BTC, 2 ETH."
            ],
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "positionClosed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "account",
            "type": "pubkey"
          },
          {
            "name": "position",
            "type": "pubkey"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "pnl",
            "type": "i64"
          },
          {
            "name": "borrowFee",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          },
          {
            "name": "toUser",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "positionLiquidated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "account",
            "type": "pubkey"
          },
          {
            "name": "position",
            "type": "pubkey"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "collateralToPool",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "positionOpened",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "account",
            "type": "pubkey"
          },
          {
            "name": "position",
            "type": "pubkey"
          },
          {
            "name": "side",
            "type": "u8"
          },
          {
            "name": "sizeUsd",
            "type": "u64"
          },
          {
            "name": "collateral",
            "type": "u64"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "sigBuffer",
      "docs": [
        "Holds a WOTS signature while it is uploaded in chunks (it does not fit in one transaction).",
        "PDA `[\"sigbuf\", wots_owner, authority]`. Consumed (closed) by the commit that verifies it."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "wotsOwner",
            "docs": [
              "The TraderAccount or PoolOwner the signature is for."
            ],
            "type": "pubkey"
          },
          {
            "name": "authority",
            "docs": [
              "Who created the buffer: the only key that can write chunks, gets the rent back."
            ],
            "type": "pubkey"
          },
          {
            "name": "sig",
            "type": {
              "array": [
                "u8",
                2144
              ]
            }
          }
        ]
      }
    },
    {
      "name": "tickerBurned",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "traderAccount",
      "docs": [
        "Keyless trader account. PDA `[\"account\", first_pk_hash]`, so a seed file alone finds it again."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "firstPkHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "key",
            "type": {
              "defined": {
                "name": "wotsKey"
              }
            }
          },
          {
            "name": "collateral",
            "docs": [
              "Free collateral (USDC, 6 decimals). Collateral locked in positions is stored on each position."
            ],
            "type": "u64"
          },
          {
            "name": "pending",
            "type": {
              "defined": {
                "name": "pendingWithdraw"
              }
            }
          },
          {
            "name": "tradingKey",
            "docs": [
              "Trading key (an ordinary wallet). Can open/close positions, can never withdraw. Default = none."
            ],
            "type": "pubkey"
          },
          {
            "name": "maxPositionSize",
            "docs": [
              "User limits for the trading key. 0 = no user limit (protocol limits still apply)."
            ],
            "type": "u64"
          },
          {
            "name": "dailyLossLimit",
            "type": "u64"
          },
          {
            "name": "lossToday",
            "type": "u64"
          },
          {
            "name": "dayStart",
            "type": "i64"
          },
          {
            "name": "frozen",
            "type": "bool"
          },
          {
            "name": "positionSeq",
            "type": "u64"
          },
          {
            "name": "openPositions",
            "type": "u32"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "openSize",
            "docs": [
              "Sum of the sizes of this account's open positions (USD 6 dp), checked against `Market::max_account_size_usd`."
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "tradingKeySet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "account",
            "type": "pubkey"
          },
          {
            "name": "tradingKey",
            "type": "pubkey"
          },
          {
            "name": "maxPositionSize",
            "type": "u64"
          },
          {
            "name": "dailyLossLimit",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "withdrawCommitted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "recipient",
            "type": "pubkey"
          },
          {
            "name": "expiry",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "withdrawExecuted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "recipient",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "wotsKey",
      "docs": [
        "One-time-signature key state, shared by trader accounts and the pool owner."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "pkHash",
            "docs": [
              "sha256(concat of the 67 WOTS chain ends) of the key that signs the next intent."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "nonce",
            "docs": [
              "Number of intents signed so far = index of the current key."
            ],
            "type": "u64"
          }
        ]
      }
    }
  ]
};
