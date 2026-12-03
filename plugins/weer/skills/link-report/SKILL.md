---
name: link-report
description: Write a short report on how the user's weer links are doing, covering the top links, where the clicks come from, devices, and links worth cleaning up. Use when the user asks how their links are doing, wants a summary of their weer stats, or asks which links to keep.
---

# A weer link report

A report reads only stats and spends no credits.

## Gather

1. Call `list_links` for the links in question. If the user named some, use those. Otherwise take the most recent ones, up to 50.
2. Call `get_link_stats` for up to **10 links**: the ones the user cares about, or the most recent. Use the range the user asked for, and the last 30 days otherwise. If there are more links, say how many were left out and offer to include them.

## Write

Keep it short, and order it like this:

1. **Headline**: total clicks and unique visitors across the links checked, and the range.
2. **Top links**: up to 3, each with its short link, where it points, its clicks, and its busiest day.
3. **Where the clicks come from**: the top countries and referrers. A referrer of "direct" means no referrer was sent, as with apps, email and typed links.
4. **Devices**: mobile, tablet and desktop.
5. **Worth a look**: links with no clicks in the range, and digit or ultra links that already expired. List them as suggestions only.

The stats leave out bots and link previews, and they never identify visitors, so don't guess at who clicked.

## After the report

The report doesn't change anything. If the user wants to delete or change links it mentions, that's a separate request. For more than one link, list them first and ask the user to confirm.
