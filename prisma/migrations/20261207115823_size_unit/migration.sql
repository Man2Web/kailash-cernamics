-- CreateEnum
CREATE TYPE "SizeUnit" AS ENUM ('FT', 'MM');

-- AlterTable
ALTER TABLE "size" ADD COLUMN     "unit" "SizeUnit" NOT NULL DEFAULT 'FT';
