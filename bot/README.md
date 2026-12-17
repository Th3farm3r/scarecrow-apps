# The Scarecrow bot

It answers questions in the project's Discord server, tells the news of the
network, and keeps spam and rudeness out. It can time people out and kick. It
cannot ban, writes to nobody in private, and everything it does is in
`#mod-log`, where a Helper can undo it.

| File or folder      | Holds                                              |
| ------------------- | -------------------------------------------------- |
| `prompts/`          | Everything the model is told, word for word        |
| `scam-patterns.txt` | What counts as a scam, one pattern a line          |
| `insults.txt`       | Words that make the bot look at a message          |
| `src/`              | The bot                                            |
| `test/`             | Its tests, with a Discord and a model of their own |
| `check/`            | Questions and conversations for the real model     |
| `deploy/`           | How it is put online                               |

The model is never given a way to act. It answers with words, or names the rule
that a message breaks. What follows from that is decided in `src/moderation.ts`.

## Running it

`config.example.json` is a trial: the bot writes down what it would have done,
and does nothing to anyone. `src/config.ts` lists every setting.

```
DISCORD_TOKEN=... ANTHROPIC_API_KEY=... BOT_CONFIG=config.json node src/main.ts
```

## Checking it

`pnpm --filter @scarecrow/bot test` needs no account. The check does, and costs
a few cents. Run it after every change to `prompts/` or to the model:

```
ANTHROPIC_API_KEY=... pnpm --filter @scarecrow/bot check
```
