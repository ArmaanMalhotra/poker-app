/* M1 blueprint: bucket-table loading / lookup (tables from sim/blueprint/abs_build.js) and checkpoint I/O (jsc only). */
var BPTables = (function () {
  var P = Poker, C = P.Cards, A = P.BPAbs, NC = C.NCOMBO;
  function load(dir, noRiver) {
    var meta = JSON.parse(readFile(dir + '/meta.json'));
    function st(name) {
      var kb = readFile(dir + '/' + name + '.keys.bin', 'binary'), keys = new Int32Array(kb.buffer, kb.byteOffset, kb.byteLength >> 2);
      var bkt = readFile(dir + '/' + name + '.bkt.bin', 'binary'), idx = new Map();
      for (var i = 0; i < keys.length; i++) idx.set(keys[i], i);
      return { keys: keys, bkt: bkt, idx: idx };
    }
    var T = { meta: meta, nb: meta.nb, f: st('flop'), t: st('turn'), r: noRiver ? null : st('river') };
    var D = { nb: meta.nb, cF: Float32Array.from(meta.cF), cT: Float32Array.from(meta.cT), rEdges: Float32Array.from(meta.rEdges) };
    T.data = D;
    var sub = [0, 0, 0, 0, 0];
    /* bucket of combo k on the first n cards of board (offset bo in cards) for street table X */
    function look(X, cards, bo, n, k0, k1, out0, out1, s) {
      for (var j = 0; j < n; j++) sub[j] = cards[bo + j];
      var cn = A.canon(sub, n), r = X.idx.get(cn.key) * NC;
      out0[s] = X.bkt[r + A.mapCombo(k0, cn.perm)]; out1[s] = X.bkt[r + A.mapCombo(k1, cn.perm)];
    }
    /* buckets of two combos on every street of a 5-card board (cards[bo..bo+4]) into bk[player][street] */
    T.bucketsInto = function (cards, bo, k0, k1, bk) {
      bk[0][0] = C.COMBO_CLASS[k0]; bk[1][0] = C.COMBO_CLASS[k1];
      look(T.f, cards, bo, 3, k0, k1, bk[0], bk[1], 1);
      look(T.t, cards, bo, 4, k0, k1, bk[0], bk[1], 2);
      look(T.r, cards, bo, 5, k0, k1, bk[0], bk[1], 3);
    };
    /* buckets of every combo on a board of 3-5 cards from the tables (Int16Array, -1 = touches the board) */
    T.bucketsOf = function (board) {
      var n = board.length, X = n === 3 ? T.f : n === 4 ? T.t : T.r, cn = A.canon(board, n), r = X.idx.get(cn.key) * NC, out = new Int16Array(NC);
      for (var k = 0; k < NC; k++) { var v = X.bkt[r + A.mapCombo(k, cn.perm)]; out[k] = v === 255 ? -1 : v; }
      return out;
    };
    return T;
  }
  function saveCkpt(prefix, M, meta) {
    writeFile(prefix + '.R.bin', M.R.buffer); writeFile(prefix + '.S.bin', M.S.buffer); writeFile(prefix + '.json', JSON.stringify(meta));
  }
  function loadCkpt(prefix) {
    var r = readFile(prefix + '.R.bin', 'binary'), s = readFile(prefix + '.S.bin', 'binary');
    return { R: new Float32Array(r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength)), S: new Float32Array(s.buffer.slice(s.byteOffset, s.byteOffset + s.byteLength)), meta: JSON.parse(readFile(prefix + '.json')) };
  }
  return { load: load, saveCkpt: saveCkpt, loadCkpt: loadCkpt };
})();
