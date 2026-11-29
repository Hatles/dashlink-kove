// F1 : octets, UTF-8, messages JSON, cadres du port de contrôle, en-tête vidéo. Vecteurs : docs/KOVE-PROTOCOL.md.
import test from "node:test";
import assert from "node:assert/strict";
import { Rig } from "../helpers/rig.mjs";

const rig = new Rig();
const hex = (expr) => rig.eval(`hexOf(${expr})`);
const enc = (s) => hex(`utf8Encode(${JSON.stringify(s)})`);
const dec = (h) => rig.eval(`utf8Decode(new Uint8Array(${JSON.stringify([...Buffer.from(h, "hex")])}))`);

test("UTF-8 : encodage identique à celui de Node, de 1 à 4 octets", () => {
  for (const s of ["", "abc", "é", "℃", "日本語", "😀", "a😀b℃c", "\u0000\u007f\u0080߿ࠀ￿", "{\"k\":\"vé\"}"]) {
    assert.equal(enc(s), Buffer.from(s, "utf8").toString("hex"), JSON.stringify(s));
  }
});

test("UTF-8 : un demi-codet isolé devient U+FFFD", () => {
  assert.equal(enc("a\ud83d"), "61efbfbd");          // haut, en fin de chaîne
  assert.equal(enc("\ud83dz"), "efbfbd7a");          // haut, suivi d'autre chose
  assert.equal(enc("\ude00z"), "efbfbd7a");          // bas, seul
});

test("UTF-8 : décodage, aller-retour et tranches", () => {
  for (const s of ["", "abc", "é", "℃", "日本語", "😀", "a😀b℃c", "x".repeat(10_000) + "é"]) assert.equal(dec(Buffer.from(s, "utf8").toString("hex")), s);
  assert.equal(rig.eval("utf8Decode(utf8Encode('abcdef'), 2, 4)"), "cd");
});

test("UTF-8 : séquences invalides ou tronquées, sans jamais lever", () => {
  const F = "�";
  assert.equal(dec("80"), F);                 // continuation seule
  assert.equal(dec("c3"), F);                 // 2 octets, tronqué
  assert.equal(dec("c080"), F + F);           // forme trop longue
  assert.equal(dec("e282"), F + F);           // 3 octets, tronqué
  assert.equal(dec("e08080"), F + F + F);     // trop longue sur 3 octets
  assert.equal(dec("eda080"), F + F + F);     // demi-codet encodé
  assert.equal(dec("f09f98"), F + F + F);     // 4 octets, tronqué
  assert.equal(dec("f0808080"), F + F + F + F); // trop longue sur 4 octets
  assert.equal(dec("f4908080"), F + F + F + F); // au-delà de U+10FFFF
  assert.equal(dec("f8"), F);                 // octet de tête impossible
  assert.equal(dec("41ff42"), "A" + F + "B");
});

test("hexOf et bytesAt", () => {
  assert.equal(hex("new Uint8Array([0, 1, 0xab, 0xff])"), "0001abff");
  assert.equal(rig.eval("bytesAt(new Uint8Array([1,2,3,4]), 1, [2,3])"), true);
  assert.equal(rig.eval("bytesAt(new Uint8Array([1,2,3,4]), 1, [2,4])"), false);
  assert.equal(rig.eval("bytesAt(new Uint8Array([1,2,3,4]), 3, [4,5])"), false);
  assert.equal(rig.eval("bytesAt(new Uint8Array([1,2,3,4]), -1, [1])"), false);
});

test("messages JSON : texte exact, clés dans l'ordre du protocole", () => {
  const text = (expr) => rig.eval(`utf8Decode(jsonBytes(${expr}))`);
  assert.equal(text("MSG.pairInfo()"), '{"msg_id":27,"func":"PAIR","act":"get_pairinfo"}');
  assert.equal(text("MSG.version()"), '{"msg_id":13}');
  assert.equal(text("MSG.language(2)"), '{"msg_id":25,"msg_type":18,"msg_source":2,"language":2}');
  assert.equal(text("MSG.clock('2026-10-24 10:00:00', -1)"), '{"msg_id":11,"time":"2026-10-24 10:00:00","tag":-1}');
  assert.equal(text("MSG.heartbeat()"), '{"msg_id":25,"msg_type":24,"msg_source":2,"status":1}');
  assert.equal(text("MSG.mirror(true)"), '{"msg_id":25,"msg_type":23,"msg_source":2,"status":1}');
  assert.equal(text("MSG.mirror(false)"), '{"msg_id":25,"msg_type":23,"msg_source":2,"status":0}');
  assert.equal(text("MSG.dvr(true)"), '{"msg_id":25,"msg_type":21,"msg_source":2,"status":1}');
  assert.equal(text("MSG.dvr(false)"), '{"msg_id":25,"msg_type":21,"msg_source":2,"status":0}');
  assert.equal(text("MSG.tucGet()"), '{"msg_id":27,"func":"TUC","act":"GET"}');
  assert.equal(text("MSG.carInfo()"), '{"msg_id":27,"func":"CAR_INFO","act":"get_car_info"}');
  assert.equal(text("MSG.telemetry(3)"), '{"msg_id":10,"item":3}');
  assert.equal(text("MSG.insideNavi(2)"), '{"msg_id":27,"func":"INSIDENAVI","query":2}');
});

test("heure : yyyy-MM-dd HH:mm:ss, avec les zéros", () => {
  assert.equal(rig.eval("formatTime(new Date(2026, 0, 5, 7, 8, 9))"), "2026-01-05 07:08:09");
  assert.equal(rig.eval("formatTime(new Date(2026, 11, 31, 23, 59, 59))"), "2026-12-31 23:59:59");
});

test("version de l'écran : champs de la chaîne UC=…_SV=…", () => {
  const v = rig.json("parseVersion('UC=202502171551189951_DA=260228_FL=01_SV=2.0.4_TUC=0123456789abcdef_CV=1CQKY60FAC920241501_250414_2.0.1')");
  assert.deepEqual(v, { uc: "202502171551189951", da: "260228", fl: "01", sv: "2.0.4", tuc: "0123456789abcdef" });
  assert.deepEqual(rig.json("parseVersion('rien')"), { uc: null, da: null, fl: null, sv: null, tuc: null });
});

test("cadre JSON du port 17818 : TUC GET (45 octets) et INSIDENAVI (50 octets)", () => {
  assert.equal(hex("framedJson(MSG.tucGet())"),
    "eefd000000267b226d73675f6964223a32372c2266756e63223a22545543222c22616374223a22474554227dff");
  assert.equal(hex("framedJson(MSG.insideNavi(2))"),
    "eefd0000002b7b226d73675f6964223a32372c2266756e63223a22494e534944454e415649222c227175657279223a327dff");
  assert.equal(hex("framedJson(MSG.insideNavi(1))"),
    "eefd0000002b7b226d73675f6964223a32372c2266756e63223a22494e534944454e415649222c227175657279223a317dff");
  assert.equal(rig.eval("framedJson(MSG.tucGet()).length"), 45);
  assert.equal(rig.eval("framedJson(MSG.insideNavi(1)).length"), 50);   // la doc dit 46 (0x27) : erreur de décompte, le JSON fait 43 octets
});

test("battement et paquets d'activation", () => {
  assert.equal(hex("HEARTBEAT"), "020100000000");
  const p = rig.json("activationPackets().map(hexOf)");
  assert.equal(p.length, 5);
  assert.equal(p[0], "010100000000");
  assert.equal(p[1], "01170000000400000002");
  assert.equal(p[2].length, 262 * 2);
  assert.equal(p[2], "011200000100" + Buffer.from("yahoo@yahoo.com").toString("hex") + "00".repeat(241));
  assert.equal(p[3], "010e00000000");
  assert.equal(p[4], "011100000000");
});

test("en-tête vidéo de 69 octets", () => {
  const h = hex("videoHeader(600, 1024)");
  assert.equal(h.length, 69 * 2);
  assert.equal(h, "616e64726f6964" + "00".repeat(58) + "02580400");
  assert.equal(hex("videoHeader(1024, 600)").slice(-8), "04000258");
});
