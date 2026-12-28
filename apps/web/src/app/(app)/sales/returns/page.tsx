"use client";

import { PageHeader } from "@/components/common/page-header";
import { DocTable, NewButton, dateCol, numberCol, partyCol, type DocRow } from "@/components/sales/doc-list";
import type { DataColumn } from "@/components/common/data-table";

const cameFrom = (r: DocRow) => r.challan?.number ?? (r.invoice ? `Invoice ${r.invoice.number}` : "—");
const fromCol: DataColumn<DocRow> = { id: "from", header: "Came back from", meta: { exportValue: cameFrom }, cell: ({ row }) => cameFrom(row.original) };
const reasonCol: DataColumn<DocRow> = {
  accessorKey: "reason",
  header: "Reason",
  meta: { exportValue: (r) => r.reason },
  cell: ({ row }) => (row.original.reason ? <span className="line-clamp-2 max-w-64">{row.original.reason}</span> : "—"),
};

export default function ReturnsPage() {
  return (
    <>
      <PageHeader title="Returns" description="Goods customers sent back. Each return puts the stock back as saleable or damaged." />
      <DocTable
        endpoint="/sales-returns"
        href="/sales/returns"
        exportName="sales-returns"
        columns={[numberCol(), dateCol, partyCol, fromCol, reasonCol]}
        newButton={<NewButton href="/sales/returns/new" label="New return" perm="return.write" />}
      />
    </>
  );
}
