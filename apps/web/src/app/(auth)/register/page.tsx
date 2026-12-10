import type { Metadata } from "next";
import { RegisterForm } from "@/components/layout/auth-forms";

export const metadata: Metadata = { title: "Create account" };
export default function Page() {
  return <RegisterForm />;
}
