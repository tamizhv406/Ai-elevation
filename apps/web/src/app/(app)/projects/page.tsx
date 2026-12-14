import type { Metadata } from "next";
import { ProjectsList } from "@/components/project/projects-list";

export const metadata: Metadata = { title: "Projects" };
export const instant = false;

export default function Page() {
  return <ProjectsList />;
}
