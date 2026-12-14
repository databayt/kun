import DeliveryContent from "@/components/root/delivery/content"
import { type Locale } from "@/components/local/config"

export const metadata = {
  title: "Delivery",
}

// Numbers come from GitHub through a 15 minute server cache: never read them at build time.
export const dynamic = "force-dynamic"

interface DeliveryPageProps {
  params: Promise<{ lang: string }>
}

export default async function DeliveryPage({ params }: DeliveryPageProps) {
  const { lang } = await params
  const locale = lang as Locale

  return <DeliveryContent lang={locale} />
}
