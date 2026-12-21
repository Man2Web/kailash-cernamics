import { Module } from "@nestjs/common";
import { PurchaseController } from "./purchase.controller";
import { PurchaseService } from "./purchase.service";
import { GrnReportService } from "./grn-report.service";
import { ShipmentsController } from "./shipments/shipments.controller";
import { ShipmentsService } from "./shipments/shipments.service";

@Module({
  controllers: [PurchaseController, ShipmentsController],
  providers: [PurchaseService, ShipmentsService, GrnReportService],
  exports: [PurchaseService, ShipmentsService],
})
export class PurchaseModule {}
