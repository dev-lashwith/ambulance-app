import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ambulance Emergency Dispatch | Admin Panel",
  description:
    "Live emergency dispatch monitoring, public road alert radius control, and ambulance fleet management.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-slate-50 text-slate-900 flex flex-col font-sans">
        {children}
      </body>
    </html>
  );
}
