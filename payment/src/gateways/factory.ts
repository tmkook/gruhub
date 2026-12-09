import type { GatewayAdapter } from "./base-adapter";
import { MockAdapter } from "./mock";

/** adapter_uri → 构造器。新增网关在此注册。 */
const registry = new Map<string, () => GatewayAdapter>([
  ["mock", () => new MockAdapter()],
]);

export class UnsupportedAdapterError extends Error {
  constructor(uri: string) {
    super(`Unsupported adapter_uri: ${uri}`);
    this.name = "UnsupportedAdapterError";
  }
}

export function loadAdapter(uri: string): GatewayAdapter {
  const create = registry.get(uri);
  if (!create) throw new UnsupportedAdapterError(uri);
  return create();
}

export function registerAdapter(uri: string, create: () => GatewayAdapter): void {
  registry.set(uri, create);
}
