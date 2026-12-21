import { SHIPMENT_STATUS_LABELS, type ShipmentStatus } from "@gc/shared";
import { StatusBadge } from "@/components/common/status-badge";

/** Where a factory load is (Departed factory … Received). */
export function ShipmentBadge({ status }: { status: ShipmentStatus }) {
  return <StatusBadge status={`SHIPMENT_${status}`} label={SHIPMENT_STATUS_LABELS[status]} />;
}
