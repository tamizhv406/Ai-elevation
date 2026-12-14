import type { Metadata } from "next";
import { ProjectForm } from "@/components/project/project-form";

export const metadata: Metadata = { title: "New project" };
export const instant = false;

export default function Page() {
  return <ProjectForm />;
}
