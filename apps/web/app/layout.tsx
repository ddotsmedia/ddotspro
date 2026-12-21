import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Relay: the professional network you control",
  description: "Show real work, share it on your terms, and hire without scams.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
