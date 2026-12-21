-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM ('DEPARTED', 'IN_TRANSIT', 'REACHED_CHENNAI', 'REACHED_VELLORE', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TransportMode" AS ENUM ('TRAIN', 'SHIP', 'ROAD');

-- AlterTable
ALTER TABLE "grn" ADD COLUMN     "shipmentId" TEXT;

-- CreateTable
CREATE TABLE "shipment" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "loadedAt" TIMESTAMP(3) NOT NULL,
    "supplierId" TEXT NOT NULL,
    "poId" TEXT,
    "mode" "TransportMode" NOT NULL,
    "vehicleNo" TEXT,
    "lrNo" TEXT,
    "supplierInvoiceNo" TEXT,
    "expectedAt" TIMESTAMP(3),
    "status" "ShipmentStatus" NOT NULL DEFAULT 'DEPARTED',
    "statusAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_line" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "qtyPcs" INTEGER NOT NULL,
    "shadeCode" TEXT,
    "batchNo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "shipment_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_event" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "status" "ShipmentStatus" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "shipment_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shipment_branchId_status_idx" ON "shipment"("branchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_branchId_number_key" ON "shipment"("branchId", "number");

-- CreateIndex
CREATE INDEX "shipment_line_productId_idx" ON "shipment_line"("productId");

-- CreateIndex
CREATE INDEX "shipment_event_shipmentId_at_idx" ON "shipment_event"("shipmentId", "at");

-- AddForeignKey
ALTER TABLE "grn" ADD CONSTRAINT "grn_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "shipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_poId_fkey" FOREIGN KEY ("poId") REFERENCES "purchase_order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_line" ADD CONSTRAINT "shipment_line_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_line" ADD CONSTRAINT "shipment_line_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_event" ADD CONSTRAINT "shipment_event_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
