"use client";

import { PageHeader } from "@/components/common/page-header";
import { ProductForm } from "@/components/masters/product-form";

export default function NewProductPage() {
  return (
    <>
      <PageHeader title="Add product" back={{ href: "/catalogue/products", label: "Product master" }} />
      <ProductForm />
    </>
  );
}
