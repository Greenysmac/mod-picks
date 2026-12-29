# Mod picks from last week

The week's best posts, picked by your mods.

That's it.

They browse, find content they like during the week, open the mod menu and choose **Add to mod picks**. *Optionally*, they can add a one-sentence reason.

If your team has a paid Google Gemini key, AI can write a one-line summary for the picks that don't have a reason.

The picks go out as one pinned post every Monday, or whenever a mod chooses **Mod picks: post now**.

Before or after the post goes up, the picks can be changed.

A mod can pick something and not take credit for it. Members don't see who picked unless the mod shows their name. Other mods on the team always can.

## Try it before anything goes public

Two settings start switched on and write where members can see. Change them before the first pick if you want a quiet trial:

- Turn off **Post the picks on Mondays**. Mods can pick, add notes and see a preview, and nothing is posted unless a mod uses **Mod picks: post now**.
- Turn off **Comment on each picked post and comment**. Otherwise the app leaves a comment on every pick when the post goes up, and Reddit notifies its author.

## How to pick

1. Open the mod menu on a post or comment (the shield button on reddit.com) and choose **Add to mod picks**. It is near the bottom of the list.
2. Type a short note if you want, up to 200 characters. Your words go in the post as written.
3. Choose **Add to picks**.

A week holds up to 25 picks. The form and the message after it both say how many spots are left.

**Two mods, one pick.** The first mod to save it has the pick. The second mod is told who picked it, and their note isn't saved over the first one. A mod with the Posts permission can open the pick and change it.

**Picked in an earlier week.** For eight weeks, choosing **Add to mod picks** on the same post or comment opens the earlier pick instead of adding it twice.

## Change or remove a pick

- **Before the post goes up:** choose **Add to mod picks** on it again, or open the subreddit's three-dot menu and choose **Mod picks: this week**. That form shows when the post goes out, a preview, and a list of picks you can take out.
- **After the post is up:** use the Edit button on the pick's card, or **Add to mod picks** on the original. The post updates. Taking a pick out removes its card and deletes the app's comment on it.

You can always change your own picks. Changing another mod's pick needs the Posts permission. The post's title can't change once it is up. Posts and comments that are removed or deleted drop out on their own.

## When it posts

Right now, the app posts on Mondays at 14:00 UTC (9:00am ET in winter, 10:00am in summer). Picking your own day and time is next on the roadmap.

To post sooner, open the subreddit's three-dot menu and choose **Mod picks: post now**. You see a preview first. It needs the Posts permission, and it works with Monday posts turned off. There is one post a week: after a manual post, new picks go in next week's post and that Monday's automatic post is skipped. If Monday's post failed, using it that same day puts up the missed post, and the next Monday still posts.

The post is distinguished as a mod post and is not locked.

Pins work the same way for the Monday post and a manual post:

- If the last picks post is still pinned, the new post takes its spot and the old one is unpinned.
- Otherwise it takes the first or second pinned spot, whichever you set in the app. The second is the default. **A post already pinned in that spot is unpinned.**

An empty week posts nothing and leaves the last post as it is. If Reddit refuses the Monday post, the app tries once more 60 minutes later. If that fails too, the picks are kept and join the next post that has room. A manual post that fails isn't tried again by itself.

## Settings

In the order they appear:

1. **Post the picks on Mondays.** On by default. Off means nothing goes out until a mod uses **Mod picks: post now**.
2. **Where to pin the picks post.** First or second spot. Second by default.
3. **Post title.** `{week}` becomes the date range, like Nov 30 to Dec 6. Leave `{week}` out and every week has the same title.
4. **Opening line.** One line above the list. Leave it blank for none.
5. **Reminders shown at the bottom of the post.** Short lines for your members, like "Free-for-all is Fridays". Everyone who reads the post sees them under the picks, and no one is messaged. Separate them with a semicolon. Leave it blank for none.
6. **Name each pick's author as u/name.** Off by default. On, Reddit notifies each author that they were picked.
7. **Show members who picked each item.** Hidden by default, and each mod can show their own name on a pick. The other choices are shown by default, or never.
8. **Comment on each picked post and comment.** On by default. After the post goes up, the app leaves one mod comment on each pick with a link to the post.
9. **Write a summary for picks without a mod note.** On by default. It only does something when a key is set.
10. **Your own Gemini API key (optional).** Needed for summaries. See the AI section.
11. **AI model.** The Gemini model used with your key.

## AI summaries

Summaries are optional and use Google Gemini only. They need three things: the setting on, your team's own Gemini key, and a pick with no mod note. A mod's note always wins.

The app asks Gemini once, when it builds the post. It asks again only if a mod later removes a note and leaves the pick with nothing. Each line starts with "AI summary", and the post says AI wrote those lines. With no key, or if Google doesn't answer, the post still goes out and those picks show their title only.

The key has to be on Google's paid tier, which [usually starts with a $5 prepaid credit](https://aistudio.google.com/docs/billing). On the paid tier, [Google doesn't use what you send to improve its products](https://aistudio.google.com/docs/terms). On the free tier it does, and Reddit's rules forbid that.

## Fetch Domains

- `generativelanguage.googleapis.com`: the Google Gemini API. The app calls it to check a key when you save it and to write the summaries.

## Privacy

- The app has no built-in key. Your team's key is stored in a subreddit setting, and every moderator of that subreddit can see it. Use a key made for this app only.
- When an author deletes a picked post or comment, its card and its stored text are removed.

Details are in [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md).

## Problems and requests

Open an issue at https://github.com/Greenysmac/mod-picks/issues or message u/greenysmac on Reddit.

## License

GNU General Public License v3. See [LICENSE](LICENSE).
