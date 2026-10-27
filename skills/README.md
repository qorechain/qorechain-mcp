# Agent skills

Skills in the open `SKILL.md` format (YAML front matter with `name` and `description`, then instructions). Copy a folder into your agent's skills directory, or point your agent framework at it. They work best with the QoreChain MCP server connected, but each one also stands alone.

| Skill | Use it when |
|---|---|
| [build-on-qorechain](build-on-qorechain/SKILL.md) | building a dApp, backend or script that reads or writes QoreChain |
| [sign-and-send-with-qoresign](sign-and-send-with-qoresign/SKILL.md) | a wallet or backend must sign native-lane transactions with the hybrid secp256k1 + ML-DSA-87 signature |
| [integrate-qorex](integrate-qorex/SKILL.md) | adding the QoreX wallet to an EVM, Cosmos-style or Solana dApp |
