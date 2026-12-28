"use client";

import Link from "next/link";
import {
  AlertTriangle,
  CalendarClock,
  CheckCheck,
  ClipboardList,
  FilePlus2,
  PackageX,
  TrendingUp,
  Truck,
  UserPlus,
  Warehouse,
} from "lucide-react";
import { formatBoxes, formatIndian, labelOf } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { EmptyState, ErrorState, LoadingPage } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { BarList, KpiTile } from "@/components/dashboard/kpi";
import { AttendanceTodayCard } from "@/components/office/attendance-today-card";
import { useApi } from "@/lib/api";
import { useSession } from "@/lib/session";

interface Qty {
  boxes: number;
  units: number;
  sqft: number;
}

interface Dashboard {
  ordersToday: number;
  ordersMonth: number;
  sentToday: Qty;
  sentMonth: Qty;
  reservedOrders: number;
  toDispatch: number;
  onTheWay: number;
  pendingApprovals: number;
  topBrands: { name: string; boxes: number }[];
  lowStockCount: number;
  lowStock: { id: string; sku: string; name: string; reorderLevelPcs: number; availablePcs: number; pcsPerBox: number | null }[];
  followups: { id: string; dueAt: string; notes: string | null; lead: { id: string; name: string; phone: string | null; status: string } }[];
}

const boxes = (n: number) => `${formatIndian(n, 0)} ${Math.round(n) === 1 ? "box" : "boxes"}`;
const orders = (n: number) => `${formatIndian(n, 0)} order${n === 1 ? "" : "s"}`;
/** "310 sq ft · 4 units" */
const alsoSent = (q: Qty) => [q.sqft > 0 && `${formatIndian(q.sqft, 0)} sq ft`, q.units > 0 && `${formatIndian(q.units, 0)} units`].filter(Boolean).join(" · ");

export default function DashboardPage() {
  const { user, branch, can, on } = useSession();
  const q = useApi<Dashboard>("/dashboard", undefined, { refetchInterval: 120_000 });
  const greeting = (() => {
    const h = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
    return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  })();

  const actions = (
    <>
      {on("sales.quotations") && can("quotation.write") && (
        <Button asChild size="sm">
          <Link href="/sales/quotations/new">
            <FilePlus2 className="size-4" /> New quotation
          </Link>
        </Button>
      )}
      {on("sales.orders") && can("order.write") && (
        <Button asChild size="sm" variant="secondary">
          <Link href="/sales/orders/new">
            <ClipboardList className="size-4" /> New sales order
          </Link>
        </Button>
      )}
      {on("crm.leads") && can("crm.write") && (
        <Button asChild size="sm" variant="secondary">
          <Link href="/crm/leads/new">
            <UserPlus className="size-4" /> New lead
          </Link>
        </Button>
      )}
    </>
  );

  if (q.isLoading) return <LoadingPage />;
  if (q.isError || !q.data) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const d = q.data;

  return (
    <>
      <PageHeader title={`${greeting}, ${user.name.split(" ")[0]}`} description={branch ? `${branch.name} (${branch.code})` : undefined} actions={actions} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {on("sales.orders") && <KpiTile label="Orders today" value={formatIndian(d.ordersToday, 0)} sub={`${orders(d.ordersMonth)} this month`} icon={ClipboardList} tone="green" href="/sales/orders" />}
        {on("sales.challans") && <KpiTile label="Sent today" value={boxes(d.sentToday.boxes)} sub={alsoSent(d.sentToday) || "nothing sent yet"} icon={Truck} tone="blue" href="/sales/challans" />}
        {on("sales.challans") && <KpiTile label="Sent this month" value={boxes(d.sentMonth.boxes)} sub={alsoSent(d.sentMonth) || undefined} icon={TrendingUp} tone="indigo" href="/reports" />}
        {on("sales.challans") && <KpiTile label="To dispatch" value={d.toDispatch} sub={`${d.onTheWay} on the way`} icon={Truck} tone={d.toDispatch ? "orange" : "gray"} href="/sales/challans" />}
        {on("sales.orders") && <KpiTile label="Reserved for customers" value={orders(d.reservedOrders)} sub="not sent to dispatch yet" icon={Warehouse} tone="teal" href="/sales/sold" />}
        {on("inventory") && <KpiTile label="Low stock items" value={d.lowStockCount} sub="at or below reorder level" icon={PackageX} tone="orange" href="/inventory/low-stock" />}
        <KpiTile label="Pending approvals" value={d.pendingApprovals} sub="stock adjustments and breakage" icon={CheckCheck} tone={d.pendingApprovals ? "orange" : "gray"} href="/approvals" />
        {on("crm") && <KpiTile label="Follow-ups due" value={d.followups.length} sub="today and overdue" icon={CalendarClock} tone={d.followups.length ? "blue" : "gray"} href="/crm/followups" />}
      </div>

      {on("office") && <AttendanceTodayCard />}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {on("sales") && <Section title="Top brands this month">
          {d.topBrands.length ? <BarList items={d.topBrands.map((b) => ({ name: b.name, value: b.boxes }))} format={boxes} /> : <EmptyState title="Nothing sent yet this month" className="py-6" />}
        </Section>}
        {on("inventory") && <Section title="Low stock" actions={<Link href="/inventory/low-stock" className="text-[13px] text-tint hover:underline">View all</Link>}>
          {d.lowStock.length ? (
            <ul className="divide-y divide-border">
              {d.lowStock.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 py-2 text-[13px]">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{p.name}</div>
                    <div className="text-[12px] text-muted-foreground">{p.sku}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className={p.availablePcs <= 0 ? "font-medium text-ios-red" : "font-medium text-ios-orange"}>{formatBoxes(p.availablePcs, p.pcsPerBox)}</div>
                    <div className="text-[11px] text-muted-foreground">reorder at {formatBoxes(p.reorderLevelPcs, p.pcsPerBox)}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Stock is healthy" className="py-6" />
          )}
        </Section>}
        {on("crm") && <Section title="Today's follow-ups" actions={<Link href="/crm/followups" className="text-[13px] text-tint hover:underline">Open</Link>}>
          {d.followups.length ? (
            <ul className="divide-y divide-border">
              {d.followups.map((f) => {
                const overdue = new Date(f.dueAt) < new Date(new Date().toDateString());
                return (
                  <li key={f.id} className="flex items-center justify-between gap-2 py-2 text-[13px]">
                    <Link href={`/crm/leads/${f.lead.id}`} className="min-w-0 hover:underline">
                      <div className="truncate font-medium">{f.lead.name}</div>
                      <div className="truncate text-[12px] text-muted-foreground">{f.notes || f.lead.phone}</div>
                    </Link>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <StatusBadge status={f.lead.status} />
                      {overdue && (
                        <span className="flex items-center gap-1 text-[11px] text-ios-red">
                          <AlertTriangle className="size-3" /> overdue
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState title="No follow-ups due" className="py-6" />
          )}
        </Section>}
      </div>
      <p className="mt-4 text-[12px] text-muted-foreground">{labelOf(user.role.code)} view · figures for the selected branch · refreshed every 2 minutes</p>
    </>
  );
}
