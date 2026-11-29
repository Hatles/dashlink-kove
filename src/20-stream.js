'use strict';
// ---- réassemblage des messages JSON reçus en BLE ---------------------------------------------------------
//
// L'écran envoie des objets JSON bruts, sans cadre. À MTU 512 un message tient dans une notification ; à MTU 23
// il arrive en morceaux de 20 octets, parfois deux messages collés. On suit les accolades octet par octet (en
// UTF-8 les octets { } " \ ne sont jamais des morceaux d'un autre caractère), sans jamais relire le tampon.

class JsonAssembler {
  constructor(/** @type {number} */ max) {
    this.buf = new Uint8Array(max);
    this.len = 0;
    this.depth = 0;
    this.inString = false;
    this.escaped = false;
    this.overflow = false;
    /** Compteurs de diagnostic : objets rendus, objets illisibles ou trop longs. */
    this.ok = 0;
    this.bad = 0;
  }

  reset() {
    this.len = 0; this.depth = 0; this.inString = false; this.escaped = false; this.overflow = false;
  }

  /** Ajoute des octets ; appelle `emit(objet)` pour chaque message complet. Ne lève jamais. */
  push(/** @type {Uint8Array} */ data, /** @type {(m: KoveJson) => void} */ emit) {
    for (let i = 0; i < data.length; i++) {
      const c = data[i];
      if (this.depth === 0) {
        if (c !== 0x7b) continue;            // bruit entre deux messages
        this.len = 0; this.overflow = false;
      }
      if (this.len < this.buf.length) this.buf[this.len++] = c;
      else this.overflow = true;
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (c === 0x5c) this.escaped = true;
        else if (c === 0x22) this.inString = false;
        continue;
      }
      if (c === 0x22) this.inString = true;
      else if (c === 0x7b) this.depth++;
      else if (c === 0x7d && --this.depth === 0) {
        let o = null;
        if (!this.overflow) { try { o = JSON.parse(utf8Decode(this.buf, 0, this.len)); } catch (e) { o = null; } }
        this.len = 0;
        if (o !== null && typeof o === 'object') { this.ok++; emit(o); } else this.bad++;
      }
    }
  }
}
