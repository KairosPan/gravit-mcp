/** ed25519 keys, deterministic from a 32-byte seed (Node's crypto only).
 *
 * A simulated wallet's address is `0x` + the first 20 bytes of sha256(pubkey):
 * EVM-shaped, and never claimed to be a real address format.
 */
import { createHash, createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";

const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export interface KeyPair {
  privateKey: KeyObject;
  /** raw 32-byte public key, hex */
  publicKeyHex: string;
}

export function keyFromSeed(seedHex: string): KeyPair {
  const seed = Buffer.from(seedHex, "hex");
  if (seed.length !== 32) throw new Error("an ed25519 seed is 32 bytes");
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, seed]), format: "der", type: "pkcs8" });
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }) as Buffer;
  return { privateKey, publicKeyHex: spki.subarray(spki.length - 32).toString("hex") };
}

/** `0x` + 20 bytes, derived from the public key (EVM-shaped, for the HL sim). */
export function evmAddressOf(publicKeyHex: string): string {
  return "0x" + createHash("sha256").update(Buffer.from(publicKeyHex, "hex")).digest("hex").slice(0, 40);
}
