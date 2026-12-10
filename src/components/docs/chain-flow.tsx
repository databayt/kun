"use client";

import { Fragment, useState } from "react";
import { ArrowRight, CornerDownLeft, ExternalLink } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type ChainStation = {
  id: string;
  title: string;
  subtitle?: string;
  /** Owning sub-department, shown as a badge in the dialog. */
  sub?: string;
  /** Plain text: paragraphs separated by blank lines; lines starting with "- " are bullets. */
  body: string;
  rules?: string[];
  skill?: string;
  /** GitHub issue number in databayt/kun, e.g. "332" or "#332". */
  issue?: string;
};

export type ChainLoop = { from: string; to: string; label?: string };

type Block = { type: "p"; text: string } | { type: "ul"; items: string[] };

// Split plain text into paragraphs and bullet lists.
function parseBody(body: string): Block[] {
  const blocks: Block[] = [];
  for (const chunk of body.trim().split(/\n\s*\n/)) {
    const lines = chunk
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    let list: string[] = [];
    let para: string[] = [];
    const flushList = () => {
      if (list.length) blocks.push({ type: "ul", items: list });
      list = [];
    };
    const flushPara = () => {
      if (para.length) blocks.push({ type: "p", text: para.join(" ") });
      para = [];
    };
    for (const line of lines) {
      if (/^[-*•]\s+/.test(line)) {
        flushPara();
        list.push(line.replace(/^[-*•]\s+/, ""));
      } else {
        flushList();
        para.push(line);
      }
    }
    flushList();
    flushPara();
  }
  return blocks;
}

export function ChainFlow({
  stations,
  loop,
  title,
}: {
  stations: ChainStation[];
  loop?: ChainLoop;
  title?: string;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = stations.find((s) => s.id === openId) ?? null;
  const byId = Object.fromEntries(stations.map((s) => [s.id, s]));
  const loopFrom = loop ? byId[loop.from] : undefined;
  const loopTo = loop ? byId[loop.to] : undefined;

  return (
    <div className="not-prose my-6 rounded-md border p-4">
      {title ? (
        <div className="text-muted-foreground mb-4 text-sm">{title}</div>
      ) : null}

      <ol className="flex flex-wrap items-stretch gap-y-3">
        {stations.map((s, i) => (
          <Fragment key={s.id}>
            <li className="flex items-center">
              <button
                type="button"
                onClick={() => setOpenId(s.id)}
                aria-haspopup="dialog"
                className="hover:bg-accent focus-visible:ring-ring flex h-full min-w-28 flex-col rounded-md border px-3 py-2 text-start transition-colors focus-visible:ring-2 focus-visible:outline-none"
              >
                <span className="text-muted-foreground text-[10px] tabular-nums">
                  {i + 1}
                </span>
                <span className="text-sm font-medium">{s.title}</span>
                {s.subtitle ? (
                  <span className="text-muted-foreground text-xs">
                    {s.subtitle}
                  </span>
                ) : null}
              </button>
            </li>
            {i < stations.length - 1 ? (
              <li aria-hidden="true" className="flex items-center px-1.5">
                <ArrowRight className="text-muted-foreground size-4 rtl:rotate-180" />
              </li>
            ) : null}
          </Fragment>
        ))}
      </ol>

      {loop ? (
        <div className="text-muted-foreground mt-4 flex items-start gap-2 rounded-md border border-dashed px-3 py-2 text-xs">
          <CornerDownLeft
            className="mt-0.5 size-4 shrink-0 rtl:-scale-x-100"
            aria-hidden="true"
          />
          <span>
            <span className="text-foreground font-medium">
              {loopFrom?.title ?? loop.from}
            </span>
            {" → "}
            <span className="text-foreground font-medium">
              {loopTo?.title ?? loop.to}
            </span>
            {loop.label ? <>: {loop.label}</> : null}
          </span>
        </div>
      ) : null}

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpenId(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          {open ? (
            <>
              <DialogHeader className="text-start">
                <div className="flex flex-wrap items-center gap-2 pe-6">
                  <DialogTitle>{open.title}</DialogTitle>
                  {open.sub ? (
                    <Badge variant="secondary">{open.sub}</Badge>
                  ) : null}
                </div>
                <DialogDescription>
                  {open.subtitle ?? open.title}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-sm leading-relaxed">
                {parseBody(open.body).map((b, i) =>
                  b.type === "p" ? (
                    <p key={i}>{b.text}</p>
                  ) : (
                    <ul key={i} className="ms-5 list-disc space-y-1">
                      {b.items.map((it, j) => (
                        <li key={j}>{it}</li>
                      ))}
                    </ul>
                  ),
                )}
              </div>

              {open.rules?.length ? (
                <div>
                  <div className="mb-1 text-xs font-medium uppercase">
                    Rules
                  </div>
                  <ul className="ms-5 list-disc space-y-1 text-sm">
                    {open.rules.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {open.skill || open.issue ? (
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  {open.skill ? (
                    <code className="bg-muted rounded-md px-[0.3rem] py-[0.2rem] font-mono text-[0.8rem]">
                      {open.skill}
                    </code>
                  ) : null}
                  {open.issue ? (
                    <a
                      href={`https://github.com/databayt/kun/issues/${open.issue.replace(/^#/, "")}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
                    >
                      #{open.issue.replace(/^#/, "")}
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
