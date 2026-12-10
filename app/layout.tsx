import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tapflow Admin",
  description: "Manage Tapflow users and subscription access.",
  icons: {
    icon: "/favicon.png",
    shortcut: "/favicon.png",
    apple: "/favicon.png",
  },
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
