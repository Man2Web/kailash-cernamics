-- DropForeignKey
ALTER TABLE "sales_return" DROP CONSTRAINT "sales_return_invoiceId_fkey";

-- AlterTable
ALTER TABLE "challan_line" ADD COLUMN     "orderLineId" TEXT;

-- AlterTable
ALTER TABLE "sales_return" ADD COLUMN     "challanId" TEXT,
ALTER COLUMN "invoiceId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "sales_return_line" ADD COLUMN     "challanLineId" TEXT,
ALTER COLUMN "ratePaise" SET DEFAULT 0;

-- CreateIndex
CREATE INDEX "challan_line_orderLineId_idx" ON "challan_line"("orderLineId");

-- CreateIndex
CREATE INDEX "delivery_challan_salesOrderId_idx" ON "delivery_challan"("salesOrderId");

-- CreateIndex
CREATE INDEX "delivery_challan_branchId_date_idx" ON "delivery_challan"("branchId", "date");

-- AddForeignKey
ALTER TABLE "delivery_challan" ADD CONSTRAINT "delivery_challan_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "sales_order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return" ADD CONSTRAINT "sales_return_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return" ADD CONSTRAINT "sales_return_challanId_fkey" FOREIGN KEY ("challanId") REFERENCES "delivery_challan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Sales orders carry no amounts any more, so none waits for a discount or credit approval: those still waiting go back to
-- draft, to be reserved or sent to dispatch, and their open requests are closed.
UPDATE "sales_order" SET "status" = 'DRAFT', "updatedAt" = now() WHERE "status" = 'PENDING_APPROVAL';
UPDATE "approval_request" SET "deletedAt" = now(), "updatedAt" = now() WHERE "status" = 'PENDING' AND "type" IN ('DISCOUNT', 'CREDIT') AND "deletedAt" IS NULL;
