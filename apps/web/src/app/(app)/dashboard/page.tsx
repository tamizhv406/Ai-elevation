import type { Metadata } from "next";
import { DashboardView } from "@/components/project/dashboard";

export const metadata: Metadata = { title: "Dashboard" };
export const instant = false;

export default function Page() {
  return <DashboardView />;
}
