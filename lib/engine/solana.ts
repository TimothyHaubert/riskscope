// Solana JSON-RPC client — REAL on-chain reads (wallet audit).
// Raw fetch keeps timeouts and error handling fully under our control.

import { PublicKey } from "@solana/web3.js";

const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";
export const RPC_ENDPOINT = process.env.SOLANA_RPC_URL ?? DEFAULT_RPC;

const LAMPORTS = 1_000_000_000;
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

async function rpc<T>(method: string, params: unknown[], timeoutMs: number): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(RPC_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { result?: T; error?: { message: string } };
    if (json.error) throw new Error(json.error.message ?? "rpc error");
    if (json.result === undefined) throw new Error("empty rpc result");
    return json.result;
  } finally {
    clearTimeout(timer);
  }
}

export interface TokenHolding {
  mint: string;
  amount: number; // human units
  decimals: number;
}

export interface WalletAudit {
  address: string;
  solBalance: number; // SOL
  lamports: number;
  tokenAccounts: TokenHolding[];
  slot: number;
  latencyMs: number;
}

export function isValidSolanaAddress(address: string): boolean {
  try {
    new PublicKey(address);
    return true;
  } catch {
    return false;
  }
}

export async function auditWallet(address: string, timeoutMs = 8000): Promise<WalletAudit> {
  const started = Date.now();
  const pubkey = new PublicKey(address); // throws on invalid

  const [balRes, tokenRes] = await Promise.all([
    rpc<{ context: { slot: number }; value: number }>(
      "getBalance",
      [pubkey.toBase58(), { commitment: "confirmed" }],
      timeoutMs,
    ),
    rpc<{
      context: { slot: number };
      value: Array<{ account: { data: { parsed: { info: { mint: string; tokenAmount: { uiAmount: number | null; decimals: number } } } } } }>;
    }>(
      "getTokenAccountsByOwner",
      [
        pubkey.toBase58(),
        { programId: TOKEN_PROGRAM },
        { encoding: "jsonParsed", commitment: "confirmed" },
      ],
      timeoutMs,
    ),
  ]);

  const tokenAccounts: TokenHolding[] = (tokenRes.value ?? [])
    .map((t) => t.account.data.parsed.info)
    .filter((info) => (info.tokenAmount.uiAmount ?? 0) > 0)
    .map((info) => ({
      mint: info.mint,
      amount: info.tokenAmount.uiAmount ?? 0,
      decimals: info.tokenAmount.decimals,
    }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 20);

  return {
    address: pubkey.toBase58(),
    solBalance: balRes.value / LAMPORTS,
    lamports: balRes.value,
    tokenAccounts,
    slot: balRes.context.slot,
    latencyMs: Date.now() - started,
  };
}
