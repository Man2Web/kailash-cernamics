import { BadRequestException } from "@nestjs/common";
import { mobileDigits } from "@gc/shared";
import type { Tx } from "../prisma/prisma.service";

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
