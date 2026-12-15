import type { PaymentAdapter } from "./types";
import { ClientServerAdapter } from "./client-server";

export class UnsupportedAdapterError extends Error {
  constructor(uri: string) {
    super(`未注册的适配器：${uri}`);
    this.name = "UnsupportedAdapterError";
  }
}

export function getAdapter(uri: string, payType: string, config: Record<string, unknown> = {}): PaymentAdapter {
  if (uri === "client-server") return new ClientServerAdapter(payType, config);
  throw new UnsupportedAdapterError(uri);
}
