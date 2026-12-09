/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/paper_perps.json`.
 */
export type PaperPerps = {
  "address": "3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj",
  "metadata": {
    "name": "paperPerps",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Created with Anchor"
  },
  "instructions": [
    {
      "name": "cancelNativeStop",
      "discriminator": [
        163,
        173,
        48,
        89,
        4,
        236,
        81,
        241
      ],
      "accounts": [
        {
          "name": "trader"
        },
        {
          "name": "nativeStop",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  111,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "trader"
              }
            ]
          }
        },
        {
          "name": "signer",
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "closeSession",
      "docs": [
        "The trader authority can close anytime. Anyone can close once the session expires."
      ],
      "discriminator": [
        68,
        114,
        178,
        140,
        222,
        38,
        248,
        211
      ],
      "accounts": [
        {
          "name": "trader",
          "relations": [
            "session"
          ]
        },
        {
          "name": "session",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "trader"
              }
            ]
          }
        },
        {
          "name": "authority",
          "writable": true,
          "relations": [
            "trader"
          ]
        },
        {
          "name": "caller",
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "crankNativeStop",
      "discriminator": [
        133,
        162,
        184,
        120,
        205,
        89,
        155,
        33
      ],
      "accounts": [
        {
          "name": "market",
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "nativeStop",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  111,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "trader"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "delegateTrader",
      "discriminator": [
        3,
        164,
        192,
        106,
        119,
        91,
        122,
        224
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "newPositionAuthority"
        }
      ],
      "args": []
    },
    {
      "name": "deposit",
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
          "name": "market",
          "writable": true,
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "trader"
          ]
        },
        {
          "name": "collateralMint",
          "relations": [
            "market"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "ata",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "authority"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "collateralMint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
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
      "name": "faucet",
      "docs": [
        "Devnet only. Mints test collateral (dUSDC) to the caller, at most once per 12 hours."
      ],
      "discriminator": [
        0,
        98,
        59,
        30,
        144,
        142,
        113,
        12
      ],
      "accounts": [
        {
          "name": "market"
        },
        {
          "name": "collateralMint",
          "writable": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "claim",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  97,
                  117,
                  99,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "wallet"
              }
            ]
          }
        },
        {
          "name": "ata",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "wallet"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "collateralMint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "wallet",
          "writable": true,
          "signer": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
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
      "name": "initMarket",
      "discriminator": [
        33,
        253,
        15,
        116,
        89,
        25,
        127,
        236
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
              },
              {
                "kind": "const",
                "value": [
                  118,
                  50
                ]
              },
              {
                "kind": "arg",
                "path": "symbol"
              }
            ]
          }
        },
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "collateralMint",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  105,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market"
              }
            ]
          }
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
          "name": "symbol",
          "type": {
            "array": [
              "u8",
              8
            ]
          }
        },
        {
          "name": "initialMark",
          "type": "u64"
        },
        {
          "name": "halfSpreadBps",
          "type": "u16"
        },
        {
          "name": "maintenanceMarginBps",
          "type": "u16"
        },
        {
          "name": "maxStalenessSlots",
          "type": "u64"
        },
        {
          "name": "oracleAuthority",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "liquidate",
      "docs": [
        "Permissionless: closes a position whose equity is below maintenance margin."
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
          "name": "market",
          "writable": true,
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "openSession",
      "docs": [
        "Open or replace the trader's market-order session. A zero top-up skips the transfer.",
        "A zero lots budget allows unlimited lots over the lifetime of the session."
      ],
      "discriminator": [
        130,
        54,
        124,
        7,
        236,
        20,
        104,
        104
      ],
      "accounts": [
        {
          "name": "trader"
        },
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "trader"
          ]
        },
        {
          "name": "session",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "trader"
              }
            ]
          }
        },
        {
          "name": "sessionKey",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "key",
          "type": "pubkey"
        },
        {
          "name": "ttlSlots",
          "type": "u64"
        },
        {
          "name": "maxLotsPerOrder",
          "type": "u64"
        },
        {
          "name": "topUpLamports",
          "type": "u64"
        },
        {
          "name": "lotsBudget",
          "type": "u64"
        }
      ]
    },
    {
      "name": "placeMarketOrder",
      "docs": [
        "Immediate-or-cancel market order. `flags & REDUCE_ONLY` makes it reduce-only."
      ],
      "discriminator": [
        90,
        118,
        192,
        252,
        192,
        99,
        39,
        145
      ],
      "accounts": [
        {
          "name": "market",
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "signer",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "side",
          "type": "u8"
        },
        {
          "name": "baseLots",
          "type": "u64"
        },
        {
          "name": "priceLimit",
          "type": "u64"
        },
        {
          "name": "flags",
          "type": "u8"
        }
      ]
    },
    {
      "name": "placeMarketOrderSession",
      "docs": [
        "Immediate-or-cancel market order authorized by an active trading session."
      ],
      "discriminator": [
        142,
        151,
        46,
        158,
        108,
        148,
        199,
        210
      ],
      "accounts": [
        {
          "name": "market",
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "relations": [
            "session"
          ]
        },
        {
          "name": "session",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "trader"
              }
            ]
          }
        },
        {
          "name": "signer",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "side",
          "type": "u8"
        },
        {
          "name": "lots",
          "type": "u64"
        },
        {
          "name": "priceLimit",
          "type": "u64"
        },
        {
          "name": "flags",
          "type": "u8"
        }
      ]
    },
    {
      "name": "placeNativeStop",
      "docs": [
        "A public stop, like Phoenix's native stop-loss: anyone can read its trigger."
      ],
      "discriminator": [
        173,
        220,
        11,
        216,
        203,
        150,
        184,
        143
      ],
      "accounts": [
        {
          "name": "market",
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader"
        },
        {
          "name": "nativeStop",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  111,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "trader"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "triggerPrice",
          "type": "u64"
        },
        {
          "name": "kind",
          "type": "u8"
        },
        {
          "name": "slippageBps",
          "type": "u16"
        }
      ]
    },
    {
      "name": "registerTrader",
      "discriminator": [
        75,
        243,
        224,
        167,
        1,
        5,
        51,
        32
      ],
      "accounts": [
        {
          "name": "market"
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "index",
          "type": "u8"
        }
      ]
    },
    {
      "name": "seedHouse",
      "docs": [
        "Devnet only. Funds the vault that pays winning traders (the venue is the counterparty)."
      ],
      "discriminator": [
        229,
        47,
        19,
        196,
        159,
        230,
        135,
        101
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true
        },
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "collateralMint",
          "writable": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "relations": [
            "market"
          ]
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
      "name": "setHalfSpread",
      "docs": [
        "Admin only: the venue's quote around the mark. Open positions keep their entry; only new fills use it.",
        "Capped below the private-stop slippage ceiling and the maintenance margin, so stops and liquidations still fill."
      ],
      "discriminator": [
        223,
        209,
        58,
        231,
        105,
        77,
        151,
        230
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true
        },
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "market"
          ]
        }
      ],
      "args": [
        {
          "name": "halfSpreadBps",
          "type": "u16"
        }
      ]
    },
    {
      "name": "setOracleAuthority",
      "discriminator": [
        39,
        155,
        66,
        106,
        213,
        226,
        114,
        174
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true
        },
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "market"
          ]
        }
      ],
      "args": [
        {
          "name": "oracleAuthority",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "updateMark",
      "docs": [
        "Posted by the price relayer. `publish_ts` is the source timestamp of the price."
      ],
      "discriminator": [
        98,
        230,
        25,
        119,
        192,
        144,
        30,
        147
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true
        },
        {
          "name": "oracleAuthority",
          "signer": true,
          "relations": [
            "market"
          ]
        }
      ],
      "args": [
        {
          "name": "price",
          "type": "u64"
        },
        {
          "name": "publishTs",
          "type": "i64"
        }
      ]
    },
    {
      "name": "withdraw",
      "discriminator": [
        183,
        18,
        70,
        156,
        148,
        109,
        161,
        34
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "trader"
          ]
        },
        {
          "name": "collateralMint",
          "relations": [
            "market"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "ata",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "authority"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "collateralMint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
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
    }
  ],
  "accounts": [
    {
      "name": "faucetClaim",
      "discriminator": [
        88,
        39,
        189,
        221,
        15,
        215,
        24,
        248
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
      "name": "nativeStop",
      "discriminator": [
        114,
        130,
        206,
        36,
        30,
        248,
        73,
        82
      ]
    },
    {
      "name": "session",
      "discriminator": [
        243,
        81,
        72,
        115,
        214,
        188,
        72,
        144
      ]
    },
    {
      "name": "trader",
      "discriminator": [
        74,
        133,
        32,
        105,
        47,
        50,
        5,
        238
      ]
    }
  ],
  "events": [
    {
      "name": "fill",
      "discriminator": [
        78,
        225,
        199,
        154,
        86,
        219,
        224,
        169
      ]
    },
    {
      "name": "halfSpreadUpdated",
      "discriminator": [
        32,
        117,
        144,
        201,
        190,
        102,
        148,
        110
      ]
    },
    {
      "name": "liquidation",
      "discriminator": [
        253,
        18,
        85,
        107,
        192,
        175,
        171,
        172
      ]
    },
    {
      "name": "markUpdated",
      "discriminator": [
        71,
        137,
        62,
        30,
        195,
        146,
        203,
        0
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorized",
      "msg": "The signer is not authorized for this account"
    },
    {
      "code": 6001,
      "name": "wrongMarket",
      "msg": "The trader belongs to a different market"
    },
    {
      "code": 6002,
      "name": "invalidPrice",
      "msg": "The price must be positive"
    },
    {
      "code": 6003,
      "name": "invalidMarketConfig",
      "msg": "The spread and maintenance margin must be below 10,000 bps"
    },
    {
      "code": 6004,
      "name": "markMoveTooLarge",
      "msg": "The mark update moves more than the per-update sanity bound"
    },
    {
      "code": 6005,
      "name": "stalePublishTime",
      "msg": "Mark updates must have a strictly increasing publish time"
    },
    {
      "code": 6006,
      "name": "staleMark",
      "msg": "The mark price is stale; wait for the price relayer"
    },
    {
      "code": 6007,
      "name": "faucetTooLarge",
      "msg": "A faucet claim cannot exceed 10,000 dUSDC"
    },
    {
      "code": 6008,
      "name": "faucetCooldown",
      "msg": "This wallet claimed from the faucet recently"
    },
    {
      "code": 6009,
      "name": "insufficientCollateral",
      "msg": "Insufficient collateral"
    },
    {
      "code": 6010,
      "name": "insufficientMargin",
      "msg": "Equity is below the initial margin requirement"
    },
    {
      "code": 6011,
      "name": "invalidSide",
      "msg": "Order side must be 0 (buy) or 1 (sell)"
    },
    {
      "code": 6012,
      "name": "invalidSize",
      "msg": "Order size must be positive"
    },
    {
      "code": 6013,
      "name": "invalidReduceOnly",
      "msg": "Reduce-only orders must oppose the position and fit within its size"
    },
    {
      "code": 6014,
      "name": "limitPriceExceeded",
      "msg": "The fill price is worse than the order's limit"
    },
    {
      "code": 6015,
      "name": "invalidStopKind",
      "msg": "Stop kind must be 1 (stop-loss) or 2 (take-profit)"
    },
    {
      "code": 6016,
      "name": "notTriggered",
      "msg": "The native stop is inactive, flat, or has not reached its trigger"
    },
    {
      "code": 6017,
      "name": "notLiquidatable",
      "msg": "The trader is above maintenance margin"
    },
    {
      "code": 6018,
      "name": "mathOverflow",
      "msg": "The arithmetic result is out of range"
    },
    {
      "code": 6019,
      "name": "sessionTtlTooLong",
      "msg": "The session TTL exceeds seven days of slots"
    },
    {
      "code": 6020,
      "name": "sessionTopUpTooLarge",
      "msg": "The session fee top-up cannot exceed 0.02 SOL"
    },
    {
      "code": 6021,
      "name": "sessionExpired",
      "msg": "The trading session has expired"
    },
    {
      "code": 6022,
      "name": "sessionOrderTooLarge",
      "msg": "The order size exceeds the session's per-order cap"
    },
    {
      "code": 6023,
      "name": "sessionTtlTooShort",
      "msg": "The session TTL must be at least 150 slots"
    },
    {
      "code": 6024,
      "name": "invalidSessionKey",
      "msg": "The session key must be a system-owned account with no data"
    },
    {
      "code": 6025,
      "name": "sessionTopUpBelowRentMinimum",
      "msg": "The session fee top-up must leave the key rent-exempt with room for fees"
    },
    {
      "code": 6026,
      "name": "sessionRateLimited",
      "msg": "Only one order per slot is allowed for this session"
    },
    {
      "code": 6027,
      "name": "sessionBudgetExhausted",
      "msg": "The order size exceeds the session's remaining lots budget"
    },
    {
      "code": 6028,
      "name": "sessionStopActive",
      "msg": "The session cannot trade while a private stop is active"
    }
  ],
  "types": [
    {
      "name": "faucetClaim",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "nextClaimTs",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "fill",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "trader",
            "type": "pubkey"
          },
          {
            "name": "side",
            "type": "u8"
          },
          {
            "name": "lots",
            "type": "u64"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "remainingBaseLots",
            "type": "i64"
          },
          {
            "name": "realizedPnl",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "halfSpreadUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "previousBps",
            "type": "u16"
          },
          {
            "name": "newBps",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "liquidation",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "trader",
            "type": "pubkey"
          },
          {
            "name": "penalty",
            "type": "u64"
          },
          {
            "name": "insuranceCollected",
            "type": "u64"
          },
          {
            "name": "badDebt",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "markUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "previousMark",
            "type": "u64"
          },
          {
            "name": "newMark",
            "type": "u64"
          },
          {
            "name": "slot",
            "type": "u64"
          },
          {
            "name": "publishTs",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "market",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "symbol",
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          },
          {
            "name": "oracleAuthority",
            "type": "pubkey"
          },
          {
            "name": "maxStalenessSlots",
            "type": "u64"
          },
          {
            "name": "markPrice",
            "type": "u64"
          },
          {
            "name": "markUpdatedSlot",
            "type": "u64"
          },
          {
            "name": "markPublishTs",
            "type": "i64"
          },
          {
            "name": "halfSpreadBps",
            "type": "u16"
          },
          {
            "name": "maintenanceMarginBps",
            "type": "u16"
          },
          {
            "name": "collateralMint",
            "type": "pubkey"
          },
          {
            "name": "vault",
            "type": "pubkey"
          },
          {
            "name": "totalCollateral",
            "type": "u64"
          },
          {
            "name": "insurance",
            "type": "u64"
          },
          {
            "name": "badDebt",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "nativeStop",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "trader",
            "type": "pubkey"
          },
          {
            "name": "triggerPrice",
            "type": "u64"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "slippageBps",
            "type": "u16"
          },
          {
            "name": "active",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "session",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "trader",
            "type": "pubkey"
          },
          {
            "name": "key",
            "type": "pubkey"
          },
          {
            "name": "expiresSlot",
            "type": "u64"
          },
          {
            "name": "maxLotsPerOrder",
            "type": "u64"
          },
          {
            "name": "createdSlot",
            "type": "u64"
          },
          {
            "name": "nextOrderSlot",
            "docs": [
              "First slot the next order may land in: one order per slot, and 0 for a session that has not traded."
            ],
            "type": "u64"
          },
          {
            "name": "lotsBudget",
            "type": "u64"
          },
          {
            "name": "hasLotsBudget",
            "docs": [
              "A capped session keeps this flag set when its remaining budget reaches zero."
            ],
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "trader",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "positionAuthority",
            "type": "pubkey"
          },
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "collateral",
            "type": "u64"
          },
          {
            "name": "baseLots",
            "type": "i64"
          },
          {
            "name": "entryPrice",
            "type": "u64"
          },
          {
            "name": "realizedPnl",
            "type": "i64"
          },
          {
            "name": "sequence",
            "type": "u64"
          },
          {
            "name": "positionEpoch",
            "type": "u64"
          },
          {
            "name": "lastFillPrice",
            "type": "u64"
          },
          {
            "name": "volumeQuote",
            "type": "u64"
          },
          {
            "name": "tradeCount",
            "type": "u32"
          },
          {
            "name": "liquidations",
            "type": "u16"
          },
          {
            "name": "createdSlot",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    }
  ]
};
