import type { Metadata } from "next";
import { ForgotForm } from "@/components/layout/auth-forms";

export const metadata: Metadata = { title: "Forgot password" };
export default function Page() {
  return <ForgotForm />;
}
