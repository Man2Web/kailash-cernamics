-- AlterTable
ALTER TABLE "grn" ADD COLUMN     "invoiceQtyBoxes" INTEGER,
ADD COLUMN     "lrNo" TEXT;

-- AlterTable
ALTER TABLE "grn_line" ADD COLUMN     "godownId" TEXT;

-- AddForeignKey
ALTER TABLE "grn_line" ADD CONSTRAINT "grn_line_godownId_fkey" FOREIGN KEY ("godownId") REFERENCES "godown"("id") ON DELETE SET NULL ON UPDATE CASCADE;
