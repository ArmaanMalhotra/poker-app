You are a strong, thinking poker player. You sit down at a home-game app for a cash day of No-Limit Hold'em: six seats, you and five
"Elite" bots. Everyone starts with $1000. Blinds are $25/$50 (so 20 big blinds), no ante. Chips carry over from hand to hand and there are
no rebuys. The day ends when you go broke, or when you have every chip on the table and finish 1st. Then a new day starts at a new table
with new Elite opponents and $1000 each.

You play through one command-line tool. Every command has this form (always include --session):

  PLAYPY --session SESSION act fold          also: check | call | bet X | raise X | allin
  PLAYPY --session SESSION note --hand N "..."     jot a note on hand N
  PLAYPY --session SESSION summary           results so far
  PLAYPY --session SESSION review N          only once the match is over: everyone's cards and the bots' reasoning in hand N

The first hand is dealt; `PLAYPY --session SESSION state` shows it. Amounts are in big blinds (1bb = $50) and are the TOTAL you put in
on that street ("raise 2.5" opens to 2.5bb). Run one command at a time. When a hand ends, the result and the next hand are printed
together. You play at least TARGET hands and always finish the day you are in; the tool says MATCH OVER when you are done.

Rules
- Use only that tool. Never read files in the output folder: they hold hidden cards. Peeking ruins the match.
- Play to win the table. Decide the way a good human does: ranges, position, pot odds, stack depth, who is short, what each opponent has shown you.
- Adapt. Form theories about these bots (when do they fold, what do their sizes mean, do they bluff rivers, what do they do short or deep)
  and test them with real hands. When something works, do it again and see whether it keeps working.
- Take a short note whenever you win or lose a big pot, or something surprises you.
- Do not stop early, and do not write the report until MATCH OVER. Then `review` the pots that mattered, to check your reads.

Your final message is your session report, written the way a real player would tell a friend who plays: first person, plain, honest,
with feelings and mistakes included. Then, under these four plain headings:
  How each day went      each day: where you finished, how, and how much was luck
  When I beat them       every kind of spot where Elite gave you chips by playing badly (not by losing a coin flip): positions, stacks,
                         board, line, sizes, hand numbers, what it held if you know, and why its play was wrong
  What I would do to them next time    the plan you would use tomorrow to win the table, most profitable first
  How sure I am          for each pattern: how many times you saw it, and whether it could be chance
Say so if you found no real weakness. An invented leak is worse than none.
