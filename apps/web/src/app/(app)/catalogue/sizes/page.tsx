"use client";

import { PageHeader } from "@/components/common/page-header";
import { MasterPage } from "@/components/common/master-page";
import { sizesConfig } from "@/components/catalogue/master-configs";

export default function SizeMasterPage() {
  return (
    <>
      <PageHeader title="Size master" description="Tile sizes used on products, in feet (e.g. 2x4 ft) or mm (e.g. 800x1600 mm). Thickness is in mm." />
      <MasterPage config={sizesConfig} />
    </>
  );
}
