export const metadata = {
  title: "Login",
  description: "Log in to your Framebooks account to manage your Cloud ERP, financial ledgers, and retail POS counters securely.",
  openGraph: {
    title: "Login",
    description: "Log in to your Framebooks account to manage your Cloud ERP, financial ledgers, and retail POS counters securely.",
    url: "https://books.frametoque.com/login", 
    siteName: "Framebooks",
    images: [
      {
        url: "https://books.frametoque.com/og-image.png",
        width: 1200,
        height: 630,
        alt: "Framebooks",
      },
    ],
    type: "website",
  },

  twitter: {
    card: "summary_large_image",
    title: "Login",
    description: "Log in to your Framebooks account to manage your Cloud ERP, financial ledgers, and retail POS counters securely.",
    images: ["https://books.frametoque.com/og-image.png"],
  },
};

import React, { Suspense } from 'react'
import Login from "./MainPage"

export function generateStaticParams() {
  return [{ rest: [] }];
}

function page() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F9FAFB]" />}>
      <Login />
    </Suspense>
  )
}

export default page