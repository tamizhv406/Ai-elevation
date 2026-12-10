import type { Metadata } from "next";
import { ResetForm } from "@/components/layout/auth-forms";

export const metadata: Metadata = { title: "Set password" };
export default function Page() {
  return <ResetForm />;
}
