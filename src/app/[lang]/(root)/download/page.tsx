import type { Metadata } from "next";
import { getDictionary } from "@/components/local/dictionaries";
import { isRTL, type Locale } from "@/components/local/config";
import { DownloadContent } from "./content";

export const metadata: Metadata = {
  title: "Install Kun",
};

interface DownloadPageProps {
  params: Promise<{ lang: string }>;
}

export default async function DownloadPage({ params }: DownloadPageProps) {
  const { lang } = await params;
  const locale = lang as Locale;
  const d = (await getDictionary(locale)).download;

  return <DownloadContent d={d} rtl={isRTL(locale)} />;
}
