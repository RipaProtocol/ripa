# Local settings

`config/local.json` holds the settings only the owner's machine has: the launchpad factory the token launches from
and the division of the token's tax. It is ignored by git. The token deploy script and the fork rehearsal read it and
refuse to run without it.

```json
{
  "launchFactory": "0x...",
  "shares": { "owner": 0, "liquidity": 0, "burn": 0 }
}
```

The three shares are basis points and must add up to 10,000.
