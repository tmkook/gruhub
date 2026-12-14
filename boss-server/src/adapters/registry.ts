import type { PaymentAdapter } from "./types";
import { ClientServerAdapter } from "./client-server";

export class UnsupportedAdapterError extends Error {
  constructor(uri: string) {
    super(`Unsupported adapter_uri: ${uri}`);
    this.name = "UnsupportedAdapterError";
  }
}

export function getAdapter(uri: string, config: Record<string, unknown> = {}): PaymentAdapter {
  if (uri === "client-server") return new ClientServerAdapter(config);
  throw new UnsupportedAdapterError(uri);
}
