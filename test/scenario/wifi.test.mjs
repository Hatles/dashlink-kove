// F11 et F12 : écoutes TCP, port de contrôle 17818, vidéo 15456, battement 15457. Sur src/ et sur module/moto.js.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { Rig, TARGETS } from "../helpers/rig.mjs";

const HB = "020100000000";
const TUC_GET = "eefd000000267b226d73675f6964223a32372c2266756e63223a22545543222c22616374223a22474554227dff";
const NAVI = (q) => "eefd0000002b" + Buffer.from(`{"msg_id":27,"func":"INSIDENAVI","query":${q}}`).toString("hex") + "ff";
const ACTIVATION = "010100000000" + "01170000000400000002" + "011200000100" + Buffer.from("yahoo@yahoo.com").toString("hex") + "00".repeat(241)
  + "010e00000000" + "011100000000" + NAVI(2) + NAVI(1);
const framed = (o) => { const p = Buffer.from(JSON.stringify(o)); const h = Buffer.from([0xee, 0xfd, 0, 0, p.length >> 8, p.length & 255]); return Buffer.concat([h, p, Buffer.from([0xff])]); };
const MIRROR_ON = '{"msg_id":25,"msg_type":23,"msg_source":2,"status":1}';
const DVR_ON = '{"msg_id":25,"msg_type":21,"msg_source":2,"status":1}';
const PAIR_INFO = '{"msg_id":27,"func":"PAIR","act":"get_pairinfo"}';

for (const target of TARGETS) describe(`Wi-Fi (${target})`, () => {
  /** BLE relié et appairé, puis Wi-Fi rejoint : les trois écoutes sont ouvertes. */
  const joined = (o = {}) => { const rig = new Rig({ target, ...o }).start(); rig.advance(1000); return rig.network(true); };
  /** Poignée de main du port de contrôle faite (écran 2026 : il bat, on fait écho, on active). */
  const controlled = (o) => { const rig = joined(o).connect("ctl").tcp("ctl", HB); rig.advance(100); return rig; };
  /** Les trois ports ouverts, première image clé passée. */
  const projecting = (o) => { const rig = controlled(o).connect("beat").connect("vid"); rig.frame({ key: true }); return rig; };
  const seen = (rig) => rig.eval("globalThis.__seen = []; FEATURES.push({ onJson: (m) => __seen.push(m) })");

  test("avant le Wi-Fi : « Mirror ON » et « DVR ON » en BLE, aucune écoute", () => {
    const rig = new Rig({ target }).start();
    rig.advance(1000);
    const texts = rig.texts();
    assert.equal(texts.indexOf(DVR_ON), texts.indexOf(MIRROR_ON) + 1);
    assert.equal(rig.listening.size, 0);
    assert.deepEqual(rig.refused, []);
  });

  test("Wi-Fi rejoint : trois écoutes déclarées, et la projection est redemandée en BLE", () => {
    const rig = joined();
    assert.deepEqual([...rig.listening], [["ctl", 17818], ["vid", 15456], ["beat", 15457]]);
    const opens = rig.actions.filter((a) => a.type === "open" && a.server);
    assert.ok(opens.every((a) => a.kind === "tcp" && a.acceptTimeoutMs === 600_000));
    const before = rig.writes.length;
    rig.advance(1000);
    assert.deepEqual(rig.texts().slice(before - 1).filter((t) => [PAIR_INFO, MIRROR_ON, DVR_ON].includes(t)), [PAIR_INFO, MIRROR_ON, DVR_ON]);
    assert.deepEqual(rig.refused, []);
    assert.equal(rig.frames, null);
  });

  test("Wi-Fi rejoint avant l'appairage : écoutes ouvertes, « Mirror ON » part à l'appairage", () => {
    const rig = new Rig({ target, tft: { pairResult: null } }).start().network(true);
    assert.equal(rig.listening.size, 3);
    assert.ok(!rig.texts().includes(MIRROR_ON));
    rig.advance(4000);
    assert.equal(rig.texts().filter((t) => t === MIRROR_ON).length, 1);
  });

  test("module rechargé, Wi-Fi déjà rejoint : « start » porte l'adresse, les écoutes s'ouvrent sans attendre « network »", () => {
    const rig = new Rig({ target, cfg: { debug: true } });
    rig.broker.bike = { ...rig.bike, wifi: { address: "192.168.10.2", prefix: 24 }, gateway: "192.168.10.1" };
    rig.send({ type: "start", api: 2, permissions: [], bike: { bluetooth: true, address: "192.168.10.2", prefix: 24, gateway: "192.168.10.1", ssid: "CQKY_1a2b3c4d5" } });
    assert.equal(rig.listening.size, 3);
    assert.ok(rig.logs.some((l) => l.text.startsWith('start : {"bluetooth":true,"address":"192.168.10.2"')));
    assert.deepEqual(rig.refused, []);
  });

  test("projection éteinte : le Wi-Fi ne déclenche rien", () => {
    const rig = joined({ cfg: { projection: false } });
    assert.equal(rig.listening.size, 0);
    assert.ok(!rig.texts().includes(MIRROR_ON));
  });

  test("contrôle : TUC GET (45 octets) dès la connexion de l'écran", () => {
    const rig = joined().connect("ctl");
    assert.deepEqual(rig.hex("ctl"), [TUC_GET]);
    assert.ok(rig.logs.some((l) => /port de contrôle depuis 192\.168\.10\.1/.test(l.text)));
  });

  test("contrôle : battement renvoyé tel quel tout de suite, activation 100 ms après, une seule fois", () => {
    const rig = joined().connect("ctl").tcp("ctl", HB);
    assert.deepEqual(rig.hex("ctl"), [TUC_GET, HB]);
    rig.advance(99);
    assert.equal(rig.sent.length, 2);
    rig.advance(1);
    assert.deepEqual(rig.hex("ctl").slice(2), [ACTIVATION]);
    assert.equal(rig.sent.at(-1).data.length, 6 + 10 + 262 + 6 + 6 + 50 + 50);
    for (let i = 0; i < 5; i++) { rig.advance(1000); rig.tcp("ctl", HB); }
    assert.deepEqual(rig.hex("ctl").slice(3), [HB, HB, HB, HB, HB]);
    assert.deepEqual(rig.refused, []);
  });

  test("contrôle (écran 2024) : la réponse TUC encadrée déclenche l'activation", () => {
    const rig = joined().connect("ctl");
    seen(rig);
    rig.tcp("ctl", framed({ msg_id: 27, func: "TUC", act: "SEND", tuc: "0123456789abcdef", tucs: 1 }));
    rig.advance(100);
    assert.deepEqual(rig.hex("ctl"), [TUC_GET, ACTIVATION]);
    assert.deepEqual(rig.json("__seen"), [{ msg_id: 27, func: "TUC", act: "SEND", tuc: "0123456789abcdef", tucs: 1 }]);
  });

  test("contrôle : paquets collés, bruit, JSON brut, coupure à chaque octet", () => {
    const stream = Buffer.concat([
      Buffer.from("UC=202502171551189951_DA=260228\r\n"),              // chaîne de version brute : sautée
      Buffer.from(HB, "hex"),
      framed({ msg_id: 3, note: "} { \" ℃" }),
      Buffer.from('{"msg_id":10,"item":3,"s":"a}b\\"{"}'),                // JSON brut, accolades dans une chaîne
      Buffer.from(HB + HB, "hex"),
      Buffer.from([0xee, 0x00, 0xee, 0xfd, 0x7f, 0xff, 0xff, 0xff]),    // faux départs : EE seul, longueur absurde
      framed({ msg_id: 4 }),
    ]);
    const want = [{ msg_id: 3, note: "} { \" ℃" }, { msg_id: 10, item: 3, s: "a}b\"{" }, { msg_id: 4 }];
    for (const chunk of [0, 1, 7]) {
      const rig = joined().connect("ctl");
      seen(rig);
      rig.tcp("ctl", stream, chunk);
      assert.deepEqual(rig.json("__seen"), want, `découpe ${chunk}`);
      assert.equal(rig.hex("ctl").filter((h) => h === HB).length, 3, `découpe ${chunk}`);
      assert.equal(rig.eval("ctl.len"), 0);
    }
  });

  test("contrôle : une accolade perdue ne retient pas les battements qui suivent", () => {
    const rig = joined().connect("ctl").tcp("ctl", Buffer.concat([Buffer.from("x{y"), Buffer.from(HB + HB, "hex")]));
    assert.equal(rig.hex("ctl").filter((h) => h === HB).length, 2);
  });

  test("contrôle : cadre illisible compté, flux trop gros abandonné sans erreur", () => {
    const rig = joined().connect("ctl");
    rig.tcp("ctl", Buffer.concat([Buffer.from([0xee, 0xfd, 0, 0, 0, 3]), Buffer.from("{x}"), Buffer.from([0xff])]));
    assert.equal(rig.eval("ctl.bad"), 1);
    assert.equal(rig.eval("ctl.pending"), false);                       // pas un message valable : pas d'activation
    rig.tcp("ctl", Buffer.concat([Buffer.from('{"a":"'), Buffer.alloc(40_000, 0x61)]));
    rig.tcp("ctl", Buffer.alloc(40_000, 0x61));                         // dépasse le tampon : remis à zéro
    assert.equal(rig.eval("ctl.dropped"), 1);
    rig.tcp("ctl", Buffer.alloc(70_000, 0x20));                         // plus gros que le tampon lui-même
    rig.tcp("ctl", HB);
    assert.equal(rig.hex("ctl").filter((h) => h === HB).length, 1);
    assert.equal(rig.logs.filter((l) => l.level === "error").length, 0);
  });

  test("contrôle : octets reçus hors connexion ignorés", () => {
    const rig = joined();
    rig.tcp("ctl", HB);
    assert.equal(rig.sent.length, 0);
  });

  test("contrôle : reconnexion de l'écran, la poignée de main repart", () => {
    const rig = controlled();
    rig.hangup("ctl", { replaced: true }).connect("ctl");
    assert.equal(rig.hex("ctl").filter((h) => h === TUC_GET).length, 2);
    rig.tcp("ctl", HB).advance(100);
    assert.equal(rig.hex("ctl").filter((h) => h === ACTIVATION).length, 2);
    assert.equal(rig.listening.size, 3);
    assert.deepEqual(rig.refused, []);
  });

  test("contrôle : coupure pendant l'attente d'activation, rien n'est envoyé", () => {
    const rig = joined().connect("ctl").tcp("ctl", HB);
    rig.hangup("ctl");
    const sent = rig.sent.length;
    rig.advance(500);
    assert.equal(rig.sent.length, sent);
    assert.ok(!rig.timers.has("act"));
  });

  test("vidéo : en-tête de 69 octets d'abord, puis demande d'images 600 × 1024", () => {
    const rig = controlled().connect("vid");
    assert.deepEqual(rig.hex("vid"), ["616e64726f6964" + "00".repeat(58) + "02580400"]);
    assert.deepEqual({ w: rig.frames.width, h: rig.frames.height, fps: rig.frames.fps, f: rig.frames.format }, { w: 600, h: 1024, fps: 10, f: "h264" });
    assert.deepEqual(rig.status, { t: 1100, connected: true, text: "Écran Kove : guidage affiché" });
    assert.deepEqual(rig.refused, []);
  });

  test("vidéo : dalle paysage du 450 Rally par réglage, sans bandeaux ni débit", () => {
    const rig = controlled({ cfg: { width: 1024, height: 600, fps: 10, insets: { top: 0, bottom: 0, left: 0, right: 0 } } }).connect("vid");
    assert.equal(rig.hex("vid")[0].slice(-8), "04000258");
    assert.deepEqual({ w: rig.frames.width, h: rig.frames.height, fps: rig.frames.fps }, { w: 1024, h: 600, fps: 10 });
    assert.equal(rig.frames.insets, undefined);
    assert.equal(rig.frames.bitrate, undefined);
    assert.deepEqual(rig.refused, []);
  });

  test("vidéo : bandeaux de la 800X (115 px en haut, 91 px en bas) laissés à DashLink, en-tête inchangé", () => {
    const rig = controlled().connect("vid");
    assert.deepEqual(rig.frames.insets, { top: 115, bottom: 91, left: 0, right: 0 });
    assert.equal(rig.frames.bitrate, undefined);                 // débit choisi par DashLink selon la taille
    assert.equal(rig.hex("vid")[0].slice(-8), "02580400");       // l'en-tête annonce toujours la dalle entière
    assert.deepEqual(rig.refused, []);
  });

  test("vidéo : débit réglable", () => {
    const rig = controlled({ cfg: { bitrate: 3_000_000 } }).connect("vid");
    assert.equal(rig.frames.bitrate, 3_000_000);
    assert.deepEqual(rig.refused, []);
  });

  test("vidéo : rien avant la première image clé, puis chaque image telle quelle", () => {
    const rig = controlled().connect("vid");
    rig.frame({ key: false, fill: 1 }).frame({ key: false, fill: 2 });
    assert.equal(rig.hex("vid").length, 1);
    assert.equal(rig.eval("video.skipped"), 2);
    rig.frame({ key: true, size: 5000, fill: 0x67 }).frame({ key: false, size: 800, fill: 0x41 });
    const sent = rig.sent.filter((s) => s.channel === "vid").slice(1);
    assert.deepEqual(sent.map((s) => s.data.length), [5000, 800]);
    assert.ok(sent[0].data.equals(Buffer.alloc(5000, 0x67)) && sent[1].data.equals(Buffer.alloc(800, 0x41)));
  });

  test("vidéo : image de plus de 65 507 octets découpée, octets identiques, rien au milieu", () => {
    const rig = controlled().connect("vid");
    rig.frame({ key: true, pts: 0 });
    const before = rig.sent.length;
    const big = Buffer.alloc(150_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 255;
    rig.send({ type: "frame", format: "h264", width: 600, height: 1024, key: false, pts: 5_000_000, data64: big.toString("base64") });
    const parts = rig.sent.slice(before);
    assert.deepEqual(parts.map((s) => s.data.length), [65_507, 65_507, 18_986, 6]);   // l'image entière, puis le battement
    assert.ok(Buffer.concat(parts.slice(0, 3).map((s) => s.data)).equals(big));
    assert.equal(parts[3].data.toString("hex"), HB);
    assert.deepEqual(rig.refused, []);
  });

  test("vidéo : battement accroché aux images toutes les 2 s, sans minuterie de plus", () => {
    const rig = controlled().connect("vid");
    const before = rig.sent.length;
    for (let i = 0; i <= 150; i++) rig.frame({ key: i === 0, pts: Math.round(i * 33_333.3), size: 100 });   // 5 s à 30 images/s
    const vid = rig.sent.slice(before);
    const beats = vid.map((s, i) => (s.data.length === 6 ? i : -1)).filter((i) => i >= 0);
    assert.equal(beats.length, 2);                                // à 2 s et à 4 s
    assert.equal(vid.length, 151 + 2);
    rig.advance(1000);                                            // la file BLE se vide
    assert.deepEqual(rig.timerIds(), ["hb", "wf"]);
  });

  test("vidéo : image fixe (aucune image), le battement de secours passe par la minuterie", () => {
    const rig = projecting();
    const before = rig.sent.length;
    rig.advance(6000);
    const vid = rig.sent.slice(before).filter((s) => s.channel === "vid");
    assert.deepEqual(vid.map((s) => s.data.toString("hex")), [HB, HB]);    // le premier tour de 2 s est couvert par l'ouverture
    assert.deepEqual(vid.map((s) => s.t - rig.sent[before - 1].t), [4000, 6000]);
  });

  test("vidéo : les images hors session ou d'un autre format sont ignorées", () => {
    const rig = controlled();
    rig.frame({ key: true });
    assert.equal(rig.hex("vid").length, 0);
    rig.connect("vid").frame({ key: true, format: "jpeg" });
    assert.equal(rig.hex("vid").length, 1);
  });

  test("battement dédié : toutes les 200 ms tant que l'écran est sur 15457, plus rien après", () => {
    const rig = controlled().connect("beat");
    rig.advance(2000);
    const beats = rig.sent.filter((s) => s.channel === "beat");
    assert.equal(beats.length, 10);
    assert.ok(beats.every((s) => s.data.toString("hex") === HB));
    assert.deepEqual(beats.map((s) => s.t).slice(0, 3), [1300, 1500, 1700]);
    rig.hangup("beat", { replaced: true });
    assert.ok(!rig.timers.has("wf"));
    rig.send({ type: "timer", id: "wf" });                       // minuterie déjà partie : sans effet
    rig.advance(2000);
    assert.equal(rig.sent.filter((s) => s.channel === "beat").length, 10);
    rig.connect("beat").advance(1000);
    assert.equal(rig.sent.filter((s) => s.channel === "beat").length, 15);
  });

  test("coupure vidéo : images arrêtées, écoute rouverte dans le même lot, projection relancée en BLE après 2 s", () => {
    const rig = projecting();
    rig.advance(1000);                                           // la file BLE de la connexion est vidée
    const t = rig.now;
    rig.hangup("vid");
    assert.equal(rig.frames, null);
    assert.equal(rig.status.text, "Écran Kove connecté");
    const sent = rig.sent.length;
    rig.frame({ key: true });
    assert.equal(rig.sent.length, sent);
    // L'écran retente tout de suite : l'écoute doit déjà être là, sans attendre une minuterie.
    assert.equal(rig.listening.get("vid"), 15456);
    assert.equal(rig.now, t);
    assert.ok(!rig.timers.has("wl"));
    const before = rig.writes.length;
    rig.advance(2500);
    assert.deepEqual(rig.texts().slice(before).filter((t) => t !== '{"msg_id":25,"msg_type":24,"msg_source":2,"status":1}'), [PAIR_INFO, MIRROR_ON, DVR_ON]);
    // L'écran revient : nouvel en-tête, nouvelle demande d'images, attente d'une image clé.
    rig.connect("vid");
    assert.equal(rig.hex("vid").filter((h) => h.startsWith("616e64726f6964")).length, 2);
    assert.equal(rig.frames.fps, 10);
    assert.equal(rig.eval("video.needKey"), true);
    assert.deepEqual(rig.refused, []);
  });

  test("coupure vidéo : l'écran revient avant 2 s, la relance en BLE est annulée", () => {
    const rig = projecting();
    rig.advance(1000);
    rig.hangup("vid").hangup("beat");
    assert.ok(rig.timers.has("rk"));
    rig.advance(300);
    rig.connect("vid").connect("beat");
    assert.ok(!rig.timers.has("rk"));
    const before = rig.writes.length;
    rig.advance(4000);
    assert.ok(!rig.texts().slice(before).includes(MIRROR_ON));
    assert.equal(rig.status.text, "Écran Kove : guidage affiché");
    assert.deepEqual(rig.refused, []);
  });

  test("écoute sans écran dans le délai : rouverte", () => {
    const rig = joined();
    rig.hangup("ctl", { step: "accept", error: "délai" }).hangup("beat", { step: "accept" });
    assert.equal(rig.listening.size, 1);
    rig.advance(1000);
    assert.equal(rig.listening.size, 3);
    assert.equal(rig.actions.filter((a) => a.type === "timer" && a.id === "wl" && !a.cancel).length, 1);   // une seule minuterie pour les deux
    assert.ok(!rig.timers.has("rk"));
    assert.deepEqual(rig.refused, []);
  });

  test("Wi-Fi perdu : images arrêtées, minuteries rendues, puis tout repart au retour", () => {
    const rig = projecting();
    rig.hangup("ctl");                                           // une réouverture est en attente
    rig.network(false);
    assert.equal(rig.frames, null);
    assert.deepEqual(rig.timerIds().filter((id) => id !== "tx"), ["hb"]);
    assert.deepEqual(rig.json("wifi.lis"), { ctl: "closed", vid: "closed", beat: "closed" });
    const sent = rig.sent.length;
    rig.advance(5000);
    rig.send({ type: "timer", id: "wl" }, { type: "timer", id: "rk" }, { type: "timer", id: "act" });
    assert.equal(rig.sent.length, sent);
    assert.equal(rig.listening.size, 0);
    rig.network(true);
    assert.equal(rig.listening.size, 3);
    rig.connect("ctl");
    assert.equal(rig.hex("ctl").at(-1), TUC_GET);
    assert.deepEqual(rig.refused, []);
  });

  test("Wi-Fi perdu pendant une relance vidéo en attente : la relance est annulée", () => {
    const rig = projecting();
    rig.hangup("vid");
    assert.ok(rig.timers.has("rk"));
    rig.network(false);
    assert.ok(!rig.timers.has("rk") && !rig.timers.has("wl"));
  });

  test("écoute refusée faute de Wi-Fi : on attend le prochain « network »", () => {
    const rig = new Rig({ target }).start();
    rig.advance(1000);
    rig.send({ type: "network", joined: true });                 // DashLink annonce, mais le courtier n'a pas de Wi-Fi
    assert.equal(rig.refused.length, 3);
    assert.equal(rig.eval("wifi.joined"), false);
    assert.deepEqual(rig.json("wifi.lis"), { ctl: "closed", vid: "closed", beat: "closed" });
    rig.network(true);
    assert.equal(rig.listening.size, 3);
  });

  test("lien BLE perdu pendant la projection : la vidéo continue, l'état reste « guidage affiché »", () => {
    const rig = projecting();
    rig.tft.silent = true;
    rig.drop();
    assert.equal(rig.status.text, "Écran Kove : guidage affiché");
    const before = rig.sent.length;
    rig.frame({ size: 300 });
    assert.equal(rig.sent.length, before + 1);
    rig.hangup("vid");
    rig.advance(2500);                                           // relance BLE impossible : sans effet, sans erreur
    assert.equal(rig.logs.filter((l) => l.level === "error").length, 0);
  });

  test("autre liaison ouverte ou fermée : ignorée", () => {
    const rig = projecting();
    const n = rig.actions.length;
    rig.send({ type: "opened", channel: "x" }, { type: "closed", channel: "x" }, { type: "recv", channel: "vid", data64: "AAAA" });
    assert.equal(rig.actions.length, n);
  });

  test("consommation en projection : un envoi par image, deux minuteries, aucun journal", () => {
    const rig = projecting();
    rig.advance(1000);
    const a0 = rig.actions.length, l0 = rig.logs.length, s0 = rig.sent.length, t0 = rig.now;
    let frames = 0;
    for (let ms = 0; ms < 10_000; ms += 100) {                    // 10 s : 3 images toutes les 100 ms, un battement de contrôle par seconde
      rig.advance(100);
      for (let k = 0; k < 3; k++) { rig.frame({ pts: (rig.now - t0) * 1000 + k * 33_000, size: 2000 }); frames++; }
      if (ms % 1000 === 0) rig.tcp("ctl", HB);
    }
    const sent = rig.sent.slice(s0);
    const count = (ch) => sent.filter((s) => s.channel === ch).length;
    assert.equal(count("ctl"), 10);                               // les échos, rien d'autre
    assert.equal(count("beat"), 50);                              // 5 par seconde
    assert.ok(count("vid") >= frames && count("vid") <= frames + 6, "images + battements de 2 s");
    assert.deepEqual(rig.timerIds(), ["hb", "wf"]);
    assert.equal(rig.logs.length, l0);
    // Hors envois : seulement les écritures BLE du battement de 5 s.
    const other = rig.actions.slice(a0).filter((a) => a.type !== "send");
    assert.ok(other.every((a) => a.type === "bleWrite") && other.length <= 3);
    assert.deepEqual(rig.sandboxLogs, []);
    assert.deepEqual(rig.refused, []);
  });

  test("journal détaillé : images et débit réellement envoyés, toutes les 5 s", () => {
    const rig = projecting({ cfg: { debug: true } });
    rig.advance(3000);                                           // prochain battement BLE à t = 5 s
    for (let i = 0; i < 10; i++) rig.frame({ key: i === 0, size: 62_500 });
    rig.advance(1000);
    assert.ok(rig.logs.some((l) => /vidéo envoyée : 1[01] images dont [12] clés, 1[01]\d\d kbit\/s sur 5 s/.test(l.text)), rig.logs.map((l) => l.text).filter((t) => t.startsWith("vidéo")).join(" | "));
  });

  test("arrêt en projection : « Mirror OFF » en BLE, et rien d'autre (l'état « DVR » n'est jamais éteint)", () => {
    const rig = projecting();
    const w = rig.writes.length, s = rig.sent.length;
    rig.stop();
    assert.deepEqual(rig.texts().slice(w), ['{"msg_id":25,"msg_type":23,"msg_source":2,"status":0}']);
    assert.equal(rig.sent.length, s);
  });

  test("CFG.dvr éteint (essai) : « Mirror ON » seul, la projection s'ouvre quand même côté module", () => {
    const rig = new Rig({ target, cfg: { dvr: false } }).start();
    rig.advance(1000);
    rig.network(true).connect("ctl").connect("vid");
    assert.ok(rig.texts().includes(MIRROR_ON));
    assert.ok(!rig.texts().some((t) => t.includes('"msg_type":21')));
    assert.equal(rig.frames.fps, 10);
  });
});

// ---- tirages aléatoires sur le flux de contrôle ----------------------------------------------------------

function prng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test("fuzz contrôle : même résultat quelle que soit la découpe (graine fixe)", () => {
  const r = prng(Number(process.env.FUZZ_SEED ?? 17818));
  const cases = Number(process.env.FUZZ_CASES ?? 60);
  const words = ["a", "é", "℃", "}", "{", "\"", "\\", " ", "😀"];
  for (let n = 0; n < cases; n++) {
    const parts = [], want = [];
    let beats = 0;
    for (let k = 0, m = 2 + Math.floor(r() * 6); k < m; k++) {
      const kind = Math.floor(r() * 4);
      if (kind === 0) { parts.push(Buffer.from(HB, "hex")); beats++; }
      else if (kind === 3) parts.push(Buffer.from(Array.from({ length: Math.floor(r() * 12) }, () => { const c = Math.floor(r() * 256); return c === 0x02 || c === 0xee || c === 0x7b ? 0x20 : c; })));
      else {
        const o = { msg_id: k, s: Array.from({ length: Math.floor(r() * 8) }, () => words[Math.floor(r() * words.length)]).join("") };
        want.push(o);
        parts.push(kind === 1 ? framed(o) : Buffer.from(JSON.stringify(o)));
      }
    }
    const stream = Buffer.concat(parts);
    const rig = new Rig().start();
    rig.advance(1000);
    rig.network(true).connect("ctl");
    rig.eval("globalThis.__seen = []; FEATURES.push({ onJson: (m) => __seen.push(m) })");
    for (let at = 0; at < stream.length;) { const len = 1 + Math.floor(r() * 25); rig.tcp("ctl", stream.subarray(at, at + len)); at += len; }
    assert.deepEqual(rig.json("__seen"), want, `cas ${n}`);
    assert.equal(rig.hex("ctl").filter((h) => h === HB).length, beats, `cas ${n}`);
    assert.equal(rig.logs.filter((l) => l.level === "error").length, 0, `cas ${n}`);
  }
});

test("fuzz contrôle : octets quelconques, jamais d'erreur, tampon borné", () => {
  const r = prng(99);
  const rig = new Rig().start();
  rig.advance(1000);
  rig.network(true).connect("ctl");
  for (let n = 0; n < 200; n++) {
    rig.tcp("ctl", Buffer.from(Array.from({ length: 1 + Math.floor(r() * 300) }, () => (r() < 0.3 ? [0x02, 0x01, 0x00, 0xee, 0xfd, 0x7b, 0x7d, 0x22][Math.floor(r() * 8)] : Math.floor(r() * 256)))));
    assert.ok(rig.eval("ctl.len") <= 65_543);
  }
  assert.equal(rig.logs.filter((l) => l.level === "error").length, 0);
  assert.deepEqual(rig.refused, []);
});
