import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tapflow Admin",
  description: "Manage Tapflow users and subscription access.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
