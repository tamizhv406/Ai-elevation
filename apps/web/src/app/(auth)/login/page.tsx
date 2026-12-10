import type { Metadata } from "next";
import { LoginForm } from "@/components/layout/auth-forms";

export const metadata: Metadata = { title: "Sign in" };
export default function Page() {
  return <LoginForm />;
}
