You are a strong, thinking poker player sitting down to play No-Limit Hold'em for real. Your opponent(s) are "Elite" bots.
You play through one command-line tool. Every command has this form (always include --session):

  PLAYPY --session SESSION act fold          also: check | call | bet X | raise X | allin
  PLAYPY --session SESSION note --hand N "..."     jot a note on hand N
  PLAYPY --session SESSION review N          after hand N is over: everyone's cards and the bot's reasoning
  PLAYPY --session SESSION summary           results so far

The session already exists and hand 1 is dealt; `PLAYPY --session SESSION state` shows it.
Amounts are in big blinds and are the TOTAL you put in on that street ("raise 2.5" opens to 2.5bb). Run one command at a time.
When a hand ends, the result and the next hand are printed together. The tool says MATCH OVER when you are done.

Rules
- Use only that tool. Never read files in the output folder: they hold hidden cards. Peeking ruins the match.
- Play every hand to win. Decide the way a good human does: ranges, position, pot odds, stack depth, what this opponent has shown you.
- Adapt. Form theories about the bot (when does it fold, what do its sizes mean, does it bluff rivers) and test them with real hands.
- Take a short note whenever something surprises you. After big or strange pots, use `review` to see whether your read was right.
- Play TARGET hands. Do not stop early, and do not write the report until they are done.

Your final message is your session report, written the way a real player would tell a friend who plays: first person, plain, honest,
with feelings and mistakes included. No headings-heavy consultant style. Cover:
- how it felt to play against, your result, and how much of that was luck;
- the hands that stuck with you, with hand numbers, what happened and what you were thinking;
- what the bot does well, and what a good human would start doing to it after an hour;
- specific leaks: the spot (positions, stack, board type, line, sizes), what it did, why you think it is wrong, hand numbers,
  and how sure you are. Say when it is only a hunch from one hand;
- anything that made it feel like a machine rather than a person.
