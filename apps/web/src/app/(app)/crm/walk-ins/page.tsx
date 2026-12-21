"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { formatDateTime, labelOf, LEAD_STATUSES } from "@gc/shared";
import { PageHeader } from "@/components/common/page-header";
import { DataTable } from "@/components/common/data-table";
import { StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/session";

interface WalkInRow {
  id: string;
  name: string;
  phone: string | null;
  status: string;
  requirement: string | null;
  siteAddress: string | null;
  nextFollowupAt: string | null;
  quotationId: string | null;
  createdAt: string;
  assignedTo: { id: string; name: string } | null;
  party: { id: string; name: string } | null;
}

/** Customers who walked into the showroom: who, when, what they asked for, who attended them and where it stands. */
export default function WalkInsPage() {
  const { can } = useSession();
  return (
    <>
      <PageHeader
        title="Customer walk-ins"
        description="Everyone who visited the showroom, what they asked for, who attended them and whether they got a quotation."
        actions={can("crm.write") && (
          <Button asChild size="sm">
            <Link href="/crm/leads/new"><Plus className="size-4" /> New walk-in</Link>
          </Button>
        )}
      />
      <DataTable<WalkInRow>
        endpoint="/leads"
        params={{ source: "WALK_IN" }}
        exportName="walk-ins"
        storageKey="walk-ins"
        searchPlaceholder="Search name, mobile, requirement or location…"
        rowHref={(r) => `/crm/leads/${r.id}`}
        defaultSort={{ sort: "createdAt", dir: "desc" }}
        emptyTitle="No walk-ins yet"
        filters={[
          { key: "status", label: "Stage", options: LEAD_STATUSES.map((s) => ({ value: s, label: labelOf(s) })) },
          { key: "mine", label: "Attended by", options: [{ value: "true", label: "Me" }] },
        ]}
        columns={[
          { accessorKey: "createdAt", header: "Visited", meta: { sortKey: "createdAt", className: "whitespace-nowrap", exportValue: (r) => formatDateTime(r.createdAt) }, cell: ({ row }) => formatDateTime(row.original.createdAt) },
          { accessorKey: "name", header: "Customer", meta: { sortKey: "name" }, cell: ({ row }) => (<div><div className="font-medium">{row.original.name}</div><div className="text-[12px] text-muted-foreground">{row.original.phone}</div></div>) },
          { accessorKey: "requirement", header: "Looking for", cell: ({ row }) => <span className="line-clamp-2 max-w-80 text-[13px]">{row.original.requirement ?? "—"}</span> },
          { accessorKey: "siteAddress", header: "Location", cell: ({ row }) => <span className="line-clamp-2 max-w-56 text-[13px]">{row.original.siteAddress ?? "—"}</span> },
          { id: "owner", header: "Attended by", meta: { exportValue: (r) => r.assignedTo?.name }, cell: ({ row }) => row.original.assignedTo?.name ?? "—" },
          { id: "quote", header: "Quotation", meta: { exportValue: (r) => (r.quotationId || r.status === "QUOTED" || r.status === "WON" ? "Taken" : "Pending") }, cell: ({ row }) => (row.original.quotationId || row.original.status === "QUOTED" || row.original.status === "WON" ? <StatusBadge status="COMPLETED" label="Taken" /> : <StatusBadge status="PENDING" label="Pending" />) },
          { accessorKey: "status", header: "Stage", meta: { sortKey: "status" }, cell: ({ row }) => <StatusBadge status={row.original.status} /> },
          { accessorKey: "nextFollowupAt", header: "Next follow-up", meta: { sortKey: "nextFollowupAt", exportValue: (r) => formatDateTime(r.nextFollowupAt) }, cell: ({ row }) => {
            const v = row.original.nextFollowupAt;
            if (!v) return "—";
            return <span className={new Date(v) < new Date() ? "text-ios-red" : undefined}>{formatDateTime(v)}</span>;
          } },
        ]}
      />
    </>
  );
}
