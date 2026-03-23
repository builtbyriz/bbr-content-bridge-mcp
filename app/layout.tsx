import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "BBR Content Bridge MCP Server",
  description: "MCP server for BBR content automation pipeline",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
