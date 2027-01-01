# The weekly letter's lines

The bot posts a letter in `#weekly-letter` every Monday at 17:00 UTC: the lines
of that day's file here, and below them the network's numbers of the week. A
file is named for its Monday, such as `2027-01-04.md`. Without one, the letter
has the numbers alone.

- **The Farmer approves every file before it is pushed.** The bot reads it from
  the `main` branch, and what it posted stays as it is.
- At most 1,300 letters. Links go to the project's own places only.
  `test/letter.test.ts` checks both.
- Discord's Markdown, without a heading: the bot writes that.
