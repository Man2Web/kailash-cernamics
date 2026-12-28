"use client";

import { formatDate, ORDER_STAGES } from "@gc/shared";
import { PageHeader } from "@/components/common/page-header";
import { DocTable, NewButton, ORDER_STAGE_LABEL, dateCol, numberCol, partyCol, type DocRow } from "@/components/sales/doc-list";
import type { DataColumn } from "@/components/common/data-table";
import { StatusBadge } from "@/components/common/status-badge";

const deliveryCol: DataColumn<DocRow> = { accessorKey: "deliveryDate", header: "Delivery", meta: { exportValue: (r) => formatDate(r.deliveryDate) }, cell: ({ row }) => formatDate(row.original.deliveryDate) || "—" };
const stageCol: DataColumn<DocRow> = {
  id: "stage",
  header: "Status",
  meta: { exportValue: (r) => ORDER_STAGE_LABEL[r.stage] },
  cell: ({ row }) => <StatusBadge status={row.original.stage} label={ORDER_STAGE_LABEL[row.original.stage]} />,
};

export default function OrdersPage() {
  return (
    <>
      <PageHeader title="Sales orders" description="Each order is either reserved for the customer or sent to dispatch. A reserved order can go to dispatch later, in full or in part." />
      <DocTable
        endpoint="/sales-orders"
        href="/sales/orders"
        exportName="sales-orders"
        columns={[numberCol(), dateCol, partyCol, deliveryCol, stageCol]}
        filters={[{ key: "stage", label: "Status", options: ORDER_STAGES.map((s) => ({ value: s, label: ORDER_STAGE_LABEL[s] })) }]}
        newButton={<NewButton href="/sales/orders/new" label="New order" perm="order.write" />}
      />
    </>
  );
}
