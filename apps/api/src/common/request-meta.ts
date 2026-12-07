import type { Request } from "express";

/** Caller's address and browser, recorded with sign-in attempts. Behind Traefik the first X-Forwarded-For entry is the client. */
export function requestMeta(req: Request) {
  return { ip: (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() || req.ip, userAgent: req.headers["user-agent"] };
}
