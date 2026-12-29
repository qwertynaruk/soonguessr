import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BB Geo",
  description: "เกมทายตำแหน่งจาก Street View สำหรับเพื่อนในกลุ่ม",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="th">
      <body>{children}</body>
    </html>
  );
}
