"use client";

import dynamic from "next/dynamic";
import { DEMO } from "@/lib/api";

// loaded separately so a normal install never downloads the simulator
const DemoBanner = dynamic(() => import("./DemoBanner").then((m) => m.DemoBanner), { ssr: false });

export function DemoNotice() {
  return DEMO ? <DemoBanner /> : null;
}
