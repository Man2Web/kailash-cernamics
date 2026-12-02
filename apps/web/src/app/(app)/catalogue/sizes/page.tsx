"use client";

import { PageHeader } from "@/components/common/page-header";
import { MasterPage } from "@/components/common/master-page";
import { sizesConfig } from "@/components/catalogue/master-configs";

export default function SizeMasterPage() {
  return (
    <>
      <PageHeader title="Size master" description="Tile sizes used on products: name and length, width and thickness in mm." />
      <MasterPage config={sizesConfig} />
    </>
  );
}
