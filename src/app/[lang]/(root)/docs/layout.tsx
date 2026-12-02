import { docsSource } from "@/lib/source"
import { buildDocGroups } from "@/components/docs/docs-groups"
import { DocsSidebar } from "@/components/docs/docs-sidebar"
import { SidebarProvider } from "@/components/ui/sidebar"

interface DocsLayoutProps {
  children: React.ReactNode
  params: Promise<{ lang: string }>
}

export default async function DocsLayout({ children, params }: DocsLayoutProps) {
  const { lang } = await params

  return (
    <div className="container-wrapper flex flex-1 flex-col">
      <SidebarProvider className="min-h-min flex-1 items-start px-responsive lg:px-0 [--sidebar-width:220px] [--top-spacing:0] lg:grid lg:grid-cols-[var(--sidebar-width)_minmax(0,1fr)] lg:[--sidebar-width:240px] lg:[--top-spacing:calc(var(--spacing)*4)]">
        <DocsSidebar groups={buildDocGroups(docsSource.pageTree)} lang={lang} />
        <div className="h-full w-full">{children}</div>
      </SidebarProvider>
    </div>
  )
}
