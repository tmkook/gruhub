import pino from "pino";
import { env } from "#env";

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: "boss-server", env: env.NODE_ENV },
  redact: {
    paths: [
      "password",
      "token",
      "secret",
      "api_key",
      "sign",
      "headers",
      "body",
      "pay_url",
      "app_key",
    ].flatMap((key) => [key, "*." + key]),
    remove: true,
  },
});
