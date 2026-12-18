import type { PaymentAdapter } from "./types";
import { pgpay } from "./pgpay";
import { clientServer } from "./client-server";

const adapters = new Map([clientServer, pgpay].map(adapter => [adapter.uri, adapter]));

export function adapterDefinition(uri: string) {
  return adapters.get(uri);
}

export function callbackAdapter(uri?: string) {
  return uri ? adapters.get(uri) : clientServer;
}

export class UnsupportedAdapterError extends Error {
  constructor(uri: string) {
    super(`未注册的适配器：${uri}`);
    this.name = "UnsupportedAdapterError";
  }
}

export function getAdapter(uri: string, payType: string, config: Record<string, unknown> = {}): PaymentAdapter {
  const definition = adapterDefinition(uri);
  if (!definition) throw new UnsupportedAdapterError(uri);
  return definition.create(payType, config);
}
