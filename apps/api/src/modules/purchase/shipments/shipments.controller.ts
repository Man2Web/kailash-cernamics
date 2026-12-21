import { Body, Controller, Get, Param, Post, Put, Query } from "@nestjs/common";
import { z } from "zod";
import {
  listQuerySchema,
  shipmentCancelSchema,
  shipmentCreateSchema,
  shipmentItemsQuerySchema,
  shipmentListSchema,
  shipmentStatusSchema,
  type ShipmentCreateInput,
  type ShipmentStatusInput,
} from "@gc/shared";
import { BranchId, Perm } from "../../../common/decorators";
import { ZodPipe } from "../../../common/zod.pipe";
import { ShipmentsService } from "./shipments.service";

const listQuery = listQuerySchema.merge(shipmentListSchema);

/** Shipment status: loads on the way from the factory (sales can read them, purchase/godown enter them). */
@Controller("shipments")
export class ShipmentsController {
  constructor(private readonly svc: ShipmentsService) {}

  @Get()
  @Perm("shipment.read")
  list(@Query(new ZodPipe(listQuery)) q: any, @BranchId() branchId: string) {
    return this.svc.list(branchId, q);
  }

  /** Items on the way, one row per product. Declared before ":id" so it is not read as an id. */
  @Get("items")
  @Perm("shipment.read")
  items(@Query(new ZodPipe(shipmentItemsQuerySchema)) q: z.infer<typeof shipmentItemsQuerySchema>, @BranchId() branchId: string) {
    return this.svc.itemsOnTheWay(branchId, q);
  }

  @Get(":id")
  @Perm("shipment.read")
  get(@Param("id") id: string, @BranchId() branchId: string) {
    return this.svc.get(id, branchId);
  }

  @Post()
  @Perm("shipment.write")
  create(@Body(new ZodPipe(shipmentCreateSchema)) body: ShipmentCreateInput, @BranchId() branchId: string) {
    return this.svc.create(branchId, body);
  }

  @Put(":id")
  @Perm("shipment.write")
  update(@Param("id") id: string, @Body(new ZodPipe(shipmentCreateSchema)) body: ShipmentCreateInput, @BranchId() branchId: string) {
    return this.svc.update(id, branchId, body);
  }

  @Post(":id/status")
  @Perm("shipment.write")
  status(@Param("id") id: string, @Body(new ZodPipe(shipmentStatusSchema)) body: ShipmentStatusInput, @BranchId() branchId: string) {
    return this.svc.setStatus(id, branchId, body);
  }

  @Post(":id/cancel")
  @Perm("shipment.write")
  cancel(@Param("id") id: string, @Body(new ZodPipe(shipmentCancelSchema)) body: z.infer<typeof shipmentCancelSchema>, @BranchId() branchId: string) {
    return this.svc.cancel(id, branchId, body.reason);
  }
}
