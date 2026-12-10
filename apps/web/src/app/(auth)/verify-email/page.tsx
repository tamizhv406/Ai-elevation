import type { Metadata } from "next";
import { VerifyEmail } from "@/components/layout/auth-forms";

export const metadata: Metadata = { title: "Verify email" };
export default function Page() {
  return <VerifyEmail />;
}
