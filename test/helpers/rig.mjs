/**
 * Banc d'essai : le module tourne dans le bac à sable du kit (mêmes limites, mêmes conversions d'octets), ses
 * actions passent par le vrai Broker du kit (toute action refusée est notée), et un faux écran Kove répond.
 * L'horloge est virtuelle : `advance(ms)` exécute les minuteries dans l'ordre.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fragments } from "../../tools/build.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const KIT_DIR = path.resolve(process.env.DASHLINK_KIT ?? path.join(ROOT, "..", "dashlink-kit"));
export const KIT_CLI = path.join(KIT_DIR, "tools", "dashlink.mjs");
const kit = await import(pathToFileURL(KIT_CLI).href);

export const SVC = "0000e0ff-3c17-d293-8e48-14fe2e4da212";
export const WRITE = "0000ffe1-0000-1000-8000-00805f9b34fb";
export const NOTIFY = "0000ffe2-0000-1000-8000-00805f9b34fb";
export const TARGETS = ["src", "built"];

const manifestFiles = () => new Map([["manifest.json", fs.readFileSync(path.join(ROOT, "module", "manifest.json"))], ["moto.js", Buffer.from("")]]);

export class Rig {
  /**
   * @param {object} o
   * @param {"src"|"built"} [o.target]  fragments de src/ (couverture) ou module/moto.js construit
   * @param {object} [o.tft]            faux écran : services, mtu, notifyStatus, writeStatus(n), pairResult, silent
   * @param {object} [o.bike]           ce que DashLink a choisi : { bluetooth, wifi }
   */
  constructor({ target = "src", tft = {}, bike = { bluetooth: "00:11:22:33:44:55" }, cfg = {}, settings = null } = {}) {
    this.m = kit.manifestOf(manifestFiles());
    this.sandboxLogs = [];
    if (target === "built") {
      const file = path.join(ROOT, "module", "moto.js");
      this.box = new kit.Sandbox(fs.readFileSync(file, "utf8"), file, (l) => this.sandboxLogs.push(l));
    } else {
      this.box = new kit.Sandbox("", "vide.js", (l) => this.sandboxLogs.push(l));
      // Nom de fichier en URL file: : c'est ce qui rattache la couverture de Node aux fichiers de src/.
      for (const f of fragments()) vm.runInContext(f.code, this.box.ctx, { filename: pathToFileURL(f.file).href });
    }
    // Horloge virtuelle pour le module aussi (cadence des écritures BLE).
    vm.runInContext("globalThis.__now = 0; clock.now = () => globalThis.__now;", this.box.ctx);
    vm.runInContext(`Object.assign(CFG, ${JSON.stringify(cfg)})`, this.box.ctx);
    /** Réglages choisis par le motard ; null : DashLink sans réglages (les valeurs du code restent). */
    this.chosen = settings;
    this.bike = bike;
    this.broker = new kit.Broker(this.m, this.m.permissions, bike);
    this.tft = { services: [{ uuid: SVC, characteristics: [WRITE, NOTIFY] }], mtu: 512, notifyStatus: 0, writeStatus: () => 0, pairResult: 1, silent: false, ...tft };
    this.now = 0;
    this.timers = new Map();
    this.queue = [];
    this.actions = [];   // tout ce que DashLink a accepté, daté
    this.refused = [];
    this.writes = [];    // écritures BLE : { t, text, json, data }
    this.logs = [];
    this.statuses = [];
    this.opens = 0;
    this.closes = 0;
    this.dispatches = 0;
    this.writeCount = 0;
    this.listening = new Map();   // écoutes TCP : liaison → port
    this.sent = [];               // envois TCP : { t, channel, data }
    this.frames = null;           // dernière demande d'images, ou null
    this.framesLog = [];
    this.peerPort = 40000;
  }

  /** Envois TCP d'une liaison, en hexadécimal. */
  hex(channel) { return this.sent.filter((s) => s.channel === channel).map((s) => s.data.toString("hex")); }

  /** DashLink a rejoint (ou perdu) le Wi-Fi de la moto. */
  network(joined = true) {
    if (joined) {
      this.broker.bike = { ...this.bike, wifi: { address: "192.168.10.2", prefix: 24 }, gateway: "192.168.10.1" };
      return this.send({ type: "network", joined: true, address: "192.168.10.2", prefix: 24, broadcast: "192.168.10.255", gateway: "192.168.10.1", ssid: "CQKY_1a2b3c4d5" });
    }
    for (const ch of [...this.listening.keys()]) this.broker.closed(ch);
    this.listening.clear();
    this.broker.bike = { ...this.bike };
    return this.send({ type: "network", joined: false });
  }

  /** L'écran se connecte à une écoute. */
  connect(channel) {
    if (!this.listening.has(channel)) throw new Error("pas d'écoute sur " + channel);
    return this.send({ type: "opened", channel, host: "192.168.10.1", port: this.peerPort++ });
  }

  /** Octets de l'écran sur une liaison TCP (hexadécimal, texte ou Buffer), découpés par `chunk`. */
  tcp(channel, what, chunk = 0) {
    const data = Buffer.isBuffer(what) ? what : Buffer.from(what, "hex");
    const step = chunk > 0 ? chunk : Math.max(1, data.length);
    for (let at = 0; at < data.length; at += step) this.queue.push({ type: "recv", channel, host: "192.168.10.1", port: 0, data64: data.subarray(at, at + step).toString("base64") });
    this.flush();
    return this;
  }

  /** L'écran coupe une liaison TCP ; `replaced` : il s'est reconnecté, l'écoute reste. */
  hangup(channel, extra = {}) {
    if (!extra.replaced) { this.broker.closed(channel); this.listening.delete(channel); }
    return this.send({ type: "closed", channel, step: "read", ...extra });
  }

  /** Une image encodée par DashLink. */
  frame({ key = false, pts = this.now * 1000, size = 1200, fill = 0x41, format = "h264" } = {}) {
    const data = Buffer.alloc(size, fill);
    return this.send({ type: "frame", format, width: this.frames?.width ?? 0, height: this.frames?.height ?? 0, key, pts, data64: data.toString("base64") });
  }

  /** Évalue une expression dans le contexte du module (accès aux fonctions et à l'état internes). */
  eval(expr) { return vm.runInContext(expr, this.box.ctx); }
  json(expr) { return JSON.parse(this.eval(`JSON.stringify(${expr})`)); }

  get status() { return this.statuses.at(-1); }
  texts() { return this.writes.map((w) => w.text); }
  timerIds() { return [...this.timers.keys()].sort(); }

  send(...events) { this.queue.push(...events); this.flush(); return this; }

  flush(stopping = false) {
    while (this.queue.length) {
      const batch = this.queue.splice(0, 256);
      this.dispatches++;
      vm.runInContext(`globalThis.__now = ${this.now}`, this.box.ctx);
      const actions = this.box.dispatch(batch);
      const r = stopping ? this.broker.handleStop(actions, this.now) : this.broker.handle(actions, this.now);
      if (r.refused.length) { this.refused.push(...r.refused); this.queue.push({ type: "refused", reasons: r.refused }); }
      for (const a of r.ok) this.apply(a);
    }
  }

  apply(a) {
    this.actions.push({ t: this.now, ...a });
    switch (a.type) {
      case "open":
        if (a.server) { this.listening.set(a.channel, a.localPort); break; }
        this.opens++;
        if (this.tft.silent) break;
        this.queue.push({ type: "opened", channel: a.channel });
        this.queue.push({ type: "ble", channel: a.channel, op: "services", mtu: this.tft.mtu,
          services: this.tft.services.map((s) => ({ uuid: s.uuid, characteristics: s.characteristics.map((u) => ({ uuid: u, properties: ["read", "write", "writeNoResponse", "notify"], descriptors: [] })) })) });
        break;
      case "bleNotify":
        this.queue.push({ type: "ble", channel: a.channel, op: "notify", service: a.service, characteristic: a.characteristic, status: this.tft.notifyStatus });
        break;
      case "bleWrite": {
        const text = a.data.toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch { /* morceau d'un message plus long */ }
        const status = this.tft.writeStatus(this.writeCount++);
        this.writes.push({ t: this.now, text, json, data: a.data, service: a.service, characteristic: a.characteristic, response: a.response, status });
        this.queue.push({ type: "ble", channel: a.channel, op: "write", service: a.service, characteristic: a.characteristic, status });
        if (status === 0 && json?.act === "get_pairinfo" && this.tft.pairResult !== null) this.notify({ msg_id: 27, func: "PAIR", act: "send_pairresult", result: this.tft.pairResult }, false);
        break;
      }
      case "close": this.closes++; break;
      case "send": this.sent.push({ t: this.now, channel: a.channel, data: a.data }); break;
      case "frames": this.frames = a.stop ? null : a; this.framesLog.push({ t: this.now, ...a }); break;
      case "timer":
        if (a.cancel) this.timers.delete(a.id);
        else this.timers.set(a.id, { due: this.now + a.ms, period: a.repeat ? a.ms : 0 });
        break;
      case "status": this.statuses.push({ t: this.now, connected: a.connected, text: a.text }); break;
      case "log": this.logs.push({ t: this.now, level: a.level, text: a.text }); break;
    }
  }

  /** Notification de l'écran sur FFE2 : objet JSON, texte ou octets ; `chunk` la découpe (MTU 23 : 20). */
  notify(what, flush = true, chunk = 0) {
    const data = Buffer.isBuffer(what) ? what : Buffer.from(typeof what === "string" ? what : JSON.stringify(what), "utf8");
    const step = chunk > 0 ? chunk : Math.max(1, data.length);
    for (let at = 0; at < data.length; at += step) this.queue.push({ type: "recv", channel: "ble", service: SVC, characteristic: NOTIFY, data64: data.subarray(at, at + step).toString("base64") });
    if (flush) this.flush();
    return this;
  }

  start(bike = this.bike) {
    return this.send({ type: "start", api: 2, permissions: this.m.permissions, ...(this.chosen ? { settings: kit.settingValues(this.m, this.chosen) } : {}), bike: { bluetooth: !!bike?.bluetooth, ssid: "CQKY_1a2b3c4d5" } });
  }

  /** Le motard change des réglages en cours de route : DashLink renvoie toutes les valeurs. */
  setSettings(values) {
    this.chosen = { ...(this.chosen ?? {}), ...values };
    return this.send({ type: "settings", settings: kit.settingValues(this.m, this.chosen) });
  }

  /** L'écran coupe le lien. */
  drop(error = "GATT 8") {
    this.broker.closed("ble");
    return this.send({ type: "closed", channel: "ble", error, step: "read" });
  }

  /** Avance l'horloge en exécutant chaque minuterie à son heure. */
  advance(ms) {
    const end = this.now + ms;
    for (;;) {
      let next = null;
      for (const [id, t] of this.timers) if (t.due <= end && (next === null || t.due < this.timers.get(next).due)) next = id;
      if (next === null) break;
      const t = this.timers.get(next);
      this.now = t.due;
      if (t.period) t.due += t.period; else { this.timers.delete(next); this.broker.timers.delete(next); }
      this.send({ type: "timer", id: next });
    }
    this.now = end;
    return this;
  }

  stop() { this.queue.push({ type: "stop" }); this.flush(true); return this; }
}

/** Module relié et initialisé : start, puis assez de temps pour vider la file d'initialisation. */
export function ready(options) {
  const rig = new Rig(options).start();
  rig.advance(1000);
  return rig;
}
