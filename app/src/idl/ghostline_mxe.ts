/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/ghostline_mxe.json`.
 */
export type GhostlineMxe = {
  "address": "27sevugC52iB78yAoskeNWJXT24Y1ZjoURQktBiHn4ej",
  "metadata": {
    "name": "ghostlineMxe",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Created with Arcium & Anchor"
  },
  "instructions": [
    {
      "name": "cancelStop",
      "discriminator": [
        203,
        129,
        154,
        146,
        159,
        16,
        58,
        173
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "stop"
          ]
        },
        {
          "name": "stop",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "checkStopBoundCallback",
      "discriminator": [
        123,
        5,
        40,
        174,
        142,
        253,
        111,
        217
      ],
      "accounts": [
        {
          "name": "arciumProgram",
          "address": "Arcj82pX7HxYKLR92qvgZUAd7vGS1k4hQvAFcPATFdEQ"
        },
        {
          "name": "compDefAccount"
        },
        {
          "name": "mxeAccount"
        },
        {
          "name": "computationAccount"
        },
        {
          "name": "clusterAccount"
        },
        {
          "name": "instructionsSysvar",
          "address": "Sysvar1nstructions1111111111111111111111111"
        },
        {
          "name": "stop",
          "docs": [
            "An account closed before the callback arrives is also accepted."
          ],
          "writable": true
        },
        {
          "name": "config",
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103,
                  95,
                  118,
                  50
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "output",
          "type": {
            "defined": {
              "name": "signedComputationOutputs",
              "generics": [
                {
                  "kind": "type",
                  "type": {
                    "defined": {
                      "name": "checkStopBoundOutput"
                    }
                  }
                }
              ]
            }
          }
        }
      ]
    },
    {
      "name": "checkStopReveal",
      "discriminator": [
        79,
        121,
        84,
        53,
        4,
        39,
        237,
        231
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103,
                  95,
                  118,
                  50
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "relations": [
            "trader",
            "stop"
          ]
        },
        {
          "name": "trader",
          "relations": [
            "stop"
          ]
        },
        {
          "name": "delegate",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101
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
          "name": "stop",
          "writable": true
        },
        {
          "name": "signPdaAccount",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  65,
                  114,
                  99,
                  105,
                  117,
                  109,
                  83,
                  105,
                  103,
                  110,
                  101,
                  114,
                  65,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "mxeAccount"
        },
        {
          "name": "mempoolAccount",
          "writable": true
        },
        {
          "name": "executingPool",
          "writable": true
        },
        {
          "name": "computationAccount",
          "writable": true
        },
        {
          "name": "compDefAccount"
        },
        {
          "name": "clusterAccount",
          "writable": true
        },
        {
          "name": "poolAccount",
          "writable": true,
          "address": "G2sRWJvi3xoyh5k2gY49eG9L8YhAEWQPtNb1zb1GXTtC"
        },
        {
          "name": "clockAccount",
          "writable": true,
          "address": "7EbMUTLo5DjdzbN7s8BXeZwXzEwNQb1hScfRvWg8a6ot"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        },
        {
          "name": "arciumProgram",
          "address": "Arcj82pX7HxYKLR92qvgZUAd7vGS1k4hQvAFcPATFdEQ"
        }
      ],
      "args": [
        {
          "name": "computationOffset",
          "type": "u64"
        }
      ]
    },
    {
      "name": "closeStop",
      "discriminator": [
        233,
        76,
        178,
        190,
        78,
        80,
        67,
        151
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "stop"
          ]
        },
        {
          "name": "stop",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "createStop",
      "docs": [
        "Arm the stop in slot 0 (the original single-stop PDA). Kept for existing clients."
      ],
      "discriminator": [
        43,
        213,
        36,
        48,
        2,
        49,
        181,
        131
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103,
                  95,
                  118,
                  50
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "docs": [
            "Any venue market listed by the Shroud admin."
          ]
        },
        {
          "name": "trader"
        },
        {
          "name": "delegate",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101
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
          "name": "stop",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  111,
                  112,
                  95,
                  118,
                  51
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
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "ctPrice",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "ctIsTp",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "ctIsLong",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "ctBind",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "clientPubkey",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "nonce",
          "type": "u128"
        },
        {
          "name": "slippageBps",
          "type": "u16"
        },
        {
          "name": "expectedIsLong",
          "type": "bool"
        },
        {
          "name": "expectedEpoch",
          "type": {
            "option": "u64"
          }
        }
      ]
    },
    {
      "name": "createStopSlot",
      "docs": [
        "Arm the stop in `slot` (0 or 1). Both slots can be live for one position: e.g. a take-profit and a stop-loss."
      ],
      "discriminator": [
        198,
        1,
        69,
        250,
        107,
        78,
        204,
        207
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103,
                  95,
                  118,
                  50
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "docs": [
            "Any venue market listed by the Shroud admin."
          ]
        },
        {
          "name": "trader"
        },
        {
          "name": "delegate",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101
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
          "name": "stop",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "slot",
          "type": "u8"
        },
        {
          "name": "ctPrice",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "ctIsTp",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "ctIsLong",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "ctBind",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "clientPubkey",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "nonce",
          "type": "u128"
        },
        {
          "name": "slippageBps",
          "type": "u16"
        },
        {
          "name": "expectedIsLong",
          "type": "bool"
        },
        {
          "name": "expectedEpoch",
          "type": {
            "option": "u64"
          }
        }
      ]
    },
    {
      "name": "executeFired",
      "discriminator": [
        171,
        197,
        145,
        29,
        163,
        53,
        192,
        250
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103,
                  95,
                  118,
                  50
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "relations": [
            "trader",
            "stop"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "relations": [
            "stop"
          ]
        },
        {
          "name": "delegate",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101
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
          "name": "stop",
          "writable": true
        },
        {
          "name": "proof",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  111,
                  102
                ]
              },
              {
                "kind": "account",
                "path": "config.proof_count",
                "account": "config"
              }
            ]
          }
        },
        {
          "name": "venueProgram",
          "address": "3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj",
          "relations": [
            "config"
          ]
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initCheckStopBoundCompDef",
      "discriminator": [
        213,
        219,
        193,
        99,
        57,
        209,
        40,
        192
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "signPdaAccount",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  65,
                  114,
                  99,
                  105,
                  117,
                  109,
                  83,
                  105,
                  103,
                  110,
                  101,
                  114,
                  65,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "mxeAccount",
          "writable": true
        },
        {
          "name": "compDefAccount",
          "writable": true
        },
        {
          "name": "addressLookupTable",
          "writable": true
        },
        {
          "name": "lutProgram",
          "address": "AddressLookupTab1e1111111111111111111111111"
        },
        {
          "name": "arciumProgram",
          "address": "Arcj82pX7HxYKLR92qvgZUAd7vGS1k4hQvAFcPATFdEQ"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initCheckStopRevealCompDef",
      "discriminator": [
        66,
        221,
        216,
        130,
        31,
        149,
        177,
        57
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "mxeAccount",
          "writable": true
        },
        {
          "name": "compDefAccount",
          "writable": true
        },
        {
          "name": "addressLookupTable",
          "writable": true
        },
        {
          "name": "lutProgram",
          "address": "AddressLookupTab1e1111111111111111111111111"
        },
        {
          "name": "arciumProgram",
          "address": "Arcj82pX7HxYKLR92qvgZUAd7vGS1k4hQvAFcPATFdEQ"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initConfig",
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103,
                  95,
                  118,
                  50
                ]
              }
            ]
          }
        },
        {
          "name": "market"
        },
        {
          "name": "venueProgram",
          "address": "3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "retireStop",
      "discriminator": [
        54,
        98,
        114,
        75,
        89,
        168,
        54,
        184
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103,
                  95,
                  118,
                  50
                ]
              }
            ]
          }
        },
        {
          "name": "trader",
          "relations": [
            "stop"
          ]
        },
        {
          "name": "delegate",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101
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
          "name": "stop",
          "writable": true
        }
      ],
      "args": []
    }
  ],
  "accounts": [
    {
      "name": "arciumSignerAccount",
      "discriminator": [
        214,
        157,
        122,
        114,
        117,
        44,
        214,
        74
      ]
    },
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "ghostStop",
      "discriminator": [
        241,
        191,
        21,
        83,
        91,
        67,
        209,
        164
      ]
    },
    {
      "name": "proof",
      "discriminator": [
        163,
        35,
        13,
        71,
        15,
        128,
        63,
        82
      ]
    }
  ],
  "events": [
    {
      "name": "proofRecorded",
      "discriminator": [
        55,
        159,
        128,
        127,
        158,
        254,
        93,
        145
      ]
    },
    {
      "name": "stopExecuted",
      "discriminator": [
        249,
        206,
        7,
        108,
        224,
        250,
        161,
        12
      ]
    },
    {
      "name": "stopFired",
      "discriminator": [
        247,
        136,
        239,
        215,
        44,
        117,
        3,
        219
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorizedAdmin",
      "msg": "The signer must be the venue market admin"
    },
    {
      "code": 6001,
      "name": "unauthorizedOwner",
      "msg": "The signer must be the stop or trader owner"
    },
    {
      "code": 6002,
      "name": "wrongMarket",
      "msg": "The account refers to a different venue market"
    },
    {
      "code": 6003,
      "name": "wrongTrader",
      "msg": "The stop refers to a different venue trader"
    },
    {
      "code": 6004,
      "name": "invalidDelegate",
      "msg": "The venue trader must delegate to the Shroud PDA"
    },
    {
      "code": 6005,
      "name": "stopAlreadyActive",
      "msg": "This stop slot already has an active stop"
    },
    {
      "code": 6006,
      "name": "noPosition",
      "msg": "The trader must have an open position"
    },
    {
      "code": 6007,
      "name": "slippageTooHigh",
      "msg": "The requested slippage exceeds the configured maximum"
    },
    {
      "code": 6008,
      "name": "stopNotCheckable",
      "msg": "The stop must be armed or have a timed-out pending check"
    },
    {
      "code": 6009,
      "name": "checkPending",
      "msg": "The existing check has not timed out"
    },
    {
      "code": 6010,
      "name": "checkCooldown",
      "msg": "The check cooldown has not elapsed"
    },
    {
      "code": 6011,
      "name": "invalidStop",
      "msg": "The callback stop account is invalid"
    },
    {
      "code": 6012,
      "name": "abortedComputation",
      "msg": "The computation aborted or its output could not be verified"
    },
    {
      "code": 6013,
      "name": "stopNotFired",
      "msg": "The stop must be fired"
    },
    {
      "code": 6014,
      "name": "closeIncomplete",
      "msg": "The venue trader still has an open position after execution"
    },
    {
      "code": 6015,
      "name": "stopNotActive",
      "msg": "The stop must be active to cancel it"
    },
    {
      "code": 6016,
      "name": "stopNotTerminal",
      "msg": "Only terminal stops can be closed"
    },
    {
      "code": 6017,
      "name": "mathOverflow",
      "msg": "The arithmetic result is out of range"
    },
    {
      "code": 6018,
      "name": "stopNotExecutable",
      "msg": "The stop's position or delegate changed, or its fire expired"
    },
    {
      "code": 6019,
      "name": "staleMark",
      "msg": "The venue mark is missing or stale"
    },
    {
      "code": 6020,
      "name": "stopStillExecutable",
      "msg": "The stop still belongs to the active position and has not expired"
    },
    {
      "code": 6021,
      "name": "invalidStopNonce",
      "msg": "The encryption nonce is not bound to this stop and client public key"
    },
    {
      "code": 6022,
      "name": "sideMismatch",
      "msg": "The trader's position side differs from the expected side"
    },
    {
      "code": 6023,
      "name": "epochMismatch",
      "msg": "The trader's position epoch differs from the expected epoch"
    },
    {
      "code": 6024,
      "name": "invalidStopSlot",
      "msg": "The stop slot must be 0 or 1"
    }
  ],
  "types": [
    {
      "name": "activation",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "activationEpoch",
            "type": {
              "defined": {
                "name": "epoch"
              }
            }
          },
          {
            "name": "deactivationEpoch",
            "type": {
              "defined": {
                "name": "epoch"
              }
            }
          }
        ]
      }
    },
    {
      "name": "arciumSignerAccount",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "bn254g2blsPublicKey",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "array": [
              "u8",
              64
            ]
          }
        ]
      }
    },
    {
      "name": "checkStopBoundOutput",
      "docs": [
        "The output of the callback instruction. Provided as a struct with ordered fields",
        "as anchor does not support tuples and tuple structs yet."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "field0",
            "type": {
              "defined": {
                "name": "checkStopBoundOutputStruct0"
              }
            }
          }
        ]
      }
    },
    {
      "name": "checkStopBoundOutputStruct0",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "field0",
            "type": "bool"
          },
          {
            "name": "field1",
            "type": "u64"
          },
          {
            "name": "field2",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "circuitSource",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "local",
            "fields": [
              {
                "defined": {
                  "name": "localCircuitSource"
                }
              }
            ]
          },
          {
            "name": "onChain",
            "fields": [
              {
                "defined": {
                  "name": "onChainCircuitSource"
                }
              }
            ]
          },
          {
            "name": "offChain",
            "fields": [
              {
                "defined": {
                  "name": "offChainCircuitSource"
                }
              }
            ]
          }
        ]
      }
    },
    {
      "name": "clockAccount",
      "docs": [
        "An account storing the current network epoch and the governance-controlled protocol",
        "parameters."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "startEpoch",
            "type": {
              "defined": {
                "name": "epoch"
              }
            }
          },
          {
            "name": "currentEpoch",
            "type": {
              "defined": {
                "name": "epoch"
              }
            }
          },
          {
            "name": "startEpochTimestamp",
            "type": {
              "defined": {
                "name": "timestamp"
              }
            }
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "protocolConfigAuthority",
            "type": "pubkey"
          },
          {
            "name": "protocolConfig",
            "type": {
              "defined": {
                "name": "protocolConfig"
              }
            }
          }
        ]
      }
    },
    {
      "name": "cluster",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "tdInfo",
            "type": {
              "option": {
                "defined": {
                  "name": "nodeMetadata"
                }
              }
            }
          },
          {
            "name": "authority",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "clusterSize",
            "type": "u16"
          },
          {
            "name": "activation",
            "type": {
              "defined": {
                "name": "activation"
              }
            }
          },
          {
            "name": "maxCapacity",
            "type": "u64"
          },
          {
            "name": "cuPrice",
            "type": "u64"
          },
          {
            "name": "cuPriceProposals",
            "type": {
              "array": [
                "u64",
                32
              ]
            }
          },
          {
            "name": "lastUpdatedEpoch",
            "type": {
              "defined": {
                "name": "epoch"
              }
            }
          },
          {
            "name": "nodes",
            "type": {
              "vec": {
                "defined": {
                  "name": "nodeRef"
                }
              }
            }
          },
          {
            "name": "pendingNodes",
            "type": {
              "vec": "u32"
            }
          },
          {
            "name": "blsPublicKey",
            "type": {
              "defined": {
                "name": "setUnset",
                "generics": [
                  {
                    "kind": "type",
                    "type": {
                      "defined": {
                        "name": "bn254g2blsPublicKey"
                      }
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "currentEpochTotalRewards",
            "type": "u64"
          },
          {
            "name": "rewardsEpoch",
            "type": {
              "defined": {
                "name": "epoch"
              }
            }
          },
          {
            "name": "leaderSelector",
            "type": {
              "defined": {
                "name": "leaderSelector"
              }
            }
          }
        ]
      }
    },
    {
      "name": "computationDefinitionAccount",
      "docs": [
        "An account representing a [ComputationDefinition] in a MXE."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "deactivationSlot",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "cuAmount",
            "type": "u64"
          },
          {
            "name": "definition",
            "type": {
              "defined": {
                "name": "computationDefinitionMeta"
              }
            }
          },
          {
            "name": "circuitSource",
            "type": {
              "defined": {
                "name": "circuitSource"
              }
            }
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                24
              ]
            }
          }
        ]
      }
    },
    {
      "name": "computationDefinitionMeta",
      "docs": [
        "A computation definition for execution in a MXE."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "circuitLen",
            "type": "u32"
          },
          {
            "name": "signature",
            "type": {
              "defined": {
                "name": "computationSignature"
              }
            }
          }
        ]
      }
    },
    {
      "name": "computationSignature",
      "docs": [
        "The signature of a computation defined in a [ComputationDefinition]."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "parameters",
            "type": {
              "vec": {
                "defined": {
                  "name": "parameter"
                }
              }
            }
          },
          {
            "name": "outputs",
            "type": {
              "vec": {
                "defined": {
                  "name": "output"
                }
              }
            }
          }
        ]
      }
    },
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "venueProgram",
            "type": "pubkey"
          },
          {
            "name": "market",
            "docs": [
              "The first market (set at init). Stops work on any venue market whose admin is `admin`."
            ],
            "type": "pubkey"
          },
          {
            "name": "checkCooldownSlots",
            "type": "u64"
          },
          {
            "name": "pendingTimeoutSlots",
            "type": "u64"
          },
          {
            "name": "maxSlippageBps",
            "type": "u16"
          },
          {
            "name": "proofCount",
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
      "name": "epoch",
      "docs": [
        "The network epoch"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          "u64"
        ]
      }
    },
    {
      "name": "feePool",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "ghostStop",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "trader",
            "type": "pubkey"
          },
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "clientPubkey",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "nonce",
            "type": "u128"
          },
          {
            "name": "ctPrice",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "ctIsTp",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "ctIsLong",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "ctBind",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "slippageBps",
            "type": "u16"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "createdSlot",
            "type": "u64"
          },
          {
            "name": "armedIsLong",
            "type": "bool"
          },
          {
            "name": "armedEpoch",
            "type": "u64"
          },
          {
            "name": "pendingOffset",
            "type": "u64"
          },
          {
            "name": "pendingSinceSlot",
            "type": "u64"
          },
          {
            "name": "pendingMark",
            "type": "u64"
          },
          {
            "name": "checks",
            "type": "u32"
          },
          {
            "name": "lastCheckSlot",
            "type": "u64"
          },
          {
            "name": "lastCheckMark",
            "type": "u64"
          },
          {
            "name": "lowCheckedMark",
            "type": "u64"
          },
          {
            "name": "highCheckedMark",
            "type": "u64"
          },
          {
            "name": "firedMark",
            "type": "u64"
          },
          {
            "name": "firedSlot",
            "type": "u64"
          },
          {
            "name": "execPrice",
            "type": "u64"
          },
          {
            "name": "execSlot",
            "type": "u64"
          },
          {
            "name": "revealedPrice",
            "type": "u64"
          },
          {
            "name": "revealedIsTp",
            "type": "bool"
          },
          {
            "name": "retiredSlot",
            "type": "u64"
          },
          {
            "name": "ctHash",
            "type": {
              "array": [
                "u8",
                32
              ]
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
      "name": "leaderChoice",
      "docs": [
        "The computation chosen by a node to be executed when the node is leader."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "offset",
            "type": "u64"
          },
          {
            "name": "slotIdx",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "leaderInfo",
      "docs": [
        "The information about a node."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "stake",
            "type": "u64"
          },
          {
            "name": "count",
            "type": "u64"
          },
          {
            "name": "lastCounterPlusOne",
            "type": "u64"
          },
          {
            "name": "choice",
            "type": {
              "defined": {
                "name": "leaderChoice"
              }
            }
          }
        ]
      }
    },
    {
      "name": "leaderSelector",
      "docs": [
        "To select a Leader.",
        "Uses the greatest divisors method: https://en.wikipedia.org/wiki/D%27Hondt_method"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "stakingEpoch",
            "type": {
              "defined": {
                "name": "epoch"
              }
            }
          },
          {
            "name": "info",
            "type": {
              "vec": {
                "defined": {
                  "name": "leaderInfo"
                }
              }
            }
          }
        ]
      }
    },
    {
      "name": "localCircuitSource",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "mxeKeygen"
          },
          {
            "name": "mxeKeyRecoveryInit"
          },
          {
            "name": "mxeKeyRecoveryFinalize"
          }
        ]
      }
    },
    {
      "name": "mxeAccount",
      "docs": [
        "A MPC Execution Environment."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "padding",
            "type": "u8"
          },
          {
            "name": "cluster",
            "type": "u32"
          },
          {
            "name": "keygenOffset",
            "type": "u64"
          },
          {
            "name": "keyRecoveryInitOffset",
            "type": "u64"
          },
          {
            "name": "mxeProgramId",
            "type": "pubkey"
          },
          {
            "name": "authority",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "utilityPubkeys",
            "type": {
              "defined": {
                "name": "setUnset",
                "generics": [
                  {
                    "kind": "type",
                    "type": {
                      "defined": {
                        "name": "utilityPubkeys"
                      }
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "lutOffsetSlot",
            "type": "u64"
          },
          {
            "name": "computationDefinitions",
            "type": {
              "vec": "u32"
            }
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "mxeStatus"
              }
            }
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "currentEpochRecoveryRewards",
            "type": "u64"
          },
          {
            "name": "recoveryRewardsEpoch",
            "type": {
              "defined": {
                "name": "epoch"
              }
            }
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
      "name": "mxeStatus",
      "docs": [
        "The status of an MXE."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "active"
          },
          {
            "name": "migration"
          }
        ]
      }
    },
    {
      "name": "nodeMetadata",
      "docs": [
        "location as [ISO 3166-1 alpha-2](https://www.iso.org/iso-3166-country-codes.html) country code"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "ip",
            "type": {
              "array": [
                "u8",
                4
              ]
            }
          },
          {
            "name": "peerId",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "location",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "nodeRef",
      "docs": [
        "A reference to a node in the cluster.",
        "The offset is to derive the Node Account."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "offset",
            "type": "u32"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          },
          {
            "name": "vote",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "offChainCircuitSource",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "source",
            "type": "string"
          },
          {
            "name": "hash",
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
      "name": "onChainCircuitSource",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "isCompleted",
            "type": "bool"
          },
          {
            "name": "uploadAuth",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "output",
      "docs": [
        "An output of a computation.",
        "We currently don't support encrypted outputs yet since encrypted values are passed via",
        "data objects."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "plaintextBool"
          },
          {
            "name": "plaintextU8"
          },
          {
            "name": "plaintextU16"
          },
          {
            "name": "plaintextU32"
          },
          {
            "name": "plaintextU64"
          },
          {
            "name": "plaintextU128"
          },
          {
            "name": "ciphertext"
          },
          {
            "name": "arcisX25519Pubkey"
          },
          {
            "name": "plaintextFloat"
          },
          {
            "name": "plaintextPoint"
          },
          {
            "name": "plaintextI8"
          },
          {
            "name": "plaintextI16"
          },
          {
            "name": "plaintextI32"
          },
          {
            "name": "plaintextI64"
          },
          {
            "name": "plaintextI128"
          }
        ]
      }
    },
    {
      "name": "parameter",
      "docs": [
        "A parameter of a computation.",
        "We differentiate between plaintext and encrypted parameters and data objects.",
        "Plaintext parameters are directly provided as their value.",
        "Encrypted parameters are provided as an offchain reference to the data.",
        "Data objects are provided as a reference to the data object account."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "plaintextBool"
          },
          {
            "name": "plaintextU8"
          },
          {
            "name": "plaintextU16"
          },
          {
            "name": "plaintextU32"
          },
          {
            "name": "plaintextU64"
          },
          {
            "name": "plaintextU128"
          },
          {
            "name": "ciphertext"
          },
          {
            "name": "arcisX25519Pubkey"
          },
          {
            "name": "arcisSignature"
          },
          {
            "name": "plaintextFloat"
          },
          {
            "name": "plaintextI8"
          },
          {
            "name": "plaintextI16"
          },
          {
            "name": "plaintextI32"
          },
          {
            "name": "plaintextI64"
          },
          {
            "name": "plaintextI128"
          },
          {
            "name": "plaintextPoint"
          },
          {
            "name": "unsynchronizedPlaintextBools",
            "fields": [
              "u32"
            ]
          },
          {
            "name": "aesEncryptedByte"
          }
        ]
      }
    },
    {
      "name": "proof",
      "docs": [
        "Public proof that a private stop was hidden until it fired. Never closed."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "index",
            "type": "u64"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "trader",
            "type": "pubkey"
          },
          {
            "name": "stop",
            "type": "pubkey"
          },
          {
            "name": "isLong",
            "type": "bool"
          },
          {
            "name": "triggerPrice",
            "type": "u64"
          },
          {
            "name": "isTp",
            "type": "bool"
          },
          {
            "name": "armedSlot",
            "type": "u64"
          },
          {
            "name": "firedSlot",
            "type": "u64"
          },
          {
            "name": "executedSlot",
            "type": "u64"
          },
          {
            "name": "firedMark",
            "type": "u64"
          },
          {
            "name": "fillPrice",
            "type": "u64"
          },
          {
            "name": "baseLots",
            "type": "u64"
          },
          {
            "name": "checks",
            "type": "u32"
          },
          {
            "name": "slippageBps",
            "type": "u16"
          },
          {
            "name": "ctHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "realizedPnl",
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
      "name": "proofRecorded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "index",
            "type": "u64"
          },
          {
            "name": "proof",
            "type": "pubkey"
          },
          {
            "name": "stop",
            "type": "pubkey"
          },
          {
            "name": "trader",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "protocolConfig",
      "docs": [
        "Governance-controlled protocol parameters, stored on [`super::ClockAccount`] so every",
        "instruction that enforces one of them already has the account in hand (no account-list",
        "changes for clients). Only values that do not size any account layout live here; anything",
        "that does (activation delays, Merkle-tree heights, ...) stays a compile-time constant.",
        "",
        "Changed via `set_protocol_config`, signed by `ClockAccount::protocol_config_authority`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "minSelfDelegation",
            "type": "u64"
          },
          {
            "name": "minDelegation",
            "type": "u64"
          },
          {
            "name": "minLockupEpochsPrimary",
            "type": "u64"
          },
          {
            "name": "minLockupEpochsDelegation",
            "type": "u64"
          },
          {
            "name": "maxClusterSize",
            "type": "u16"
          },
          {
            "name": "minPrimaryStakeTiny",
            "type": "u64"
          },
          {
            "name": "minPrimaryStakeSmall",
            "type": "u64"
          },
          {
            "name": "minPrimaryStakeMedium",
            "type": "u64"
          },
          {
            "name": "minPrimaryStakeLarge",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "setUnset",
      "docs": [
        "Utility struct to store a value that needs to be set by a certain number of participants (keys",
        "in our case). Once all participants have set the value, the value is considered set and we only",
        "store it once."
      ],
      "generics": [
        {
          "kind": "type",
          "name": "t"
        }
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "set",
            "fields": [
              {
                "generic": "t"
              }
            ]
          },
          {
            "name": "unset",
            "fields": [
              {
                "generic": "t"
              },
              {
                "vec": "bool"
              }
            ]
          }
        ]
      }
    },
    {
      "name": "signedComputationOutputs",
      "generics": [
        {
          "kind": "type",
          "name": "o"
        }
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "success",
            "fields": [
              {
                "generic": "o"
              },
              {
                "array": [
                  "u8",
                  64
                ]
              }
            ]
          },
          {
            "name": "failure"
          },
          {
            "name": "markerForIdlBuildDoNotUseThis",
            "fields": [
              {
                "generic": "o"
              }
            ]
          }
        ]
      }
    },
    {
      "name": "stopExecuted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "stop",
            "type": "pubkey"
          },
          {
            "name": "trader",
            "type": "pubkey"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "slot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "stopFired",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "stop",
            "type": "pubkey"
          },
          {
            "name": "trader",
            "type": "pubkey"
          },
          {
            "name": "mark",
            "type": "u64"
          },
          {
            "name": "slot",
            "type": "u64"
          },
          {
            "name": "triggerPrice",
            "type": "u64"
          },
          {
            "name": "isTp",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "timestamp",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "timestamp",
            "type": "u64"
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
    },
    {
      "name": "utilityPubkeys",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "x25519Pubkey",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "ed25519VerifyingKey",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "elgamalPubkey",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "pubkeyValidityProof",
            "type": {
              "array": [
                "u8",
                64
              ]
            }
          }
        ]
      }
    }
  ]
};
