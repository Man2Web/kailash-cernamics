-- CreateEnum
CREATE TYPE "CustomerType" AS ENUM ('ENGINEER', 'ARCHITECT', 'BUILDER', 'CONTRACTOR', 'INTERIOR_DESIGNER', 'HOME_OWNER', 'OTHER');

-- AlterTable
ALTER TABLE "party" ADD COLUMN     "customerType" "CustomerType";
