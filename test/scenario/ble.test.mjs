// F2 et F3 : lien BLE et session, face à un faux écran. Chaque scénario tourne sur src/ et sur module/moto.js.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { Rig, ready, TARGETS, SVC, WRITE, NOTIFY } from "../helpers/rig.mjs";

const INIT = [
  '{"msg_id":27,"func":"PAIR","act":"get_pairinfo"}',
  '{"msg_id":13}',
  '{"msg_id":25,"msg_type":18,"msg_source":2,"language":2}',
];
const CLOCK = /^\{"msg_id":11,"time":"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d","tag":-1\}$/;
const HB = '{"msg_id":25,"msg_type":24,"msg_source":2,"status":1}';
const MIRROR_ON = '{"msg_id":25,"msg_type":23,"msg_source":2,"status":1}';
const DVR_ON = '{"msg_id":25,"msg_type":21,"msg_source":2,"status":1}';
const ALT = "0000e0ff-4017-d293-8e48-14fe2e4da212";

for (const target of TARGETS) describe(`BLE (${target})`, () => {
  // Bluetooth seul : la projection (Wi-Fi) a ses propres scénarios dans wifi.test.mjs.
  const opt = (o = {}) => ({ target, cfg: { projection: false }, ...o });

  test("ouverture : MTU 512, priorité équilibrée, notifications sur FFE2", () => {
    const rig = new Rig(opt()).start();
    const open = rig.actions.find((a) => a.type === "open");
    assert.deepEqual({ channel: open.channel, kind: open.kind }, { channel: "ble", kind: "ble" });
    const sub = rig.actions.find((a) => a.type === "bleNotify");
    assert.deepEqual({ service: sub.service, characteristic: sub.characteristic, on: sub.on }, { service: SVC, characteristic: NOTIFY, on: true });
    assert.equal(rig.eval("link.state"), "ready");
    assert.equal(rig.eval("link.mtu"), 512);
    assert.deepEqual(rig.refused, []);
  });

  test("l'ouverture demandée au courtier porte mtu 512 et priority balanced", () => {
    const rig = new Rig(opt({ tft: { silent: true } }));
    const actions = rig.box.dispatch([{ type: "start", api: 2, permissions: [], bike: { bluetooth: true } }]);
    assert.deepEqual(actions.find((a) => a.type === "open"), { type: "open", channel: "ble", kind: "ble", mtu: 512, priority: "balanced" });
  });

  test("initialisation : 4 messages dans l'ordre, 150 ms d'écart, sans réponse d'écriture", () => {
    const rig = ready(opt());
    const texts = rig.texts();
    assert.deepEqual(texts.slice(0, 3), INIT);
    assert.match(texts[3], CLOCK);
    assert.deepEqual(rig.writes.slice(0, 4).map((w) => w.t), [0, 150, 300, 450]);
    for (const w of rig.writes) assert.deepEqual({ s: w.service, c: w.characteristic, r: w.response }, { s: SVC, c: WRITE, r: false });
    assert.deepEqual(rig.status, { t: 0, connected: true, text: "Écran Kove connecté" });
    assert.deepEqual(rig.refused, []);
  });

  test("battement toutes les 5 s, et rien d'autre", () => {
    const rig = ready(opt());
    rig.advance(20_000);
    const hb = rig.writes.filter((w) => w.text === HB);
    assert.deepEqual(hb.map((w) => w.t), [5000, 10_000, 15_000, 20_000]);
    assert.equal(rig.writes.length, 4 + 4);
  });

  test("sans Bluetooth choisi : aucun essai, un message clair", () => {
    const rig = new Rig(opt({ bike: { bluetooth: null } })).start();
    assert.equal(rig.opens, 0);
    assert.equal(rig.status.connected, false);
    assert.match(rig.status.text, /Choisis l'écran Kove/);
    assert.deepEqual(rig.timerIds(), []);
  });

  test("service de rechange : le premier connu qui porte FFE1 et FFE2", () => {
    const rig = ready(opt({ tft: { services: [
      { uuid: "00001800-0000-1000-8000-00805f9b34fb", characteristics: [] },
      { uuid: SVC, characteristics: [WRITE] },                       // incomplet : écarté
      { uuid: ALT.toUpperCase(), characteristics: [WRITE.toUpperCase(), NOTIFY] },
    ] } }));
    assert.equal(rig.eval("link.service"), ALT);
    assert.equal(rig.writes[0].service, ALT);
    assert.deepEqual(rig.refused, []);
  });

  test("aucun service Kove : fermeture, journal, nouvel essai plus tard", () => {
    const rig = new Rig(opt({ tft: { services: [{ uuid: "0000180a-0000-1000-8000-00805f9b34fb", characteristics: [] }] } })).start();
    assert.equal(rig.closes, 1);
    assert.equal(rig.eval("link.state"), "waiting");
    assert.ok(rig.logs.some((l) => l.level === "error" && /aucun service Kove/.test(l.text)));
    assert.deepEqual(rig.timerIds(), ["rc"]);
    assert.equal(rig.writes.length, 0);
  });

  test("notifications refusées : pas d'initialisation, nouvel essai", () => {
    const rig = new Rig(opt({ tft: { notifyStatus: 133 } })).start();
    assert.equal(rig.writes.length, 0);
    assert.equal(rig.closes, 1);
    assert.equal(rig.status.connected, false);
    assert.deepEqual(rig.timerIds(), ["rc"]);
  });

  test("MTU 23 : les messages longs partent en morceaux de 20 octets, dans l'ordre", () => {
    const rig = new Rig(opt({ tft: { mtu: 23 } })).start();
    rig.advance(5000);
    assert.ok(rig.writes.every((w) => w.data.length <= 20));
    const all = Buffer.concat(rig.writes.map((w) => w.data)).toString("utf8");
    assert.ok(all.startsWith(INIT.join("")));
    assert.match(all.slice(INIT.join("").length), /^\{"msg_id":11,"time":"[^"]+","tag":-1\}/);
    for (let i = 1; i < rig.writes.length; i++) assert.ok(rig.writes[i].t - rig.writes[i - 1].t >= 150);
  });

  test("réception à MTU 23 : la validation d'appairage arrive en morceaux", () => {
    const rig = new Rig(opt({ tft: { pairResult: null } })).start();
    rig.notify({ msg_id: 27, func: "PAIR", act: "send_pairresult", result: 1 }, true, 20);
    assert.equal(rig.eval("session.pairedBy"), "screen");
  });

  test("appairage validé par l'écran : minuterie de repli annulée", () => {
    const rig = ready(opt());
    assert.equal(rig.eval("session.paired"), true);
    assert.equal(rig.eval("session.pairedBy"), "screen");
    assert.deepEqual(rig.timerIds(), ["hb"]);
  });

  test("écran muet : repli à 3 s, pas avant", () => {
    const rig = new Rig(opt({ tft: { pairResult: null } })).start();
    rig.advance(2900);
    assert.equal(rig.eval("session.paired"), false);
    rig.advance(200);
    assert.equal(rig.eval("session.pairedBy"), "fallback");
    // Une validation tardive ne change plus rien.
    rig.notify({ msg_id: 27, func: "PAIR", act: "send_pairresult", result: 1 });
    assert.equal(rig.eval("session.pairedBy"), "fallback");
    assert.deepEqual(rig.refused, []);
  });

  test("appairage refusé par l'écran : noté, puis repli", () => {
    const rig = new Rig(opt({ tft: { pairResult: 0 } })).start();
    assert.equal(rig.eval("session.paired"), false);
    assert.ok(rig.logs.some((l) => l.level === "warn" && /appairage refusé/.test(l.text)));
    rig.advance(3100);
    assert.equal(rig.eval("session.pairedBy"), "fallback");
  });

  test("projection éteinte (défaut) : ni « Mirror ON » ni « DVR ON »", () => {
    const rig = ready(opt());
    rig.advance(10_000);
    assert.ok(!rig.texts().includes(MIRROR_ON));
    assert.ok(!rig.texts().includes(DVR_ON));
  });

  test("projection allumée : « Mirror ON » puis « DVR ON » après l'appairage, éteints à l'arrêt", () => {
    const rig = new Rig(opt());
    rig.eval("CFG.projection = true");
    rig.start().advance(1000);
    const texts = rig.texts();
    assert.equal(texts.indexOf(DVR_ON), texts.indexOf(MIRROR_ON) + 1);
    assert.ok(texts.indexOf(MIRROR_ON) > 0);
    const before = rig.writes.length;
    rig.stop();
    assert.deepEqual(rig.texts().slice(before), [
      '{"msg_id":25,"msg_type":23,"msg_source":2,"status":0}',
      '{"msg_id":25,"msg_type":21,"msg_source":2,"status":0}',
    ]);
    assert.deepEqual(rig.refused, []);
  });

  test("arrêt sans projection : aucune écriture", () => {
    const rig = ready(opt());
    const before = rig.writes.length;
    rig.stop();
    assert.equal(rig.writes.length, before);
  });

  test("version de l'écran : lue une fois, notée au journal", () => {
    const rig = ready(opt());
    const v = { msg_id: 10, item: 6, version: "UC=1_DA=260228_FL=01_SV=2.0.4_TUC=0123456789abcdef_CV=x" };
    rig.notify(v).notify(v);
    assert.equal(rig.eval("session.version.sv"), "2.0.4");
    assert.equal(rig.logs.filter((l) => /système 2\.0\.4, build 260228/.test(l.text)).length, 1);
  });

  test("notification d'une autre caractéristique ou d'une autre liaison : ignorée", () => {
    const rig = new Rig(opt({ tft: { pairResult: null } })).start();
    const pair = Buffer.from('{"msg_id":27,"act":"send_pairresult","result":1}').toString("base64");
    rig.send({ type: "recv", channel: "ble", service: SVC, characteristic: WRITE, data64: pair });
    rig.send({ type: "recv", channel: "autre", data64: pair });
    assert.equal(rig.eval("session.paired"), false);
    // Sans caractéristique (rejeu du kit) : prise.
    rig.send({ type: "recv", channel: "ble", data64: pair });
    assert.equal(rig.eval("session.paired"), true);
  });

  test("écriture refusée : 3 réessais au plus, puis abandon sans bloquer la file", () => {
    const rig = new Rig(opt({ tft: { writeStatus: (n) => (n < 4 ? 133 : 0), pairResult: null } })).start();
    rig.advance(2000);
    const texts = rig.texts();
    assert.deepEqual(texts.slice(0, 4), [INIT[0], INIT[0], INIT[0], INIT[0]]);   // 1 envoi + 3 réessais
    assert.equal(texts[4], INIT[1]);
    assert.ok(rig.logs.some((l) => l.level === "warn" && /abandonnée après 3 réessais/.test(l.text)));
    for (let i = 1; i < rig.writes.length; i++) assert.ok(rig.writes[i].t - rig.writes[i - 1].t >= 150);
    assert.equal(rig.eval("txq.dropped"), 1);
  });

  test("une écriture refusée une fois est renvoyée avant la suite", () => {
    const rig = new Rig(opt({ tft: { writeStatus: (n) => (n === 1 ? 1 : 0) } })).start();
    rig.advance(2000);
    assert.deepEqual(rig.texts().slice(0, 4), [INIT[0], INIT[1], INIT[1], INIT[2]]);
  });

  test("clé de fusion : un message en attente est remplacé, pas doublé", () => {
    const rig = ready(opt());
    rig.send({ type: "timer", id: "hb" }, { type: "timer", id: "hb" }, { type: "timer", id: "hb" });
    rig.advance(1000);
    assert.equal(rig.writes.filter((w) => w.text === HB).length, 2);   // un parti tout de suite, un seul en attente
  });

  test("cadence : écart de 150 ms tenu sans minuterie, même si l'horloge recule", () => {
    const rig = ready(opt());
    rig.advance(4000);                                   // t = 5000 : battement, écrit tout de suite
    assert.deepEqual(rig.timerIds(), ["hb"]);
    rig.now += 40;
    rig.send({ type: "timer", id: "hb" });               // 40 ms après : doit attendre 110 ms
    assert.equal(rig.timers.get("tx").due, rig.now + 110);
    rig.advance(110);
    assert.deepEqual(rig.writes.slice(-2).map((w) => w.t), [5000, 5150]);
    rig.now -= 3000;                                     // heure du téléphone reculée
    rig.send({ type: "timer", id: "hb" });
    assert.equal(rig.timers.get("tx").due, rig.now + 150);
  });

  test("file pleine : les messages en trop sont comptés, pas empilés", () => {
    const rig = ready(opt());
    rig.eval("(() => { out = []; for (let i = 0; i < 200; i++) txEnqueueJson({ n: i }); })()");
    assert.equal(rig.eval("txq.items.length") <= 64, true);
    assert.equal(rig.eval("txq.dropped") > 0, true);
  });

  test("perte du lien : tout est rangé, essais à 1, 2, 4, 8, 16, 16 s", () => {
    const rig = ready(opt({ tft: { silent: false } }));
    rig.tft.silent = true;                       // l'écran ne répond plus aux ouvertures
    rig.drop();
    assert.deepEqual(rig.status, { t: 1000, connected: false, text: "Écran Kove hors de portée, nouvel essai…" });
    assert.deepEqual(rig.timerIds(), ["rc"]);
    assert.equal(rig.eval("txq.items.length"), 0);
    const opened = [];
    for (let i = 0; i < 6; i++) {
      const before = rig.opens, t0 = rig.now;
      while (rig.opens === before) rig.advance(100);
      opened.push(rig.now - t0);
      rig.drop();
    }
    assert.deepEqual(opened, [1000, 2000, 4000, 8000, 16_000, 16_000]);
    assert.deepEqual(rig.refused, []);
  });

  test("reconnexion : l'initialisation repart, le délai revient à 1 s", () => {
    const rig = ready(opt());
    rig.drop();
    rig.advance(1000);
    assert.equal(rig.opens, 2);
    assert.equal(rig.eval("link.state"), "ready");
    rig.advance(1000);
    assert.equal(rig.texts().filter((t) => t === INIT[0]).length, 2);
    assert.equal(rig.eval("link.attempt"), 0);
    assert.equal(rig.status.connected, true);
  });

  test("un message coupé par la perte du lien ne pollue pas la session suivante", () => {
    const rig = new Rig(opt({ tft: { pairResult: null } })).start();
    rig.notify('{"msg_id":27,"act":"send_pai');
    rig.drop();
    rig.advance(1000);
    rig.notify({ msg_id: 27, act: "send_pairresult", result: 1 });
    assert.equal(rig.eval("session.pairedBy"), "screen");
  });

  test("ouverture refusée par DashLink : notée, nouvel essai programmé", () => {
    const rig = new Rig(opt());
    rig.broker.bike = { bluetooth: null };       // DashLink n'a plus d'appareil : il refusera « open »
    rig.start({ bluetooth: "x" });
    assert.equal(rig.refused.length, 1);
    assert.ok(rig.logs.some((l) => l.level === "warn" && /refusé par DashLink/.test(l.text)));
    assert.equal(rig.eval("link.state"), "waiting");
    assert.deepEqual(rig.timerIds(), ["rc"]);
  });

  test("événements hors sujet ou tardifs : sans effet, sans erreur", () => {
    const rig = ready(opt());
    const before = rig.actions.length;
    rig.send({ type: "opened", channel: "autre" }, { type: "closed", channel: "autre" }, { type: "ble", channel: "autre", op: "services", services: [] },
      { type: "ble", channel: "ble", op: "services", mtu: 23, services: [] }, { type: "ble", channel: "ble", op: "notify", status: 1 },
      { type: "ble", channel: "ble", op: "read", status: 0 }, { type: "timer", id: "rc" }, { type: "timer", id: "inconnue" },
      { type: "ride", bikeLinked: true }, { type: "network", joined: true }, { type: "inconnu" }, { type: "ble", channel: "ble", op: "write", status: 0 });
    assert.equal(rig.actions.length, before);
    assert.equal(rig.eval("link.state"), "ready");
    assert.equal(rig.eval("link.mtu"), 512);
    // Minuteries de session arrivées après la perte du lien.
    rig.tft.silent = true;
    rig.drop();
    rig.send({ type: "timer", id: "hb" }, { type: "timer", id: "pf" }, { type: "closed", channel: "ble" });
    assert.equal(rig.eval("session.paired"), false);
    assert.equal(rig.logs.filter((l) => l.level === "error").length, 0);
  });

  test("fonctionnalités enregistrées : appelées aux bons moments ; une erreur ne tue pas le pilote", () => {
    const rig = new Rig(opt({ tft: { pairResult: null } }));
    rig.eval(`globalThis.__seen = []; FEATURES.push({
      onReady: () => __seen.push('ready'), onPaired: () => __seen.push('paired'), onJson: (m) => __seen.push('json' + m.msg_id),
      onTick: (n) => __seen.push('tick' + n), onRide: (e) => __seen.push('ride'), onTimer: (id) => __seen.push('timer:' + id),
      onNetwork: (e) => __seen.push('net'), onClosed: () => __seen.push('closed'), onStop: () => __seen.push('stop') }, {});`);
    rig.send({ type: "ride", bikeLinked: true });            // avant le lien : pas transmis
    rig.start();
    rig.notify({ msg_id: 99 }).send({ type: "ride", bikeLinked: true }, { type: "timer", id: "perso" }, { type: "network", joined: true });
    rig.advance(5000);
    rig.drop().stop();
    assert.deepEqual(rig.json("__seen"), ["ready", "json99", "ride", "timer:perso", "net", "paired", "tick1", "closed", "stop"]);
    rig.eval("FEATURES.push({ onRide() { throw new Error('boum'); } })");
    rig.advance(1000);
    rig.send({ type: "ride", bikeLinked: true });
    assert.ok(rig.logs.some((l) => l.level === "error" && /erreur sur « ride » : boum/.test(l.text)));
    assert.equal(rig.eval("link.state"), "ready");
  });

  test("journal détaillé : seulement si CFG.debug", () => {
    const rig = ready(opt());
    rig.notify({ msg_id: 42 });
    assert.ok(!rig.logs.some((l) => l.text.startsWith("← ")));
    rig.eval("CFG.debug = true; out = []; dbg('essai')");
    rig.notify({ msg_id: 42 });
    assert.ok(rig.logs.some((l) => l.text === '← {"msg_id":42}'));
    rig.tft.writeStatus = () => 133;
    rig.advance(5000);
    assert.ok(rig.logs.some((l) => l.text === '→ {"msg_id":25,"msg_type":24,"msg_source":2,"status":1}'));
    assert.ok(rig.logs.some((l) => l.level === "warn" && /écriture BLE refusée \(code 133\), essai 1/.test(l.text)));
  });

  test("consommation : au repos, une seule minuterie et une écriture toutes les 5 s", () => {
    const rig = ready(opt());
    rig.advance(4000);
    const actions = rig.actions.length, dispatches = rig.dispatches, logs = rig.logs.length;
    rig.advance(60_000);
    assert.deepEqual(rig.timerIds(), ["hb"]);                          // « tx » n'est armée que file non vide
    assert.equal(rig.writes.filter((w) => w.t > 5000).length, 12);
    assert.equal(rig.logs.length, logs);                               // aucun journal en régime établi
    assert.ok(rig.dispatches - dispatches <= 12 * 2, "réveils du module : 2 par battement (minuterie, résultat d'écriture)");
    assert.ok(rig.actions.length - actions <= 12 * 2, "actions par minute");
    assert.deepEqual(rig.sandboxLogs, []);                             // jamais « lent »
    assert.deepEqual(rig.refused, []);
  });
});
