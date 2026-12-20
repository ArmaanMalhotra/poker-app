"""Turn the hand tracker's Raw tab (downloaded as CSV: File > Download > CSV) into one JSON hand record per line.
Usage: python3 sim/tracker_raw.py Raw.csv [out.jsonl]     (default out: logs/tracker-hands.jsonl, gitignored)
Each line: {"player", "session", "mode", "game", "grades", "hand": <Game.handRecord>, "received"}. Duplicate rows
(same player, session and hand) are kept once."""
import csv, json, os, sys

csv.field_size_limit(10**7)
if len(sys.argv) < 2:
    sys.exit(__doc__)
src = sys.argv[1]
here = os.path.dirname(os.path.abspath(__file__))
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(here, '..', 'logs', 'tracker-hands.jsonl')
seen, n, bad = set(), 0, 0
with open(src, newline='', encoding='utf-8') as f, open(out, 'w') as w:
    for row in csv.DictReader(f):
        try:
            d = json.loads(row['JSON'])
        except (ValueError, KeyError):
            bad += 1  # truncated (over 45k characters) or not a hand
            continue
        key = (row.get('Player'), row.get('Session'), row.get('Hand #'))
        if key in seen:
            continue
        seen.add(key)
        d['received'] = row.get('Received (UTC)')
        w.write(json.dumps(d) + '\n')
        n += 1
print(f'{n} hands written to {os.path.normpath(out)}' + (f', {bad} rows skipped (unreadable JSON)' if bad else ''))
