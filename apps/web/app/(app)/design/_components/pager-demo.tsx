"use client";

import { useState } from "react";
import { Pager } from "@/components/patterns/pager";

/** `Pager` on the design page: the page is local state here, in a real list it lives in the URL. */
export function PagerDemo() {
  const [page, setPage] = useState(1);
  return <Pager page={page} pageSize={20} total={42} onPage={setPage} />;
}
