import type { Metadata } from "next";
import { ProjectsList } from "@/components/project/projects-list";

export const metadata: Metadata = { title: "Exterior Studio" };

export default function Page() {
  return <ProjectsList exteriorStudio />;
}
