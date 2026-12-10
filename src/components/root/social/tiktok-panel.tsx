"use client";

// "Post to TikTok" — the screen TikTok's Content Sharing Guidelines ask for.
//
// Shown under the composer only while the TikTok channel is selected. It is
// the one place the creator, not the integration, decides how the video is
// posted:
//   1. creator_info is fetched fresh every time the panel opens (and on Retry);
//      the nickname shown and every option below come from that answer.
//   2. Privacy is a dropdown of exactly `privacy_level_options`, with nothing
//      selected — Post stays off until the creator picks one.
//   3. Comment / Duet / Stitch start OFF and are locked when the account has
//      them disabled.
//   4. "Disclose video content" starts OFF; when on, Your brand / Branded
//      content (branded content can never be private) and the matching consent
//      line sit right above Post.
//   5. The video is previewed and the caption is editable.
//   6. After Post, the publish status is polled until PUBLISH_COMPLETE or FAILED.
//   7. A video longer than max_video_post_duration_sec disables Post.
//
// The panel owns its form and reports `{ options, blocked }` upward; the
// composer's Send (handleSend in spotlight.tsx) is the only thing that posts.

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { fill, type SocialDict } from "@/components/root/social/dictionary";
import { mediaKind } from "@/lib/media-kind";
import {
  EMPTY_TIKTOK_FORM,
  TIKTOK_DONE,
  TIKTOK_FAILED,
  tiktokProblem,
  tiktokStatusIsFinal,
  toTikTokOptions,
  type TikTokCreator,
  type TikTokForm,
  type TikTokPostOptions,
} from "@/lib/tiktok-options";

export interface TikTokPanelState {
  /** Non-null only when the form is complete and postable. */
  options: TikTokPostOptions | null;
  /** Why Post is off, in words; null when it can go. */
  blocked: string | null;
}

const MUSIC_URL = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
const BRANDED_URL = "https://www.tiktok.com/legal/page/global/bc-policy/en";
const POLL_MS = 5000;
const POLL_CAP_MS = 10 * 60_000;

type PrivacyKey =
  | "tiktokPrivacyPublic"
  | "tiktokPrivacyFriends"
  | "tiktokPrivacyFollowers"
  | "tiktokPrivacyPrivate";
const PRIVACY_LABEL: Record<string, PrivacyKey> = {
  PUBLIC_TO_EVERYONE: "tiktokPrivacyPublic",
  MUTUAL_FOLLOW_FRIENDS: "tiktokPrivacyFriends",
  FOLLOWER_OF_CREATOR: "tiktokPrivacyFollowers",
  SELF_ONLY: "tiktokPrivacyPrivate",
};

type CreatorState =
  | { kind: "loading" }
  | { kind: "ready"; creator: TikTokCreator }
  | { kind: "error"; message: string };

export function TikTokPanel({
  t,
  product,
  caption,
  onCaption,
  mediaUrls,
  sending,
  onPost,
  onState,
  publishId,
}: {
  t: SocialDict;
  product: string;
  caption: string;
  onCaption: (text: string) => void;
  mediaUrls: string[];
  sending: boolean;
  onPost: () => void;
  onState: (state: TikTokPanelState) => void;
  /** The publish_id of the post just sent — polling starts when it appears. */
  publishId: string | null;
}) {
  const [state, setState] = React.useState<CreatorState>({ kind: "loading" });
  const [form, setForm] = React.useState<TikTokForm>(EMPTY_TIKTOK_FORM);
  const [seconds, setSeconds] = React.useState<number | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  const video = mediaUrls.find((u) => mediaKind(u) === "video") ?? null;
  const creator = state.kind === "ready" ? state.creator : null;

  // Fresh creator_info on every open, brand change and Retry — never cached.
  React.useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    setForm(EMPTY_TIKTOK_FORM);
    void (async () => {
      try {
        const res = await fetch("/api/social/tiktok/creator", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ brand: product }),
          cache: "no-store",
        });
        const json = (await res.json().catch(() => null)) as
          | { ok: true; creator: TikTokCreator }
          | { ok: false; error?: string }
          | null;
        if (cancelled) return;
        if (json?.ok) setState({ kind: "ready", creator: json.creator });
        else setState({ kind: "error", message: json?.error ?? t.tiktokNoCreator });
      } catch (err: unknown) {
        if (!cancelled) {
          setState({
            kind: "error",
            message: err instanceof Error ? err.message : t.tiktokNoCreator,
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // `t` only supplies a fallback string; a language switch must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product, attempt]);

  React.useEffect(() => setSeconds(null), [video]);

  const problem = tiktokProblem(form, creator, seconds);
  const captionTooLong = [...caption].length > 2200;
  const blocked: string | null =
    state.kind === "error"
      ? state.message
      : !video
        ? t.tiktokNoVideo
        : captionTooLong
          ? t.tiktokCaptionTooLong
          : problem === "no-creator"
            ? t.tiktokNoCreator
            : problem === "privacy"
              ? t.tiktokNeedPrivacy
              : problem === "disclose"
                ? t.tiktokNeedDisclose
                : problem === "duration"
                  ? fill(t.tiktokTooLong, {
                      seconds: Math.ceil(seconds ?? 0),
                      max: creator?.maxVideoSeconds ?? 0,
                    })
                  : null;
  const options = blocked ? null : toTikTokOptions(form);

  const optionsKey = options ? JSON.stringify(options) : "";
  React.useEffect(() => {
    onState({ options: blocked ? null : options, blocked });
    // optionsKey stands in for `options`: a new object with the same values must not re-report.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optionsKey, blocked]);

  const set = (patch: Partial<TikTokForm>) => setForm((f) => ({ ...f, ...patch }));
  const privateChosen = form.privacy === "SELF_ONLY";

  const consent = (
    <p className="text-muted-foreground text-xs leading-relaxed">
      {t.tiktokConsentPre}{" "}
      {form.disclose && form.brandedContent && (
        <>
          <a href={BRANDED_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
            {t.tiktokBrandedPolicy}
          </a>{" "}
          {t.tiktokAnd}{" "}
        </>
      )}
      <a href={MUSIC_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
        {t.tiktokMusicUsage}
      </a>
      .
    </p>
  );

  return (
    <section
      aria-label={t.tiktokTitle}
      className="border-input mt-3 space-y-4 rounded-2xl border p-4 text-start"
    >
      <h3 className="text-sm font-medium">{t.tiktokTitle}</h3>

      {state.kind === "loading" && (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" />
          {t.tiktokLoading}
        </p>
      )}

      {state.kind === "error" && (
        <div role="alert" className="space-y-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-500">
          <p>
            {t.tiktokCantPost} {state.message}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            {t.tiktokRetry}
          </Button>
        </div>
      )}

      {creator && (
        <>
          <div className="flex items-center gap-2 text-sm">
            {creator.avatarUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={creator.avatarUrl} alt="" className="size-8 rounded-full object-cover" />
            )}
            <span className="text-muted-foreground">{t.tiktokPostingAs}</span>
            <span className="font-medium" dir="auto">
              {creator.nickname || creator.username}
            </span>
          </div>

          {video ? (
            <video
              key={video}
              src={video}
              controls
              preload="metadata"
              playsInline
              onLoadedMetadata={(e) => setSeconds(e.currentTarget.duration)}
              className="bg-muted max-h-72 rounded-xl"
            />
          ) : (
            <p className="text-muted-foreground text-sm">{t.tiktokNoVideo}</p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="tiktok-caption">{t.tiktokCaption}</Label>
            <textarea
              id="tiktok-caption"
              dir="auto"
              value={caption}
              onChange={(e) => onCaption(e.target.value)}
              rows={3}
              className="border-input bg-background w-full resize-y rounded-md border px-3 py-2 text-sm outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tiktok-privacy">{t.tiktokPrivacy}</Label>
            <NativeSelect
              className="w-full max-w-sm"
              id="tiktok-privacy"
              value={form.privacy ?? ""}
              onChange={(e) => {
                const privacy = e.target.value || null;
                // Branded content can never be private: choosing Only me clears it.
                set({
                  privacy,
                  ...(privacy === "SELF_ONLY" ? { brandedContent: false } : {}),
                });
              }}
            >
              <NativeSelectOption value="" disabled>
                {t.tiktokPrivacyPlaceholder}
              </NativeSelectOption>
              {creator.privacyOptions.map((level) => (
                <NativeSelectOption key={level} value={level}>
                  {PRIVACY_LABEL[level] ? t[PRIVACY_LABEL[level]] : level}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t.tiktokAllow}</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {(
                [
                  ["comment", t.tiktokComment, creator.commentDisabled, form.allowComment, "allowComment"],
                  ["duet", t.tiktokDuet, creator.duetDisabled, form.allowDuet, "allowDuet"],
                  ["stitch", t.tiktokStitch, creator.stitchDisabled, form.allowStitch, "allowStitch"],
                ] as const
              ).map(([id, label, disabled, checked, key]) => (
                <div key={id} className="flex items-center gap-2">
                  <Checkbox
                    id={`tiktok-${id}`}
                    checked={!disabled && checked}
                    disabled={disabled}
                    onCheckedChange={(v) => set({ [key]: v === true } as Partial<TikTokForm>)}
                  />
                  <Label htmlFor={`tiktok-${id}`} className={cn(disabled && "opacity-50")}>
                    {label}
                  </Label>
                  {disabled && (
                    <span className="text-muted-foreground text-[11px]">{t.tiktokDisabledForAccount}</span>
                  )}
                </div>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label htmlFor="tiktok-disclose">{t.tiktokDisclose}</Label>
                <p className="text-muted-foreground text-xs">{t.tiktokDiscloseHint}</p>
              </div>
              <button
                id="tiktok-disclose"
                type="button"
                role="switch"
                aria-checked={form.disclose}
                onClick={() =>
                  set(
                    form.disclose
                      ? { disclose: false, yourBrand: false, brandedContent: false }
                      : { disclose: true },
                  )
                }
                className={cn(
                  "relative h-6 w-11 shrink-0 rounded-full transition-colors",
                  form.disclose ? "bg-primary" : "bg-input",
                )}
              >
                <span
                  className={cn(
                    "bg-background absolute top-0.5 size-5 rounded-full shadow transition-all",
                    form.disclose ? "start-[22px]" : "start-0.5",
                  )}
                />
              </button>
            </div>

            {form.disclose && (
              <div className="border-input space-y-2 rounded-lg border p-3">
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="tiktok-your-brand"
                    checked={form.yourBrand}
                    onCheckedChange={(v) => set({ yourBrand: v === true })}
                  />
                  <div>
                    <Label htmlFor="tiktok-your-brand">{t.tiktokYourBrand}</Label>
                    <p className="text-muted-foreground text-xs">{t.tiktokYourBrandHint}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="tiktok-branded"
                    checked={form.brandedContent && !privateChosen}
                    disabled={privateChosen}
                    onCheckedChange={(v) => set({ brandedContent: v === true })}
                  />
                  <div>
                    <Label htmlFor="tiktok-branded" className={cn(privateChosen && "opacity-50")}>
                      {t.tiktokBranded}
                    </Label>
                    <p className="text-muted-foreground text-xs">
                      {privateChosen ? t.tiktokBrandedPrivate : t.tiktokBrandedHint}
                    </p>
                  </div>
                </div>
                {(form.yourBrand || form.brandedContent) && (
                  <p className="text-xs">
                    {form.brandedContent ? t.tiktokLabelBranded : t.tiktokLabelPromo}
                  </p>
                )}
              </div>
            )}
          </div>

          {consent}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={onPost} disabled={Boolean(blocked) || sending}>
              {sending && <Loader2 className="me-2 size-4 animate-spin" />}
              {sending ? t.tiktokPosting : t.tiktokPost}
            </Button>
            {blocked && <span className="text-muted-foreground text-xs">{blocked}</span>}
          </div>
        </>
      )}

      {publishId && <PublishStatus t={t} product={product} publishId={publishId} />}
    </section>
  );
}

/** After Post: say it takes minutes, and poll publish/status/fetch until it settles. */
function PublishStatus({
  t,
  product,
  publishId,
}: {
  t: SocialDict;
  product: string;
  publishId: string;
}) {
  const [status, setStatus] = React.useState<string>("PROCESSING_DOWNLOAD");
  const [detail, setDetail] = React.useState<string | null>(null);
  const [stalled, setStalled] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    setStatus("PROCESSING_DOWNLOAD");
    setDetail(null);
    setStalled(false);

    const tick = async () => {
      try {
        const res = await fetch("/api/social/tiktok/status", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ brand: product, publishId }),
          cache: "no-store",
        });
        const json = (await res.json().catch(() => null)) as
          | { ok: true; status: { status: string; failReason?: string } }
          | { ok: false; error?: string }
          | null;
        if (cancelled) return;
        if (json?.ok) {
          setStatus(json.status.status);
          setDetail(json.status.failReason ?? null);
          if (tiktokStatusIsFinal(json.status.status)) return;
        } else {
          setDetail(json?.error ?? null);
        }
      } catch {
        // A dropped poll is not a verdict — the next tick asks again.
      }
      if (Date.now() - startedAt > POLL_CAP_MS) {
        if (!cancelled) setStalled(true);
        return;
      }
      timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [product, publishId]);

  const label =
    status === TIKTOK_DONE
      ? t.tiktokStatusDone
      : status === TIKTOK_FAILED
        ? t.tiktokStatusFailed
        : status === "SEND_TO_USER_INBOX"
          ? t.tiktokStatusInbox
          : t.tiktokStatusProcessing;

  return (
    <div
      role="status"
      className={cn(
        "space-y-1 rounded-lg border p-3 text-sm",
        status === TIKTOK_FAILED && "border-rose-500/30 bg-rose-500/10 text-rose-500",
      )}
    >
      <p>{t.tiktokProcessingNote}</p>
      <p className="flex items-center gap-2 font-medium">
        {!tiktokStatusIsFinal(status) && !stalled && <Loader2 className="size-4 animate-spin" />}
        {label}
        {detail && <span className="text-muted-foreground font-normal">({detail})</span>}
      </p>
      {stalled && <p className="text-muted-foreground text-xs">{t.tiktokStatusStalled}</p>}
    </div>
  );
}
