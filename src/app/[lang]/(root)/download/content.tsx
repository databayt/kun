"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Os = "mac" | "windows" | "linux";
type Detected = Os | "mobile" | null;
type Step = { t: string; code?: string };

interface Dict {
  title: string;
  starting: string;
  again: string;
  detecting: string;
  mobileTitle: string;
  mobile: string;
  stepsTitle: Record<Os, string>;
  steps: Record<Os, Step[]>;
  final: string;
  oneLine: string;
  oneLineNote: string;
  copy: string;
  copied: string;
  other: string;
  platforms: {
    mac: string;
    windows: string;
    linuxAppImage: string;
    linuxDeb: string;
  };
  advanced: string;
  advancedMac: string;
  advancedWin: string;
}

const FILE: Record<Os, string> = {
  mac: "mac",
  windows: "windows",
  linux: "linux-appimage",
};

const ONE_LINE: Record<Os, string> = {
  mac: "curl -fsSL https://kun.databayt.org/install.sh | sh",
  linux: "curl -fsSL https://kun.databayt.org/install.sh | sh",
  windows: "irm https://kun.databayt.org/install-app.ps1 | iex",
};

const CURL = "curl -fsSL https://kun.databayt.org/install | bash";
const IWR = "iwr https://kun.databayt.org/install.ps1 | iex";

function detect(): Detected {
  const nav = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod|Android/i.test(ua)) return "mobile";
  const platform = (nav.userAgentData?.platform || ua).toLowerCase();
  if (platform.includes("win")) return "windows";
  if (platform.includes("mac")) return "mac";
  return "linux";
}

function start(file: string): void {
  const a = document.createElement("a");
  a.href = `/download/${file}`;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function DownloadContent({ d, rtl }: { d: Dict; rtl: boolean }) {
  const [os, setOs] = useState<Detected>(null);
  const started = useRef(false);

  useEffect(() => {
    const found = detect();
    setOs(found);
    if (found && found !== "mobile" && !started.current) {
      started.current = true;
      start(FILE[found]);
    }
  }, []);

  const desktop = os && os !== "mobile" ? os : null;

  return (
    <main
      dir={rtl ? "rtl" : "ltr"}
      className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-10 px-6 py-16"
    >
      <header className="flex flex-col gap-4">
        <p className="text-muted-foreground text-sm">{d.title}</p>
        <h1 className="text-3xl font-bold tracking-tight">
          {os === null
            ? d.detecting
            : os === "mobile"
              ? d.mobileTitle
              : d.starting}
        </h1>
        {os === "mobile" && <p className="text-muted-foreground">{d.mobile}</p>}
        {desktop && (
          <div>
            <Button variant="outline" onClick={() => start(FILE[desktop])}>
              <Download />
              {d.again}
            </Button>
          </div>
        )}
      </header>

      {desktop && (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{d.oneLine}</h2>
          <CopyLine value={ONE_LINE[desktop]} copy={d.copy} copied={d.copied} />
          <p className="text-muted-foreground text-sm">{d.oneLineNote}</p>
        </section>
      )}

      {desktop && (
        <section className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">{d.stepsTitle[desktop]}</h2>
          <ol className="flex flex-col gap-4">
            {d.steps[desktop].map((s, i) => (
              <li key={i} className="flex gap-3">
                <span className="bg-muted flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-medium">
                  {i + 1}
                </span>
                <div className="flex min-w-0 flex-col gap-2 pt-0.5">
                  <p>{s.t}</p>
                  {s.code && <Code>{s.code}</Code>}
                </div>
              </li>
            ))}
          </ol>
          <p className="font-medium">{d.final}</p>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{d.other}</h2>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["mac", d.platforms.mac],
              ["windows", d.platforms.windows],
              ["linux-appimage", d.platforms.linuxAppImage],
              ["linux-deb", d.platforms.linuxDeb],
            ] as const
          ).map(([file, label]) => (
            <Button key={file} variant="outline" size="sm" asChild>
              <a href={`/download/${file}`}>{label}</a>
            </Button>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-muted-foreground text-sm font-medium">
          {d.advanced}
        </h2>
        <p className="text-muted-foreground text-xs">{d.advancedMac}</p>
        <Code>{CURL}</Code>
        <p className="text-muted-foreground text-xs">{d.advancedWin}</p>
        <Code>{IWR}</Code>
      </section>
    </main>
  );
}

function Code({ children }: { children: string }) {
  return (
    <pre
      dir="ltr"
      className={cn(
        "bg-muted overflow-x-auto rounded-md px-3 py-2 text-start text-sm",
      )}
    >
      <code>{children}</code>
    </pre>
  );
}

function CopyLine({
  value,
  copy,
  copied,
}: {
  value: string;
  copy: string;
  copied: string;
}) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function onCopy() {
    void navigator.clipboard.writeText(value).then(() => {
      setDone(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), 2000);
    });
  }

  return (
    <div dir="ltr" className="bg-muted flex items-center gap-2 rounded-md ps-3 pe-1">
      <code className="min-w-0 flex-1 overflow-x-auto py-2 text-sm whitespace-nowrap">
        {value}
      </code>
      <Button
        variant="ghost"
        size="icon"
        className="size-8 shrink-0"
        onClick={onCopy}
        aria-label={done ? copied : copy}
        title={done ? copied : copy}
      >
        {done ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}
