"use client"

import { useSession } from "next-auth/react"

import { ReportIssue } from "@/components/report-issue"

// Sign-in state is read on the client so the footer never calls auth() and
// every page under (root) stays static. Identity for the report itself is
// resolved on the server by report.config.ts at submit time.
export function FooterReport() {
  const { status } = useSession()
  return (
    <ReportIssue
      signedIn={status === "authenticated"}
      signInHref="/login"
      turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY}
    />
  )
}
