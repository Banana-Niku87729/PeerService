// 広場の「ミニゲームの店」で遊ぶカードゲーム「カラーカード」のルール。
// 通信や時間切れの扱いは hub.js の「カラーカード」。ここは、渡されたゲームの状態を書き換えるだけ

export const CARD_COLORS = ["red", "blue", "green", "yellow"];
export const CARD_MIN = 2; // 始められる人数
export const CARD_MAX = 8; // 参加できる人数
const HAND_SIZE = 7;

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// 108枚。色ごとに 0が1枚、1〜9と記号が2枚ずつ、黒が8枚
function newDeck() {
  const deck = [];
  for (const color of CARD_COLORS) {
    deck.push({ color, value: "0" });
    for (const value of ["1", "2", "3", "4", "5", "6", "7", "8", "9", "skip", "reverse", "draw2"]) deck.push({ color, value }, { color, value });
  }
  for (let i = 0; i < 4; i++) deck.push({ color: "black", value: "wild" }, { color: "black", value: "draw4" });
  return shuffle(deck.map((card, id) => ({ id, ...card })));
}

// people: [{ u, name }]
export function newGame(people) {
  const deck = newDeck();
  const players = people.map(({ u, name }) => ({ u, name, hand: deck.splice(0, HAND_SIZE), misses: 0 }));
  // 最初の場のカードは、効果のない数字にする
  const [first] = deck.splice(deck.findIndex((c) => /^\d$/.test(c.value)), 1);
  return { players, deck, discard: [first], color: first.color, dir: 1, turn: 0, stack: 0, stackType: null, last: null, winner: null };
}

const topCard = (g) => g.discard[g.discard.length - 1];
const step = (g, n = 1) => (g.turn = (((g.turn + g.dir * n) % g.players.length) + g.players.length) % g.players.length);
export const turnPlayer = (g) => g.players[g.turn];

export function canPlay(g, card) {
  // +2には+2だけ、+4には+4だけ重ねられる
  if (g.stack) return card.value === g.stackType;
  return card.color === "black" || card.color === g.color || card.value === topCard(g).value;
}

// 出せなければ理由を返す(出せたら null)
export function playCard(g, u, id, color) {
  const me = turnPlayer(g);
  if (me.u !== u) return "あなたの番ではありません。";
  const card = me.hand.find((c) => c.id === id);
  if (!card) return "そのカードは持っていません。";
  if (!canPlay(g, card)) return g.stack ? `今は${g.stackType === "draw2" ? "+2" : "+4"}だけを重ねて出せます。` : "そのカードは出せません。";
  if (card.color === "black" && !CARD_COLORS.includes(color)) return "色を選んでください。";
  me.hand.splice(me.hand.indexOf(card), 1);
  me.misses = 0;
  g.discard.push(card);
  g.color = card.color === "black" ? color : card.color;
  g.last = { u, name: me.name, kind: "play", color: g.color, value: card.value };
  if (!me.hand.length) {
    g.winner = { u, name: me.name };
    return null;
  }
  if (card.value === "draw2" || card.value === "draw4") {
    g.stack += card.value === "draw2" ? 2 : 4;
    g.stackType = card.value;
  }
  if (card.value === "reverse") g.dir *= -1;
  // 2人のときのリバースは、スキップと同じ
  step(g, card.value === "skip" || (card.value === "reverse" && g.players.length === 2) ? 2 : 1);
  return null;
}

// 1枚(重ねられていれば、その枚数)引いて、次の人の番にする
export function drawCards(g, u, timeout = false) {
  const me = turnPlayer(g);
  if (me.u !== u) return "あなたの番ではありません。";
  let count = 0;
  for (const wanted = g.stack || 1; count < wanted; count++) {
    // 山札が尽きたら、場のいちばん上を残して、捨て札を混ぜて戻す
    if (!g.deck.length) g.deck = shuffle(g.discard.splice(0, g.discard.length - 1));
    if (!g.deck.length) break;
    me.hand.push(g.deck.pop());
  }
  me.misses = timeout ? me.misses + 1 : 0;
  g.stack = 0;
  g.stackType = null;
  g.last = { u, name: me.name, kind: timeout ? "timeout" : "draw", count };
  step(g);
  return null;
}

// 抜けた人の手札は山札に戻す。1人だけになったら、その人の勝ち
export function removePlayer(g, u) {
  const index = g.players.findIndex((p) => p.u === u);
  if (index < 0) return false;
  const [gone] = g.players.splice(index, 1);
  g.deck = shuffle([...g.deck, ...gone.hand]);
  g.last = { u, name: gone.name, kind: "leave" };
  if (g.players.length === 1) g.winner = { u: g.players[0].u, name: g.players[0].name, alone: true };
  if (g.players.length < 2) return true;
  if (index === g.turn) {
    // その人に向けて重ねられていた分は、なかったことにする
    g.stack = 0;
    g.stackType = null;
    if (g.dir < 0) g.turn--;
  } else if (index < g.turn) g.turn--;
  g.turn = (g.turn + g.players.length) % g.players.length;
  return true;
}

// uに見せる内容。ほかの人の手札と山札は、枚数だけ
export function gameView(g, u, nameOf = (p) => p.name) {
  const me = g.players.find((p) => p.u === u);
  const myTurn = !!me && turnPlayer(g) === me;
  return {
    players: g.players.map((p) => ({ name: nameOf(p), count: p.hand.length, me: p === me })),
    turn: g.turn,
    dir: g.dir,
    top: { color: g.color, value: topCard(g).value },
    stack: g.stack,
    deck: g.deck.length,
    last: g.last && { ...g.last, u: undefined, name: nameOf(g.last), me: g.last.u === u },
    hand: me ? me.hand.map((c) => ({ ...c, ok: myTurn && canPlay(g, c) })) : null,
    myTurn,
  };
}
