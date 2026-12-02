import { auth } from "@/auth"
import { ReportIssue } from "@/components/report-issue"

export async function SiteFooter() {
  const session = await auth().catch(() => null)

  return (
    <footer className="border-grid border-t py-6 md:py-0 md:mt-4">
      <div className="container-wrapper px-responsive">
        <div className="py-4">
          <div className="text-balance text-center text-sm leading-loose text-muted-foreground md:text-left rtl:md:text-right">
            Built with{" "}
            <a
              href="https://claude.ai/code"
              target="_blank"
              rel="noreferrer"
              className="font-medium underline underline-offset-4"
            >
              Claude Code
            </a>
            . The source code is available on{" "}
            <a
              href="https://github.com/databayt/kun"
              target="_blank"
              rel="noreferrer"
              className="font-medium underline underline-offset-4"
            >
              GitHub
            </a>
            .{" "}
            <ReportIssue
              signedIn={Boolean(session?.user)}
              signInHref="/login"
              turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY}
            />
          </div>
        </div>
      </div>
    </footer>
  )
}
