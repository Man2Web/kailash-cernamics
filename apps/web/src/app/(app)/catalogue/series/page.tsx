"use client";

import { PageHeader } from "@/components/common/page-header";
import { MasterPage } from "@/components/common/master-page";
import { seriesConfig } from "@/components/catalogue/master-configs";

export default function SeriesMasterPage() {
  return (
    <>
      <PageHeader title="Series master" description="Product series (collections), each optionally tied to a brand." />
      <MasterPage config={seriesConfig} />
    </>
  );
}
