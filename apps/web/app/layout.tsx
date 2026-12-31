import type { Metadata } from "next";
import type { ReactNode } from "react";
import "../../../design/tokens.css";
import "./globals.css";
import { fontVariables } from "./fonts";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "MoneyPilot", template: "%s · MoneyPilot" },
  description: "Household planning: what's coming before payday and what to decide together.",
};

// Every page renders per request, so Next can put the Content-Security-Policy nonce (middleware.ts)
// on the scripts it emits.
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" style={fontVariables}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
