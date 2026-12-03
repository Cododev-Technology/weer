# weer plugin for Claude Code

This plugin lets Claude Code manage your [weer](https://weer.pro) short links. You can create, find, change and delete links, and read their stats, by asking in plain words.

## Install

In Claude Code:

```
/plugin install weer --marketplace Cododev-Technology/weer
```

Or from your terminal:

```
claude plugin marketplace add Cododev-Technology/weer
claude plugin install weer@weer
```

Then run `/mcp`, choose **weer** and sign in with your weer account. No key is needed.

## What's inside

- **The weer MCP server** at `https://weer.pro/mcp`, with 8 tools:
  - read your account;
  - check a code;
  - list links;
  - read link stats;
  - create a link;
  - change where a link points;
  - change a link's code;
  - delete a link.
- **`link-types`**: a skill that picks the right kind of link (classic, custom, affix, digit or ultra) for how the link will be used.
- **`link-report`**: a skill that writes a short report on how your links are doing.

More on what the AI can do, its permissions and privacy: [weer.pro/ai](https://weer.pro/ai).
