"use client";

import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/common/page-header";
import { MasterPage } from "@/components/common/master-page";
import { sizesConfig } from "@/components/catalogue/master-configs";

export default function AddSizePage() {
  const router = useRouter();
  return (
    <>
      <PageHeader title="Add size" description="Add a tile size in feet or mm. After saving you are taken to the size master." back={{ href: "/catalogue/sizes", label: "Size master" }} />
      <MasterPage config={sizesConfig} startNew onNewClosed={() => router.replace("/catalogue/sizes")} />
    </>
  );
}
