# Hand tracker (Google Sheet)

The optional tracker writes completed hands to a private Google Sheet. It ships disabled with an empty endpoint. The quick practice demo skips tracking entirely. Nothing else needs hosting:
the site stays on GitHub Pages, and a free Google Apps Script attached to the sheet receives the hands.

| Tab | One row per | What's in it |
|---|---|---|
| **Hands** | hand | time, player id and optional name, table and game, position, your cards, board, every street's actions in bb, pot, your result in bb and $, showdown, winner, shown cards, how many of your decisions were graded, mistakes, bb lost to mistakes, the worst mistake, think time, the opponents |
| **Sessions** | finished day or tournament | result, finish, place and prize, hands played, VPIP / PFR / 3-bet / went-to-showdown % |
| **Raw** | hand | the complete hand record as JSON (every player's hole cards and the bots' decision data), for analysis scripts |

Use the filter row on **Hands** to pick out one player, table or position; *Data > Pivot table* gives totals.

## One-time set-up (about 3 minutes)

1. Open [sheets.new](https://sheets.new) and name the sheet, for example *Poker Hand Tracker*.
2. Choose **Extensions > Apps Script**. Delete what's in the editor, paste all of [`Code.gs`](Code.gs), and save.
3. Choose `setup` in the function menu at the top and press **Run**. Allow access when Google asks: the
   script only gets access to this one spreadsheet. If you see "Google hasn't verified this app", choose
   *Advanced > Go to … (unsafe)*. It's your own script.
4. Choose **Deploy > New deployment**, click the gear, pick **Web app**, and set **Execute as: Me** and **Who has
   access: Anyone**. Press **Deploy** and copy the **Web app URL**, which ends in `/exec`.
5. Put that URL in `ENDPOINT` at the top of `js/tracker.js`, commit and push. Opening the URL in a browser
   should show `{"ok":true,"service":"poker-tracker",…}`.

**After you change `Code.gs`:** use **Deploy > Manage deployments > Edit > Version: New version** to keep the same URL.
A *New deployment* creates a new URL.

## Notes
- **Who can see it:** only you can open the sheet. "Anyone" in step 4 only lets the site add rows; nobody can read
  rows through the URL. The URL is public in the repo, so someone could send junk rows. If that ever happens, make a
  new deployment and update `ENDPOINT`.
- **Privacy:** players appear as a random install id. A name appears only if a player types one in Settings, and
  unticking *Share hand histories* in Settings stops all sending.
- **When rows arrive:** hands queue in the browser and are sent in batches, so rows show up a few seconds after a hand
  ends. Anything that fails to send (for example while offline) is retried on the next visit.
- **Limits:** a sheet holds 10 million cells. The Hands tab uses about 33 per hand, so it has room for hundreds of
  thousands of hands.
- **Analysis:** download the Raw tab (*File > Download > CSV*) and run `python3 sim/tracker_raw.py Raw.csv`. It
  writes `logs/tracker-hands.jsonl`, one full hand record per line.
