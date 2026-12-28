import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import type { Request } from "express";
import { map, type Observable } from "rxjs";
import { financeOn } from "../core/settings.service";

/** Routes that carry amounts: quotations, the prices they are made from, and the audit trail of both. */
const WITH_AMOUNTS = new Set(["quotations", "leads", "products", "price-lists", "prices", "sales", "import", "audit-log"]);
/** Selling prices printed on products and labels; shown everywhere. */
const SELLING_PRICE = new Set(["mrpPaise", "pricePaise"]);

/** Drops every …Paise and discount field from plain objects and lists; dates, files and the rest pass through. */
export function withoutMoney(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutMoney);
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => SELLING_PRICE.has(k) || !(k.endsWith("Paise") || k === "discountPct"))
      .map(([k, v]) => [k, withoutMoney(v)]),
  );
}

/**
 * Only quotations carry amounts in this app. Rates, costs and totals saved by older versions stay in the database, but
 * no other route sends them out, whatever the screen asks for.
 */
@Injectable()
export class MoneyInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (financeOn()) return next.handle();
    const path = context.switchToHttp().getRequest<Request>().path.replace(/^\/?(api\/)?/, "");
    // converting a quotation answers with the new order, which has no amounts
    const makesOrder = /^quotations\/[^/]+\/convert$/.test(path);
    if (WITH_AMOUNTS.has(path.split("/")[0]) && !makesOrder) return next.handle();
    return next.handle().pipe(map(withoutMoney));
  }
}
