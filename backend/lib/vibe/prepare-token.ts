/**
 * Stateless prepare binding. The installed APK does not echo a new field, so
 * the token is placed in a memo inside the transaction it already signs and
 * returns to /api/vibe/confirm.
 */

import { createHmac, createHash, timingSafeEqual } from "crypto";

export const PREPARE_TOKEN_TTL_SECONDS = 180;

export type PrepareClaims = {
  vibeId: string;
  vibeNumber: number;
  targetUsername: string;
  senderWallet: string;
  mintAddress: string;
  blockhash: string;
  lastValidBlockHeight: number;
  ixHash: string;
  exp: number;
};

type WireClaims = {
  v: 1;
  id: string;
  n: number;
  u: string;
  s: string;
  m: string;
  b: string;
  h: number;
  x: string;
  e: number;
};

function tokenKey(): Buffer {
  const dedicated = process.env.VIBE_PREPARE_TOKEN_SECRET;
  if (dedicated) return createHash("sha256").update(`vibe-prepare-token:${dedicated}`).digest();
  const authority = process.env.VIBE_AUTHORITY_SECRET;
  if (authority) {
    return createHash("sha256").update(`vibe-prepare-token:${authority}`).digest();
  }
  throw new Error("VIBE_PREPARE_TOKEN_SECRET or VIBE_AUTHORITY_SECRET is required");
}

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(value: string): Buffer {
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

function toWire(claims: PrepareClaims): WireClaims {
  return {
    v: 1,
    id: claims.vibeId,
    n: claims.vibeNumber,
    u: claims.targetUsername,
    s: claims.senderWallet,
    m: claims.mintAddress,
    b: claims.blockhash,
    h: claims.lastValidBlockHeight,
    x: claims.ixHash,
    e: claims.exp,
  };
}

function fromWire(wire: WireClaims): PrepareClaims {
  return {
    vibeId: wire.id,
    vibeNumber: wire.n,
    targetUsername: wire.u,
    senderWallet: wire.s,
    mintAddress: wire.m,
    blockhash: wire.b,
    lastValidBlockHeight: wire.h,
    ixHash: wire.x,
    exp: wire.e,
  };
}

function canonical(wire: WireClaims): string {
  return JSON.stringify(wire);
}

function sign(wire: WireClaims): string {
  const mac = createHmac("sha256", tokenKey()).update(canonical(wire)).digest();
  return `sv1.${b64url(Buffer.from(canonical(wire)))}.${b64url(mac)}`;
}

export function sealPrepareToken(claims: PrepareClaims): string {
  return sign(toWire(claims));
}

function isWire(value: unknown): value is WireClaims {
  if (!value || typeof value !== "object") return false;
  const wire = value as Partial<WireClaims>;
  return (
    wire.v === 1 &&
    typeof wire.id === "string" &&
    typeof wire.n === "number" &&
    typeof wire.u === "string" &&
    typeof wire.s === "string" &&
    typeof wire.m === "string" &&
    typeof wire.b === "string" &&
    typeof wire.h === "number" &&
    typeof wire.x === "string" &&
    typeof wire.e === "number"
  );
}

export function openPrepareToken(memo: string): PrepareClaims | null {
  const parts = memo.split(".");
  if (parts.length !== 3 || parts[0] !== "sv1") return null;
  let wire: unknown;
  let provided: Buffer;
  try {
    wire = JSON.parse(fromB64url(parts[1]).toString("utf8"));
    provided = fromB64url(parts[2]);
  } catch {
    return null;
  }
  if (!isWire(wire)) return null;
  const expected = createHmac("sha256", tokenKey()).update(canonical(wire)).digest();
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
  return fromWire(wire);
}
