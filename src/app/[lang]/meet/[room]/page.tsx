// PUBLIC guest page: outside the (root) group (no site chrome) and outside the proxy matcher
// (src/proxy.ts only gates /social, /context, /seek views), so a client opens it without an account.
// The invite link's `?k=` key is the only credential.
import type { Metadata } from "next";
import { GuestMeeting } from "@/components/meet/guest-meeting";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Meeting",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function MeetPage(props: {
  params: Promise<{ lang: string; room: string }>;
  searchParams: Promise<{ k?: string | string[] }>;
}): Promise<React.JSX.Element> {
  const { lang, room } = await props.params;
  const { k } = await props.searchParams;
  return <GuestMeeting lang={lang === "ar" ? "ar" : "en"} room={room} k={typeof k === "string" ? k : ""} />;
}
