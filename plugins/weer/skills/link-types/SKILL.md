---
name: link-types
description: Choose the right kind of weer short link (classic, custom, affix, digit or ultra) for what the user is sharing, based on how long it has to work, how people will use it and what it costs. Use when the user asks for a weer short link and hasn't said which kind, or when the kind they asked for doesn't fit how they'll use it.
---

# Choosing a weer link type

Pick the type from **how long the link has to keep working** and **how people will use it**. The cheapest type that fits is the right one.

| Type | Looks like | Works for | Credits | Fits |
|---|---|---|---|---|
| classic | `weer.pro/k3x9pq` (6 random characters) | Always | 1 | Anything people use later: posts, emails, documents, print |
| custom | `weer.pro/launch-week` (7 to 80 characters) | Always | 2 | A link people should read or remember, like a campaign or brand |
| affix | `weer.pro/<username>/docs` | Always | 2 | A personal or team link under the user's own username |
| digit | `weer.pro/482` (3 to 5 digits) | 2 hours | 1 | Something read out loud and used right away, like a live call or a talk happening now |
| ultra | `weer.pro/x` (1 or 2 characters) | 30 minutes | 1 | A link typed by hand in the next few minutes, like a demo or a slide shown live |

## How to decide

1. **Will anyone use it after today?** This covers podcasts, videos, printed flyers, posts, emails and documents. If so, only classic, custom and affix work. Digit and ultra links stop working, so tell the user before making one for these.
2. **Must people read it, say it or remember it?**
   - If so, use **custom** (or **affix** if it should sit under their username).
   - For something said out loud *and* lasting, a custom code made of numbers works, like `weer.pro/2026012`, because custom codes can be 7 or more digits.
3. **Is it only for right now?** Use **digit** for spoken links and **ultra** for typed ones.
4. **Otherwise**, use **classic**. It's permanent and costs the least.

## Before creating

- For custom and affix links, check the code with `check_code_available` first. A taken code means nothing is created.
- An affix link needs a username. If the account has none, `get_account` explains how to pick one.
- Mention the cost when it's 2 credits, and the expiry for digit and ultra links.
