/* Cards, 169 starting-hand classes, 1326 combos, range-string parser.
   card = rank*4 + suit, rank 0..12 = 2..A, suit 0..3 = c d h s */
(function cardsModule(P) {
  'use strict';
  // source kept for the browser's solve worker (js/ai/compute.js builds it from these module functions)
  if (!Object.prototype.hasOwnProperty.call(P, 'SRC')) P.SRC = {};
  P.SRC.cards = cardsModule;
  var RANKS = '23456789TJQKA';
  var SUITS = 'cdhs';
  var SUIT_SYM = ['♣', '♦', '♥', '♠'];
  var RANK_NAMES = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
  var RANK_PLURAL = ['Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];

  function rankOf(c) { return c >> 2; }
  function suitOf(c) { return c & 3; }
  function cardStr(c) { return RANKS[c >> 2] + SUITS[c & 3]; }
  function parseCard(s) { return RANKS.indexOf(s[0].toUpperCase()) * 4 + SUITS.indexOf(s[1].toLowerCase()); }

  /* ---- 169 classes on a 13x13 grid, a/b = 0 for Ace .. 12 for Two.
     a==b pair, a<b suited (row a = high card), a>b offsuit (row a = low card) */
  var CLASS_LABEL = new Array(169);
  var CLASS_COMBOS = new Uint8Array(169);
  var CLASS_HI = new Int8Array(169), CLASS_LO = new Int8Array(169), CLASS_SUITED = new Int8Array(169), CLASS_PAIR = new Int8Array(169);
  for (var a = 0; a < 13; a++) for (var b = 0; b < 13; b++) {
    var idx = a * 13 + b;
    var hiR = 12 - Math.min(a, b), loR = 12 - Math.max(a, b);
    CLASS_HI[idx] = hiR; CLASS_LO[idx] = loR;
    if (a === b) { CLASS_LABEL[idx] = RANKS[hiR] + RANKS[hiR]; CLASS_COMBOS[idx] = 6; CLASS_PAIR[idx] = 1; }
    else if (a < b) { CLASS_LABEL[idx] = RANKS[hiR] + RANKS[loR] + 's'; CLASS_COMBOS[idx] = 4; CLASS_SUITED[idx] = 1; }
    else { CLASS_LABEL[idx] = RANKS[hiR] + RANKS[loR] + 'o'; CLASS_COMBOS[idx] = 12; }
  }
  function classIdx(hiR, loR, suited) {
    var a = 12 - hiR, b = 12 - loR;
    if (hiR === loR) return a * 13 + a;
    return suited ? a * 13 + b : b * 13 + a;
  }
  function classOf(c1, c2) {
    var r1 = c1 >> 2, r2 = c2 >> 2;
    var hi = r1 > r2 ? r1 : r2, lo = r1 > r2 ? r2 : r1;
    return classIdx(hi, lo, (c1 & 3) === (c2 & 3));
  }
  var LABEL_TO_CLASS = {};
  for (var i = 0; i < 169; i++) LABEL_TO_CLASS[CLASS_LABEL[i]] = i;

  /* ---- 1326 combos */
  var NCOMBO = 1326;
  var COMBO_A = new Uint8Array(NCOMBO), COMBO_B = new Uint8Array(NCOMBO), COMBO_CLASS = new Uint8Array(NCOMBO);
  var COMBO_INDEX = new Int16Array(52 * 52).fill(-1);
  var CLASS_COMBO_LIST = [];
  for (i = 0; i < 169; i++) CLASS_COMBO_LIST.push([]);
  var k = 0;
  for (var x = 0; x < 52; x++) for (var y = x + 1; y < 52; y++) {
    COMBO_A[k] = x; COMBO_B[k] = y; COMBO_CLASS[k] = classOf(x, y);
    COMBO_INDEX[x * 52 + y] = k; COMBO_INDEX[y * 52 + x] = k;
    CLASS_COMBO_LIST[COMBO_CLASS[k]].push(k);
    k++;
  }
  function comboIndex(c1, c2) { return COMBO_INDEX[c1 * 52 + c2]; }

  /* ---- range strings: "22+, A2s+, KTo+, T9s, 87s-54s, 99-66, AKo:0.5, Ax, Kxs" */
  function rIdx(ch) { return RANKS.indexOf(ch.toUpperCase()); }
  function parseRange(str) {
    var w = new Float32Array(169);
    if (!str) return w;
    var parts = str.split(',');
    for (var p = 0; p < parts.length; p++) {
      var tok = parts[p].trim();
      if (!tok) continue;
      var weight = 1;
      var ci = tok.indexOf(':');
      if (ci >= 0) { weight = parseFloat(tok.slice(ci + 1)); tok = tok.slice(0, ci); }
      var list = expandToken(tok);
      for (var q = 0; q < list.length; q++) w[list[q]] = Math.max(w[list[q]], weight);
    }
    return w;
  }
  function expandToken(tok) {
    var out = [], h, l, r;
    if (tok.indexOf('-') > 0) {
      var ab = tok.split('-');
      var A = ab[0], B = ab[1];
      if (A[0] === A[1]) { // pair range 99-66
        h = rIdx(A[0]); l = rIdx(B[0]);
        for (r = Math.min(h, l); r <= Math.max(h, l); r++) out.push(classIdx(r, r, false));
      } else { // K9s-K5s
        h = rIdx(A[0]); var suited = A[2] === 's';
        var k1 = rIdx(A[1]), k2 = rIdx(B[1]);
        for (r = Math.min(k1, k2); r <= Math.max(k1, k2); r++) out.push(classIdx(h, r, suited));
      }
      return out;
    }
    var plus = tok[tok.length - 1] === '+';
    if (plus) tok = tok.slice(0, -1);
    if (tok[1] === 'x' || tok[1] === 'X') { // Ax, Axs, Axo
      h = rIdx(tok[0]);
      for (r = 0; r < h; r++) {
        if (tok[2] !== 'o') out.push(classIdx(h, r, true));
        if (tok[2] !== 's') out.push(classIdx(h, r, false));
      }
      return out;
    }
    if (tok[0] === tok[1]) {
      h = rIdx(tok[0]);
      if (plus) { for (r = h; r <= 12; r++) out.push(classIdx(r, r, false)); }
      else out.push(classIdx(h, h, false));
      return out;
    }
    h = rIdx(tok[0]); l = rIdx(tok[1]);
    var kinds = tok[2] === 's' ? [true] : tok[2] === 'o' ? [false] : [true, false];
    for (var kk = 0; kk < kinds.length; kk++) {
      if (plus) { for (r = l; r < h; r++) out.push(classIdx(h, r, kinds[kk])); }
      else out.push(classIdx(h, l, kinds[kk]));
    }
    return out;
  }

  /* fraction of all 1326 combos covered by a class-weight vector */
  function rangePct(w) {
    var s = 0;
    for (var i = 0; i < 169; i++) s += w[i] * CLASS_COMBOS[i];
    return s / 1326;
  }

  function freshDeck() { var d = []; for (var i = 0; i < 52; i++) d.push(i); return d; }

  P.Cards = {
    RANKS: RANKS, SUITS: SUITS, SUIT_SYM: SUIT_SYM, RANK_NAMES: RANK_NAMES, RANK_PLURAL: RANK_PLURAL,
    rankOf: rankOf, suitOf: suitOf, cardStr: cardStr, parseCard: parseCard,
    CLASS_LABEL: CLASS_LABEL, CLASS_COMBOS: CLASS_COMBOS, CLASS_HI: CLASS_HI, CLASS_LO: CLASS_LO,
    CLASS_SUITED: CLASS_SUITED, CLASS_PAIR: CLASS_PAIR, LABEL_TO_CLASS: LABEL_TO_CLASS,
    classIdx: classIdx, classOf: classOf,
    NCOMBO: NCOMBO, COMBO_A: COMBO_A, COMBO_B: COMBO_B, COMBO_CLASS: COMBO_CLASS,
    CLASS_COMBO_LIST: CLASS_COMBO_LIST, comboIndex: comboIndex,
    parseRange: parseRange, rangePct: rangePct, freshDeck: freshDeck
  };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
