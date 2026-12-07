import { BadRequestException } from "@nestjs/common";
import { mobileDigits } from "@gc/shared";
import type { Tx } from "../prisma/prisma.service";
import type { AuditService } from "../core/audit.service";
import { stampUpdate } from "./context";

/**
 * A mobile number signs in to one login only: sign-in matches on its last 10 digits and refuses a number that two
 * logins share, so a clash would lock both people out. Logins that are switched off still count; deleted ones do not.
 */
export async function assertMobileFree(db: Tx, phone: string | null | undefined, exceptUserId?: string) {
  const digits = mobileDigits(phone);
  if (digits.length !== 10) return;
  const others = await db.user.findMany({
    where: { phone: { not: null }, deletedAt: null, ...(exceptUserId ? { id: { not: exceptUserId } } : {}) },
    select: { name: true, phone: true },
  });
  const clash = others.find((u) => mobileDigits(u.phone) === digits);
  if (clash) throw new BadRequestException(`Mobile number ${phone} already signs in as ${clash.name}. Each login needs its own mobile number.`);
}

/**
 * A deleted login keeps its email, so the deploy seed (which finds its logins by email) never re-creates it. A new or
 * edited login given that email takes it over: the deleted row lets go of it first.
 */
export async function releaseDeletedEmail(db: Tx, audit: AuditService, email: string | null | undefined) {
  if (!email) return;
  const held = await db.user.findFirst({ where: { email, deletedAt: { not: null } }, select: { id: true, email: true } });
  if (!held) return;
  await db.user.update({ where: { id: held.id }, data: { email: null, ...stampUpdate() } });
  await audit.log({ entity: "user", entityId: held.id, action: "update", before: { email: held.email }, after: { email: null, reason: "email reused by a new login" } }, db);
}
