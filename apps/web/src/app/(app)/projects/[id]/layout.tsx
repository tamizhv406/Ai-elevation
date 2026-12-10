import { ProjectLayout } from "@/components/project/project-layout";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <ProjectLayout>{children}</ProjectLayout>;
}
