/**
 * Types internes du pilote, pour la vérification de `src/*.js` (tsc --checkJs). Ce fichier ne part pas dans le
 * module. Les types de l'API DashLink viennent du kit : ../dashlink-kit/types/dashlink.d.ts.
 */

/** Message JSON du protocole Kove (BLE ou port de contrôle). */
type KoveJson = { msg_id?: number; [key: string]: unknown };

/** Une fonctionnalité (F4 à F9) : elle s'enregistre par FEATURES.push({...}). */
interface Feature {
  onReady?(): void;
  onPaired?(): void;
  onJson?(m: KoveJson): void;
  onTick?(n: number): void;
  onRide?(e: RideEvent): void;
  onTimer?(id: string): void;
  onNetwork?(e: NetworkEvent): void;
  onClosed?(): void;
  onStop?(): void;
}

type LinkState = "idle" | "opening" | "discovering" | "subscribing" | "ready" | "waiting";
type ListenChannel = "ctl" | "vid" | "beat";
type ListenState = "closed" | "listening" | "open";
interface TxItem { data: Uint8Array; key: string | null; tries: number }
type GattService = NonNullable<BleEvent["services"]>[number];
type ScreenVersion = { uc: string | null; da: string | null; fl: string | null; sv: string | null; tuc: string | null };
