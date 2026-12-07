import { Module } from "@nestjs/common";
import { AuthModule } from "../../auth/auth.module";
import { AttendanceController } from "./attendance.controller";
import { AttendanceService } from "./attendance.service";
import { EmployeesController } from "./employees.controller";

@Module({
  imports: [AuthModule],
  controllers: [AttendanceController, EmployeesController],
  providers: [AttendanceService],
})
export class OfficeModule {}
