// F1 : réassemblage des messages JSON reçus en BLE, cas choisis puis tirages aléatoires à graine.
import test from "node:test";
import assert from "node:assert/strict";
import { Rig } from "../helpers/rig.mjs";

const rig = new Rig();
rig.eval(`globalThis.__feed = (chunks, max) => { const a = new JsonAssembler(max || 8192), got = [];
  for (const c of chunks) a.push(new Uint8Array(c), (o) => got.push(o));
  return JSON.stringify({ got, ok: a.ok, bad: a.bad, depth: a.depth, len: a.len }); }`);
/** Passe des morceaux (Buffer) dans un assembleur neuf. */
const feed = (chunks, max) => JSON.parse(rig.eval(`__feed(${JSON.stringify(chunks.map((c) => [...c]))}, ${max ?? 0})`));
const cut = (buf, n) => { const out = []; for (let i = 0; i < buf.length; i += n) out.push(buf.subarray(i, i + n)); return out; };
const B = (s) => Buffer.from(s, "utf8");

const PAIR = '{"msg_id":27,"func":"PAIR","act":"send_pairresult","result":1}';
const VERSION = '{"msg_id":10,"item":6,"version":"UC=1_DA=260228_SV=2.0.4","sysversion":"…"}';

test("un message entier (MTU 512)", () => {
  const r = feed([B(PAIR)]);
  assert.deepEqual(r.got, [JSON.parse(PAIR)]);
  assert.equal(r.ok, 1); assert.equal(r.bad, 0); assert.equal(r.len, 0);
});

test("morceaux de 20 octets (MTU 23), puis octet par octet", () => {
  assert.deepEqual(feed(cut(B(VERSION), 20)).got, [JSON.parse(VERSION)]);
  assert.deepEqual(feed(cut(B(VERSION), 1)).got, [JSON.parse(VERSION)]);
});

test("deux messages collés, et bruit entre les messages", () => {
  assert.deepEqual(feed([B(PAIR + VERSION)]).got, [JSON.parse(PAIR), JSON.parse(VERSION)]);
  assert.deepEqual(feed([B("UC=123\r\n" + PAIR + "\n}}] " + VERSION + "fin")]).got, [JSON.parse(PAIR), JSON.parse(VERSION)]);
});

test("accolades, guillemets et barres obliques dans les chaînes", () => {
  const tricky = { a: "}{", b: "\"}", c: "\\", d: "fin\\\"}", e: { f: ["{", "}"] }, g: "℃ 😀" };
  const s = JSON.stringify(tricky);
  assert.deepEqual(feed([B(s)]).got, [tricky]);
  assert.deepEqual(feed(cut(B(s), 3)).got, [tricky]);   // coupe au milieu des caractères de plusieurs octets
});

test("objet illisible : compté, et le message suivant passe", () => {
  const r = feed([B('{"a":}' + PAIR)]);
  assert.deepEqual(r.got, [JSON.parse(PAIR)]);
  assert.equal(r.bad, 1);
});

test("message trop long : abandonné sans bloquer la suite, tampon borné", () => {
  const big = JSON.stringify({ x: "y".repeat(500) });
  const r = feed(cut(B(big + PAIR), 20), 128);
  assert.deepEqual(r.got, [JSON.parse(PAIR)]);
  assert.equal(r.bad, 1);
});

test("message inachevé : rien n'est rendu, reset() repart de zéro", () => {
  const r = feed([B('{"msg_id":27,"func":"PA')]);
  assert.deepEqual(r.got, []);
  assert.equal(r.depth, 1);
  const after = rig.eval(`(() => { const a = new JsonAssembler(64), got = []; a.push(utf8Encode('{"a":"'), (o) => got.push(o)); a.reset();
    a.push(utf8Encode('{"b":2}'), (o) => got.push(o)); return JSON.stringify(got); })()`);
  assert.equal(after, '[{"b":2}]');
});

// ---- tirages aléatoires : mêmes messages quelle que soit la découpe, jamais d'erreur ----------------------

function prng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const ALPHABET = ["a", "é", "℃", "😀", "{", "}", "\"", "\\", " ", ":", ",", "[", "]", "\n", "0"];
function randomValue(r, depth) {
  const k = Math.floor(r() * (depth > 2 ? 3 : 5));
  if (k === 0) return Math.floor(r() * 1000) - 500;
  if (k === 1) return Array.from({ length: Math.floor(r() * 12) }, () => ALPHABET[Math.floor(r() * ALPHABET.length)]).join("");
  if (k === 2) return r() < 0.5;
  if (k === 3) return Array.from({ length: Math.floor(r() * 3) }, () => randomValue(r, depth + 1));
  return Object.fromEntries(Array.from({ length: Math.floor(r() * 3) }, (_, i) => ["k" + i, randomValue(r, depth + 1)]));
}
const NOISE = ["", "", "\r\n", "UC=202502171551_SV=2.0.4 ", "}", "]}\"", "\u0000ÿ"];

test("fuzz : découpe quelconque, même résultat (graine fixe)", () => {
  const cases = Number(process.env.FUZZ_CASES ?? 300);
  const r = prng(Number(process.env.FUZZ_SEED ?? 20261129));
  for (let n = 0; n < cases; n++) {
    const messages = Array.from({ length: 1 + Math.floor(r() * 4) }, () => ({ msg_id: Math.floor(r() * 30), v: randomValue(r, 0) }));
    let stream = Buffer.alloc(0);
    for (const m of messages) stream = Buffer.concat([stream, B(NOISE[Math.floor(r() * NOISE.length)]), B(JSON.stringify(m))]);
    const chunks = [];
    for (let at = 0; at < stream.length;) { const len = 1 + Math.floor(r() * 40); chunks.push(stream.subarray(at, at + len)); at += len; }
    const got = feed(chunks);
    assert.deepEqual(got.got, messages, `cas ${n}`);
    assert.equal(got.bad, 0, `cas ${n}`);
  }
});

test("fuzz : octets quelconques, jamais d'erreur ni de tampon qui déborde", () => {
  const r = prng(7);
  for (let n = 0; n < 50; n++) {
    const junk = Buffer.from(Array.from({ length: 400 }, () => (r() < 0.3 ? [0x7b, 0x7d, 0x22, 0x5c][Math.floor(r() * 4)] : Math.floor(r() * 256))));
    const got = feed(cut(junk, 1 + Math.floor(r() * 30)), 64);
    assert.ok(got.len <= 64, `cas ${n}`);
  }
});
