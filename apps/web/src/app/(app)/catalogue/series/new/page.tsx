"use client";

import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/common/page-header";
import { MasterPage } from "@/components/common/master-page";
import { seriesConfig } from "@/components/catalogue/master-configs";

export default function AddSeriesPage() {
  const router = useRouter();
  return (
    <>
      <PageHeader title="Add series" description="Add a product series. After saving you are taken to the series master." back={{ href: "/catalogue/series", label: "Series master" }} />
      <MasterPage config={seriesConfig} startNew onNewClosed={() => router.replace("/catalogue/series")} />
    </>
  );
}
