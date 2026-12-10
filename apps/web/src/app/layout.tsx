import type { Metadata, Viewport } from "next";
import { Fraunces, Inter } from "next/font/google";
import { Suspense } from "react";
import { PageSkeleton, ToastProvider } from "@/components/ui";
import { AuthProvider } from "@/lib/auth";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const display = Fraunces({ variable: "--font-display-serif", subsets: ["latin"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: { default: "AI Elevation Studio", template: "%s · AI Elevation Studio" },
  description: "Your house. Your structure. Unlimited designs. Visualise exterior elevation concepts on the real geometry of a building.",
};

export const viewport: Viewport = { themeColor: "#222D3D", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} ${display.variable}`}>
      <body className="min-h-screen">
        <ToastProvider>
          <AuthProvider>
            <Suspense fallback={<div className="p-8"><PageSkeleton /></div>}>{children}</Suspense>
          </AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
