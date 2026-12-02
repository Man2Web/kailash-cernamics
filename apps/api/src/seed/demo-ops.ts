import type { PrismaClient } from "@prisma/client";
import { financialYear, formatDocNo } from "@gc/shared";
import type { seedBase } from "./base";

type Base = Awaited<ReturnType<typeof seedBase>>;

async function nextNo(prisma: PrismaClient, branch: { id: string; code: string }, docType: string, prefix: string) {
  const fy = financialYear(new Date());
  const s = await prisma.numberSeries.upsert({
    where: { branchId_docType_fy: { branchId: branch.id, docType, fy } },
    create: { branchId: branch.id, docType, fy, prefix, nextNo: 2 },
    update: { nextNo: { increment: 1 } },
  });
  return formatDocNo(s.prefix, branch.code, fy, s.nextNo - 1, s.padding);
}

/** Demo data for godown operations: a stock count in progress. Kailash runs one branch (Vellore), so no inter-branch transfer. */
export async function seedDemoOps(prisma: PrismaClient, base: Base) {
  // a stock count in progress for one brand in the main godown
  if (!(await prisma.stockCount.findFirst({ where: { branchId: base.branch.id } }))) {
    const brand = await prisma.brand.findFirst({ where: { name: "Somany" } });
    const balances = await prisma.stockBalance.findMany({
      where: { branchId: base.branch.id, godownId: base.mainGodown.id, stockType: { in: ["SALEABLE", "DISPLAY"] }, qtyPcs: { gt: 0 }, ...(brand ? { product: { brandId: brand.id } } : {}) },
      take: 8,
    });
    if (balances.length) {
      const number = await nextNo(prisma, base.branch, "STOCK_COUNT", "PC");
      const doc = await prisma.stockCount.create({
        data: {
          branchId: base.branch.id,
          number,
          date: new Date(),
          godownId: base.mainGodown.id,
          brandId: brand?.id ?? null,
          blind: true,
          status: "COUNTING",
          notes: "Monthly Somany count",
          lines: { create: balances.map((b) => ({ productId: b.productId, batchId: b.batchId, rackId: b.rackId, stockType: b.stockType, systemPcs: b.qtyPcs })) },
        },
        include: { lines: true },
      });
      // first three lines counted; one is two pieces short
      for (const [i, l] of doc.lines.slice(0, 3).entries()) {
        const counted = i === 1 ? Math.max(0, l.systemPcs - 2) : l.systemPcs;
        await prisma.stockCountLine.update({ where: { id: l.id }, data: { countedPcs: counted, variancePcs: counted - l.systemPcs, countedAt: new Date() } });
      }
      console.log(`demo-ops: stock count ${number} in progress (${doc.lines.length} lines)`);
    }
  }
}
