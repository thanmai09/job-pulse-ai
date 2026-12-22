import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "JobPulse AI — Smart Job Matcher",
  description:
    "Resume-powered job ranking, daily application tracking, and scoped mini-RAG assistant.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
