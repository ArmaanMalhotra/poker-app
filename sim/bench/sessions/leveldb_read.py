"""Read-only dump of Chrome localStorage entries for the practice-table app from a COPIED LevelDB directory.
Pure Python (SST tables + snappy + write-ahead log). Never point this at Chrome's live directory.
Usage: python3 -I leveldb_read.py <copied_leveldb_dir> <out_dir>
Writes <out_dir>/<origin-slug>__<key>__<seq>.json for every version of every pokerPractice.* key found."""
import os, sys, struct, re

def varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1; r |= (c & 0x7f) << s; s += 7
        if c < 0x80: return r, i

def unsnappy(b):
    n, i = varint(b, 0); out = bytearray()
    while i < len(b):
        t = b[i]; i += 1; k = t & 3
        if k == 0:
            ln = t >> 2
            if ln >= 60:
                nb = ln - 59; ln = int.from_bytes(b[i:i + nb], 'little'); i += nb
            ln += 1; out += b[i:i + ln]; i += ln; continue
        if k == 1: ln = ((t >> 2) & 7) + 4; off = ((t >> 5) << 8) | b[i]; i += 1
        elif k == 2: ln = (t >> 2) + 1; off = int.from_bytes(b[i:i + 2], 'little'); i += 2
        else: ln = (t >> 2) + 1; off = int.from_bytes(b[i:i + 4], 'little'); i += 4
        st = len(out) - off
        for j in range(ln): out.append(out[st + j])
    return bytes(out)

def block_entries(blk):
    nr = struct.unpack('<I', blk[-4:])[0]; end = len(blk) - 4 - 4 * nr; i = 0; last = b''
    while i < end:
        sh, i = varint(blk, i); ns, i = varint(blk, i); vl, i = varint(blk, i)
        key = last[:sh] + blk[i:i + ns]; i += ns; val = blk[i:i + vl]; i += vl; last = key
        yield key, val

def read_block(f, off, size):
    f.seek(off); data = f.read(size + 5); blk, typ = data[:size], data[size]
    return unsnappy(blk) if typ == 1 else blk

def sst(path):
    with open(path, 'rb') as f:
        f.seek(-48, 2); foot = f.read(48); i = 0
        _, i = varint(foot, i); _, i = varint(foot, i); io, i = varint(foot, i); isz, i = varint(foot, i)
        for _, h in block_entries(read_block(f, io, isz)):
            o, j = varint(h, 0); s, j = varint(h, j)
            for k, v in block_entries(read_block(f, o, s)):
                tag = int.from_bytes(k[-8:], 'little')
                yield k[:-8], tag >> 8, tag & 0xff, v

def wal(path):
    data = open(path, 'rb').read(); i = 0; rec = b''; recs = []
    while i + 7 <= len(data):
        if (len(data) - i) < 7: break
        ln, typ = struct.unpack('<H', data[i + 4:i + 6])[0], data[i + 6]
        if typ == 0 and ln == 0: i = (i // 32768 + 1) * 32768; continue
        frag = data[i + 7:i + 7 + ln]; i += 7 + ln
        if typ == 1: recs.append(frag)
        elif typ == 2: rec = frag
        elif typ == 3: rec += frag
        elif typ == 4: rec += frag; recs.append(rec); rec = b''
        if 32768 - (i % 32768) < 7: i = (i // 32768 + 1) * 32768
    for r in recs:
        seq = int.from_bytes(r[:8], 'little'); cnt = struct.unpack('<I', r[8:12])[0]; j = 12
        for n in range(cnt):
            t = r[j]; j += 1
            kl, j = varint(r, j); k = r[j:j + kl]; j += kl
            if t == 1:
                vl, j = varint(r, j); v = r[j:j + vl]; j += vl
            else: v = None
            yield k, seq + n, t, v

def decode(v):
    if v is None or not v: return None
    return v[1:].decode('latin-1') if v[0] == 1 else v[1:].decode('utf-16-le', 'replace')

def main(src, out):
    os.makedirs(out, exist_ok=True); n = 0
    for fn in sorted(os.listdir(src)):
        p = os.path.join(src, fn)
        if fn.endswith('.ldb'): it = sst(p)
        elif fn.endswith('.log') and fn[0].isdigit(): it = wal(p)
        else: continue
        try:
            for k, seq, t, v in it:
                if b'pokerPractice' not in k: continue
                kk = k.decode('latin-1', 'replace'); origin, _, name = kk.partition('\x00')
                name = name.lstrip('\x01').lstrip('\x00')
                slug = re.sub(r'[^A-Za-z0-9]+', '_', origin)[:60]
                val = decode(v) if t == 1 else None
                print(fn, slug, name, seq, 'put' if t == 1 else 'del', len(val or ''))
                if val:
                    open(os.path.join(out, f'{slug}__{name}__{seq}.json'), 'w').write(val); n += 1
        except Exception as e:
            print('error reading', fn, e)
    print(n, 'values written')

if __name__ == '__main__': main(sys.argv[1], sys.argv[2])
