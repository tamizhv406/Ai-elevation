import { CustomerPresentation } from "@/components/elevation/presentation";

// Project pages render inside ProjectLayout, which waits for the client-side project fetch (behind the
// session cookie) before showing them, so they cannot be validated for instant navigation at prerender time.
export const instant = false;

export default function Page() {
  return <CustomerPresentation />;
}
