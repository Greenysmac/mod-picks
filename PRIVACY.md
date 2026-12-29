# Privacy

## What the app stores

The app stores this for each subreddit, in Reddit's Devvit storage:

- The ids of picked posts and comments.
- The optional mod note, and the AI summary if there is one.
- The usernames of the moderators who picked and edited, the times, and whether the picker's name shows on the card.
- The id of the app's own comment on each pick.
- The id of the last picks post.
- Each week's outcome: posted, unpinned, empty, failed or switched off.
- The subreddit's list of moderator names, for five minutes at a time.
- A copy of each card in the weekly post: the title, author name, mod note, AI summary and link of every pick, and the picker's name if it is shown.

Apart from those cards, post titles, post text and author names are not stored. They are read from Reddit each time they are needed.

Picks and cards are kept for up to 400 days so a post that is up can still be edited, then deleted.

## When something is deleted

- When a picked post or comment is deleted, the app removes the pick, its card, its note and its summary from storage and from the weekly post.
- Reddit sends no event when an author deletes their account. Once a day the app checks its two published posts that have waited longest and removes anything whose author or post is gone.

## What is sent to Google

The app calls the Google Gemini API when it builds the weekly post, and only when summaries are on, a key is set and a pick has no mod note. It sends the post title and up to 600 characters of the public text. No usernames and no Reddit ids are sent. It also calls Google to check a key when a moderator saves one.

Use a paid-tier key. Google's free tier may use what is sent to improve its products, and Reddit's rules forbid that.

The key belongs to the subreddit's team. It is saved in a subreddit setting that every moderator of that subreddit can see.

## What the developer receives

Nothing goes to the developer. There is no tracking, no selling of data and no profiles.

## Questions

Message u/greenysmac on Reddit.
