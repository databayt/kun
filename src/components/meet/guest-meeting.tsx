"use client"

// The room itself is loaded in the browser only (`ssr: false`): the media library behind it is ~600 KB
// and has no business in the Worker's server bundle.
import dynamic from "next/dynamic"

const GuestRoom = dynamic(() => import("./guest-room").then((m) => m.GuestRoom), {
  ssr: false,
  loading: () => <main className="min-h-dvh" aria-busy="true" />,
})

export function GuestMeeting(props: { lang: "en" | "ar"; room: string; k: string }): React.JSX.Element {
  return <GuestRoom {...props} />
}
